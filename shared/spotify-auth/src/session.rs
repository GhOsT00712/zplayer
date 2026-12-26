use std::future::{poll_fn, Future};
use std::pin::pin;
use std::sync::Arc;
use std::task::Poll;
use std::time::{Duration, Instant};

use reqwest::Client;
use serde::Deserialize;
use serde_json::Value;
use tokio::sync::{Mutex, Notify};

use crate::proxy::account_request;
use crate::scopes::REQUIRED;
use crate::{select_refresh_token, Credential, CredentialStore, Failure};

pub const TOKEN_ENDPOINT: &str = "https://accounts.spotify.com/api/token";
const ACCOUNT_URL: &str = "https://api.spotify.com/v1/me";

#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
    expires_in: u64,
    refresh_token: Option<String>,
    scope: Option<String>,
}

struct AccessToken {
    value: String,
    usable_until: Instant,
    scopes: Vec<String>,
}

#[derive(Default)]
struct Session {
    credential: Option<Credential>,
    access: Option<AccessToken>,
}

/// What approving the sign-in in Spotify gives: a one-time code, and what it was asked for with.
pub struct Approval {
    pub client_id: String,
    pub code: String,
    pub redirect_uri: String,
    pub verifier: String,
}

/// Token cache and refresh for one signed-in Spotify account.
pub struct Auth {
    pub(crate) client: Client,
    session: Mutex<Session>,
    login: Mutex<()>,
    /// Signing out: ends the attempt that holds `login`.
    ended: Notify,
    store: Arc<dyn CredentialStore>,
    /// Held by each store call until it has finished, even when whoever asked for it is gone.
    store_turn: Arc<Mutex<()>>,
    // Spotify's addresses; only tests point them elsewhere.
    token_url: String,
    account_url: String,
    /// How long after a failed account check to try it once more.
    recheck_after: Duration,
}

fn cached(response: &TokenResponse) -> AccessToken {
    AccessToken {
        value: response.access_token.clone(),
        usable_until: Instant::now() + Duration::from_secs(response.expires_in.saturating_sub(60)),
        scopes: response
            .scope
            .as_deref()
            .unwrap_or_default()
            .split_whitespace()
            .map(str::to_owned)
            .collect(),
    }
}

pub(crate) fn network_message(error: &reqwest::Error) -> &'static str {
    if error.is_timeout() {
        "Request timed out"
    } else {
        "Network request failed"
    }
}

fn no_refresh_token() -> Failure {
    Failure::request(TOKEN_ENDPOINT, None, "Spotify returned no refresh token.")
}

impl Auth {
    pub fn new(store: Arc<dyn CredentialStore>) -> Self {
        let client = Client::builder()
            .timeout(Duration::from_secs(15))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .expect("Could not initialize HTTPS client");
        Self {
            client,
            session: Mutex::default(),
            login: Mutex::default(),
            ended: Notify::new(),
            store,
            store_turn: Arc::default(),
            token_url: TOKEN_ENDPOINT.to_owned(),
            account_url: ACCOUNT_URL.to_owned(),
            recheck_after: Duration::from_secs(2),
        }
    }

    /// Runs one store call at a time. A call that has started can't be stopped, so when signing out drops
    /// the work that was saving, the delete still waits for that save instead of being undone by it.
    async fn blocking<T: Send + 'static>(
        &self,
        work: impl FnOnce(Arc<dyn CredentialStore>) -> Result<T, Failure> + Send + 'static,
    ) -> Result<T, Failure> {
        let store = self.store.clone();
        let turn = self.store_turn.clone().lock_owned().await;
        tokio::task::spawn_blocking(move || {
            let _turn = turn;
            work(store)
        })
        .await
        .map_err(|_| Failure::local("The credential store call was interrupted."))?
    }

    /// Runs `work` as the only open attempt; `busy` is the message when one is already open.
    /// Signing out ends it: `work` is dropped where it stands.
    pub async fn attempt<T>(
        &self,
        busy: &str,
        work: impl Future<Output = Result<T, Failure>>,
    ) -> Result<T, Failure> {
        // listening before the lock is taken, so a sign-out can't slip in between
        let ended = self.ended.notified();
        let _login = self.login.try_lock().map_err(|_| Failure::local(busy))?;
        self.unless(ended, work).await
    }

    async fn unless<T>(
        &self,
        ended: impl Future<Output = ()>,
        work: impl Future<Output = Result<T, Failure>>,
    ) -> Result<T, Failure> {
        let (mut ended, mut work) = (pin!(ended), pin!(work));
        poll_fn(|cx| {
            if ended.as_mut().poll(cx).is_ready() {
                return Poll::Ready(Err(Failure::local("The sign-in ended because you signed out.")));
            }
            work.as_mut().poll(cx)
        })
        .await
    }

    /// A whole sign-in: waits for the `approval`, trades it for tokens, checks that Spotify accepts the
    /// account and only then replaces the saved sign-in. Whatever fails before that leaves it working.
    pub async fn sign_in(
        &self,
        busy: &str,
        approval: impl Future<Output = Result<Approval, Failure>>,
    ) -> Result<(), Failure> {
        let ended = self.ended.notified();
        let _login = self.login.try_lock().map_err(|_| Failure::local(busy))?;
        let (credential, access) =
            self.unless(ended, async { self.exchange(approval.await?).await }).await?;
        // Saving can't be interrupted: a sign-out waits for it and then deletes what it saved.
        let mut session = self.session.lock().await;
        let copy = credential.clone();
        self.blocking(move |store| store.save(&copy)).await?;
        *session = Session { credential: Some(credential), access: Some(access) };
        Ok(())
    }

    /// A valid access token, refreshing when it is near expiry or `rejected` by the API.
    pub async fn access(&self, rejected: Option<&str>) -> Result<Option<String>, Failure> {
        let mut session = self.session.lock().await;
        if let Some(access) = &session.access {
            if Instant::now() < access.usable_until && rejected != Some(access.value.as_str()) {
                return Ok(Some(access.value.clone()));
            }
        }
        if session.credential.is_none() {
            session.credential = self.blocking(|store| store.read()).await?;
        }
        let Some(credential) = session.credential.clone() else {
            return Ok(None);
        };

        let response = self
            .token_request(&[
                ("grant_type", "refresh_token"),
                ("client_id", &credential.client_id),
                ("refresh_token", &credential.refresh_token),
            ])
            .await;
        let response = match response {
            Ok(response) => response,
            Err(error) if error.message == "invalid_grant" => {
                self.blocking(|store| store.delete()).await?;
                *session = Session::default();
                return Err(Failure {
                    reauthenticate: true,
                    ..Failure::request(
                        TOKEN_ENDPOINT,
                        error.status,
                        "Your Spotify session expired or was revoked. Connect again in Settings.",
                    )
                });
            }
            Err(error) => return Err(error),
        };
        let updated = Credential {
            client_id: credential.client_id.clone(),
            refresh_token: select_refresh_token(
                response.refresh_token.as_deref(),
                Some(&credential.refresh_token),
            )
            .ok_or_else(no_refresh_token)?,
        };
        let persist = if updated.refresh_token != credential.refresh_token {
            let copy = updated.clone();
            self.blocking(move |store| store.save(&copy)).await
        } else {
            Ok(())
        };
        // Keep the replacement in memory even if the store failed during rotation.
        let access = response.access_token.clone();
        *session = Session { credential: Some(updated), access: Some(cached(&response)) };
        persist?;
        Ok(Some(access))
    }

    /// Scopes Spotify granted to the current token (empty when signed out).
    pub async fn granted_scopes(&self) -> Result<Vec<String>, Failure> {
        self.access(None).await?;
        let session = self.session.lock().await;
        Ok(session.access.as_ref().map(|a| a.scopes.clone()).unwrap_or_default())
    }

    /// The saved Client ID, if signed in.
    pub async fn client_id(&self) -> Result<Option<String>, Failure> {
        let mut session = self.session.lock().await;
        if session.credential.is_none() {
            session.credential = self.blocking(|store| store.read()).await?;
        }
        Ok(session.credential.as_ref().map(|c| c.client_id.clone()))
    }

    async fn token_request(&self, form: &[(&str, &str)]) -> Result<TokenResponse, Failure> {
        let response = self
            .client
            .post(&self.token_url)
            .form(form)
            .send()
            .await
            .map_err(|e| Failure::request(TOKEN_ENDPOINT, None, network_message(&e)))?;
        let status = response.status();
        if !status.is_success() {
            let body: Value = response.json().await.unwrap_or_default();
            let code = body.get("error").and_then(Value::as_str).unwrap_or("Token request failed");
            return Err(Failure::request(TOKEN_ENDPOINT, Some(status.as_u16()), code));
        }
        response.json().await.map_err(|_| {
            Failure::request(TOKEN_ENDPOINT, Some(status.as_u16()), "Invalid token response")
        })
    }

    async fn exchange(&self, approval: Approval) -> Result<(Credential, AccessToken), Failure> {
        let response = self
            .token_request(&[
                ("grant_type", "authorization_code"),
                ("client_id", &approval.client_id),
                ("code", &approval.code),
                ("redirect_uri", &approval.redirect_uri),
                ("code_verifier", &approval.verifier),
            ])
            .await?;
        let credential = Credential {
            client_id: approval.client_id,
            refresh_token: select_refresh_token(response.refresh_token.as_deref(), None)
                .ok_or_else(no_refresh_token)?,
        };
        let check = || account_request(&self.client, &self.account_url, &response.access_token);
        let mut checked = check().await;
        if checked.as_ref().is_err_and(|error| error.status != Some(403)) {
            tokio::time::sleep(self.recheck_after).await;
            checked = check().await;
        }
        if let Err(error) = checked {
            // Spotify refuses accounts the developer app doesn't list. Anything else (a dropped
            // connection) doesn't mean the setup is wrong, so the sign-in goes through, unless it
            // would replace one that works.
            if error.status == Some(403) || self.saved_is_usable().await {
                return Err(error);
            }
        }
        Ok((credential, cached(&response)))
    }

    /// Whether the apps can go on with the saved sign-in. Spotify being out of reach says nothing against it.
    async fn saved_is_usable(&self) -> bool {
        match self.granted_scopes().await {
            Ok(granted) => REQUIRED.iter().all(|scope| granted.iter().any(|g| g == scope)),
            Err(Failure { status: Some(status), .. }) => status == 429 || status >= 500,
            // no answer from Spotify, or a store that can't be read
            Err(error) => error.endpoint.is_some(),
        }
    }

    /// Ends an open sign-in attempt, if any, and forgets the account.
    pub async fn logout(&self) -> Result<(), Failure> {
        let mut login = pin!(self.login.lock());
        let mut told = false;
        // In line for the lock first, then end the attempt holding it: no new one can get in between.
        let _login = poll_fn(|cx| {
            let turn = login.as_mut().poll(cx);
            if turn.is_pending() && !told {
                told = true;
                self.ended.notify_waiters();
            }
            turn
        })
        .await;
        let mut session = self.session.lock().await;
        self.blocking(|store| store.delete()).await?;
        *session = Session::default();
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};

    #[derive(Default)]
    struct Memory(std::sync::Mutex<Option<Credential>>);
    impl CredentialStore for Memory {
        fn read(&self) -> Result<Option<Credential>, Failure> {
            Ok(self.0.lock().unwrap().clone())
        }
        fn save(&self, credential: &Credential) -> Result<(), Failure> {
            *self.0.lock().unwrap() = Some(credential.clone());
            Ok(())
        }
        fn delete(&self) -> Result<(), Failure> {
            *self.0.lock().unwrap() = None;
            Ok(())
        }
    }

    fn credential(refresh_token: &str) -> Credential {
        Credential { client_id: "id".into(), refresh_token: refresh_token.into() }
    }

    fn approval() -> Approval {
        Approval { client_id: "id".into(), code: "code".into(), redirect_uri: "app://callback".into(), verifier: "v".into() }
    }

    const GRANTED: (&str, &str) = ("200 OK", r#"{"access_token":"new","expires_in":3600,"refresh_token":"new-refresh","scope":"a b"}"#);
    const REFUSED: (&str, &str) = ("403 Forbidden", r#"{"error":{"status":403,"message":"User not registered"}}"#);

    /// An `Auth` that talks to a local stand-in for Spotify giving `answers` in order; after the last
    /// one the connection is refused, like a dropped network.
    fn auth(saved: Option<&str>, answers: &[(&'static str, &'static str)]) -> (Auth, Arc<Memory>) {
        let store = Arc::new(Memory(std::sync::Mutex::new(saved.map(credential))));
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let answers = answers.to_vec();
        std::thread::spawn(move || {
            for (status, body) in answers {
                let (mut socket, _) = listener.accept().unwrap();
                let _ = socket.read(&mut [0u8; 4096]);
                let _ = write!(socket, "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
            }
        });
        let mut auth = Auth::new(store.clone());
        auth.token_url = format!("{origin}/api/token");
        auth.account_url = format!("{origin}/v1/me");
        auth.recheck_after = Duration::from_millis(10);
        (auth, store)
    }

    fn saved(store: &Memory) -> Option<String> {
        store.read().unwrap().map(|c| c.refresh_token)
    }

    #[tokio::test]
    async fn a_refused_account_leaves_the_saved_sign_in_working() {
        // the last answer is the old sign-in asking for a token of its own
        let (auth, store) = auth(Some("old"), &[GRANTED, REFUSED, ("200 OK", r#"{"access_token":"old-access","expires_in":3600}"#)]);
        let error = auth.sign_in("busy", async { Ok(approval()) }).await.unwrap_err();
        assert_eq!((error.status, error.message.as_str()), (Some(403), "User not registered"));
        assert_eq!(saved(&store).as_deref(), Some("old"));
        assert_eq!(auth.access(None).await.unwrap().as_deref(), Some("old-access"));
    }

    #[tokio::test]
    async fn an_account_that_cannot_be_checked_does_not_replace_the_saved_one() {
        let (auth, store) = auth(Some("old"), &[GRANTED]);
        assert!(auth.sign_in("busy", async { Ok(approval()) }).await.is_err());
        assert_eq!(saved(&store).as_deref(), Some("old"));
    }

    #[tokio::test]
    async fn a_first_sign_in_survives_a_dropped_check_but_not_a_refusal() {
        let (dropped, store) = auth(None, &[GRANTED]);
        dropped.sign_in("busy", async { Ok(approval()) }).await.unwrap();
        assert_eq!(saved(&store).as_deref(), Some("new-refresh"));

        let (refused, store) = auth(None, &[GRANTED, REFUSED]);
        assert_eq!(refused.sign_in("busy", async { Ok(approval()) }).await.unwrap_err().status, Some(403));
        assert_eq!(saved(&store), None);
    }

    const ACCEPTED: (&str, &str) = ("200 OK", r#"{"id":"me"}"#);
    const LIMITED: (&str, &str) = ("429 Too Many Requests", r#"{"error":{"status":429,"message":"Slow down"}}"#);
    const DOWN: (&str, &str) = ("503 Service Unavailable", "");
    /// Answers to the saved sign-in asking for a token.
    const USABLE: (&str, &str) = ("200 OK", r#"{"access_token":"old-access","expires_in":3600,"scope":"user-library-read user-library-modify playlist-read-private playlist-read-collaborative user-read-recently-played user-read-playback-state user-modify-playback-state"}"#);
    const LACKS_A_PERMISSION: (&str, &str) = ("200 OK", r#"{"access_token":"old-access","expires_in":3600,"scope":"user-library-read"}"#);
    const APP_DELETED: (&str, &str) = ("400 Bad Request", r#"{"error":"invalid_client"}"#);

    #[tokio::test]
    async fn a_temporary_failure_of_the_check_is_tried_once_more() {
        for failure in [LIMITED, DOWN] {
            let (auth, store) = auth(Some("old"), &[GRANTED, failure, ACCEPTED]);
            auth.sign_in("busy", async { Ok(approval()) }).await.unwrap();
            assert_eq!(saved(&store).as_deref(), Some("new-refresh"));
        }
        // refused the second time: still never saved
        for old in [None, Some("old")] {
            let (auth, store) = auth(old, &[GRANTED, DOWN, REFUSED]);
            assert_eq!(auth.sign_in("busy", async { Ok(approval()) }).await.unwrap_err().status, Some(403));
            assert_eq!(saved(&store).as_deref(), old);
        }
    }

    #[tokio::test]
    async fn a_usable_sign_in_is_kept_while_the_new_one_cannot_be_checked() {
        // Spotify not answering for the saved one either says nothing against it
        for (failure, status) in [(LIMITED, 429), (DOWN, 503)] {
            for old in [USABLE, DOWN, LIMITED] {
                let (auth, store) = auth(Some("old"), &[GRANTED, failure, failure, old]);
                assert_eq!(auth.sign_in("busy", async { Ok(approval()) }).await.unwrap_err().status, Some(status));
                assert_eq!(saved(&store).as_deref(), Some("old"));
            }
        }
    }

    #[tokio::test]
    async fn an_unusable_sign_in_does_not_keep_the_new_one_out() {
        for failure in [LIMITED, DOWN] {
            for old in [LACKS_A_PERMISSION, APP_DELETED, ("400 Bad Request", r#"{"error":"invalid_grant"}"#)] {
                let (auth, store) = auth(Some("old"), &[GRANTED, failure, failure, old]);
                auth.sign_in("busy", async { Ok(approval()) }).await.unwrap();
                assert_eq!(saved(&store).as_deref(), Some("new-refresh"));
                assert_eq!(auth.access(None).await.unwrap().as_deref(), Some("new"));
            }
        }
        // but a refusal does, whatever was saved
        let (auth, store) = auth(Some("old"), &[GRANTED, REFUSED]);
        assert!(auth.sign_in("busy", async { Ok(approval()) }).await.is_err());
        assert_eq!(saved(&store).as_deref(), Some("old"));
    }

    #[tokio::test]
    async fn an_accepted_account_replaces_the_saved_one() {
        let (auth, store) = auth(Some("old"), &[GRANTED, ("200 OK", r#"{"id":"me"}"#)]);
        auth.sign_in("busy", async { Ok(approval()) }).await.unwrap();
        assert_eq!(saved(&store).as_deref(), Some("new-refresh"));
        assert_eq!(auth.access(None).await.unwrap().as_deref(), Some("new"));
        assert_eq!(auth.granted_scopes().await.unwrap(), ["a", "b"]);
    }

    #[tokio::test]
    async fn signing_out_ends_a_waiting_sign_in() {
        let (auth, store) = auth(Some("old"), &[]);
        let both = async { tokio::join!(auth.sign_in("busy", std::future::pending()), auth.logout()) };
        let (attempt, out) = tokio::time::timeout(Duration::from_secs(5), both).await.expect("sign-out waited for the sign-in");
        assert!(attempt.is_err());
        out.unwrap();
        assert_eq!(saved(&store), None);
        // and the next sign-in isn't blocked by the one that was ended
        assert_eq!(auth.sign_in("busy", async { Err(Failure::local("reached")) }).await.unwrap_err().message, "reached");
    }

    /// A store that takes a while to save, as a busy keychain can.
    #[derive(Default)]
    struct Slow {
        kept: Memory,
        saving: std::sync::atomic::AtomicBool,
    }
    impl CredentialStore for Slow {
        fn read(&self) -> Result<Option<Credential>, Failure> {
            self.kept.read()
        }
        fn save(&self, credential: &Credential) -> Result<(), Failure> {
            self.saving.store(true, std::sync::atomic::Ordering::SeqCst);
            std::thread::sleep(Duration::from_millis(150));
            self.kept.save(credential)
        }
        fn delete(&self) -> Result<(), Failure> {
            self.kept.delete()
        }
    }

    #[tokio::test]
    async fn signing_out_while_a_renewed_token_is_being_saved_leaves_nothing_saved() {
        // the new account can't be checked, and the saved sign-in gets a renewed refresh token when asked
        const RENEWED: (&str, &str) = ("200 OK", r#"{"access_token":"old-access","expires_in":3600,"refresh_token":"old-renewed"}"#);
        let (mut auth, _) = auth(None, &[GRANTED, DOWN, DOWN, RENEWED]);
        let store = Arc::new(Slow::default());
        store.kept.save(&credential("old")).unwrap();
        auth.store = store.clone();
        let sign_out = async {
            while !store.saving.load(std::sync::atomic::Ordering::SeqCst) {
                tokio::time::sleep(Duration::from_millis(1)).await;
            }
            auth.logout().await
        };
        let both = async { tokio::join!(auth.sign_in("busy", async { Ok(approval()) }), sign_out) };
        let (attempt, out) = tokio::time::timeout(Duration::from_secs(5), both).await.expect("sign-out hangs");
        assert!(attempt.is_err());
        out.unwrap();
        tokio::time::sleep(Duration::from_millis(300)).await; // a save left behind would land by now
        assert_eq!(saved(&store.kept), None);
        assert_eq!(auth.access(None).await.unwrap(), None);
    }

    #[tokio::test]
    async fn only_one_attempt_at_a_time() {
        let (auth, _) = auth(None, &[]);
        let second = async {
            let error = auth.attempt("busy", async { Ok(()) }).await.unwrap_err();
            auth.logout().await.unwrap();
            error
        };
        let (_, error) = tokio::join!(auth.attempt("busy", std::future::pending::<Result<(), Failure>>()), second);
        assert_eq!(error.message, "busy");
    }
}
