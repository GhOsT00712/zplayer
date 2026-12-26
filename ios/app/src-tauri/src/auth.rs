//! Spotify sign-in for ZPLAYER on iPhone. Token refresh, the API proxy, scopes and errors live in
//! `zplayer-spotify-auth`; this file keeps what is iPhone-only:
//! - Spotify sends Safari back to `io.zplayer.ios://callback`, which iOS opens in this app (Tauri's
//!   deep-link plugin); `deep_link` hands the code to the waiting sign-in.
//! - The session is a static, not Tauri state: the lock screen card's buttons (card.rs) use it when
//!   iOS starts ZPLAYER in the background, where Tauri never sets up a window.
//! - The refresh token is a file in the app's private storage, as on Android.
//! - No `streaming` scope: playback goes through the Spotify app (App Remote), not the web player.

use std::path::PathBuf;
use std::sync::{Arc, LazyLock};
use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Value};
use tauri::AppHandle;
use tauri_plugin_opener::OpenerExt;
use tokio::sync::oneshot;
use url::Url;
use zplayer_spotify_auth::scopes::{scope_string, IOS_EXTRA};
use zplayer_spotify_auth::{
    new_pkce_parameters, pkce_challenge, Approval, Auth, Credential, CredentialStore, Failure,
};

use crate::native;

pub const REDIRECT: &str = "io.zplayer.ios://callback";
const DASHBOARD: &str = "https://developer.spotify.com/dashboard";
const SPOTIFY_STORE: &str = "https://apps.apple.com/app/id324684580";
/// Optional: build with SPOTIFY_CLIENT_ID set to fill in the Client ID on the sign-in screen.
const BUILT_IN_CLIENT_ID: Option<&str> = option_env!("SPOTIFY_CLIENT_ID");

/// The sign-in kept as a file in the app's private data folder.
struct FileStore;

impl FileStore {
    fn path(&self) -> Result<PathBuf, Failure> {
        // iOS points HOME at the app's own container
        std::env::var_os("HOME")
            .map(|home| PathBuf::from(home).join("Library/Application Support/ZPLAYER/spotify-sign-in.json"))
            .ok_or_else(|| Failure::local("The app's storage isn't available."))
    }
}

impl CredentialStore for FileStore {
    fn read(&self) -> Result<Option<Credential>, Failure> {
        match std::fs::read_to_string(self.path()?) {
            Ok(text) => serde_json::from_str(&text).map(Some).map_err(|_| {
                Failure::local("The saved sign-in is unreadable. Sign out in Settings and connect again.")
            }),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(Failure::local(format!("Could not read the saved sign-in: {error}"))),
        }
    }

    fn save(&self, credential: &Credential) -> Result<(), Failure> {
        let path = self.path()?;
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)
                .map_err(|e| Failure::local(format!("Could not save the sign-in: {e}")))?;
        }
        let text = serde_json::to_string(credential)
            .map_err(|_| Failure::local("Could not encode the sign-in."))?;
        // write next to it, then swap in, so a crash never leaves half a file
        let partial = path.with_extension("json.part");
        std::fs::write(&partial, text)
            .and_then(|()| std::fs::rename(&partial, &path))
            .map_err(|e| Failure::local(format!("Could not save the sign-in: {e}")))
    }

    fn delete(&self) -> Result<(), Failure> {
        match std::fs::remove_file(self.path()?) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(Failure::local(format!("Could not clear the saved sign-in: {error}"))),
        }
    }
}

/// A sign-in waiting for the browser to come back.
struct Pending {
    state: String,
    reply: oneshot::Sender<Result<String, Failure>>,
}

/// Shared Spotify session plus the iPhone redirect and storage glue.
pub struct Spotify {
    pub auth: Auth,
    pending: std::sync::Mutex<Option<Pending>>,
}

pub static SPOTIFY: LazyLock<Spotify> = LazyLock::new(Spotify::new);

impl Spotify {
    fn new() -> Self {
        Self { auth: Auth::new(Arc::new(FileStore)), pending: std::sync::Mutex::new(None) }
    }

    /// Called when iOS opens `io.zplayer.ios://callback?...` in this app. False when it isn't the
    /// answer to the waiting sign-in.
    pub fn deep_link(&self, url: &Url) -> bool {
        if url.scheme() != "io.zplayer.ios" || url.host_str() != Some("callback") {
            return false;
        }
        let pairs: std::collections::HashMap<_, _> = url.query_pairs().into_owned().collect();
        let mut pending = self.pending.lock().unwrap();
        let Some(waiting) = pending.take_if(|p| pairs.get("state") == Some(&p.state)) else { return false };
        let result = match pairs.get("code").filter(|code| !code.is_empty() && !pairs.contains_key("error")) {
            Some(code) => Ok(code.clone()),
            None => Err(Failure::local(match pairs.get("error").map(String::as_str) {
                Some("access_denied") => "Sign-in was cancelled in Spotify. Try connect again.",
                _ => "Spotify couldn't complete the sign-in. Try connect again.",
            })),
        };
        let _ = waiting.reply.send(result);
        true
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    client_id: String,
    redirect_uri: &'static str,
}

#[tauri::command]
pub fn auth_settings() -> Settings {
    Settings { client_id: BUILT_IN_CLIENT_ID.unwrap_or_default().to_owned(), redirect_uri: REDIRECT }
}

#[tauri::command]
pub async fn auth_restore() -> Result<bool, Failure> {
    Ok(SPOTIFY.auth.access(None).await?.is_some())
}

/// Scopes Spotify granted to the saved sign-in, so the frontend can ask to reconnect when one is missing.
#[tauri::command]
pub async fn auth_scopes() -> Result<Vec<String>, Failure> {
    SPOTIFY.auth.granted_scopes().await
}

/// The Client ID of the saved sign-in (App Remote needs it to connect to the Spotify app).
#[tauri::command]
pub async fn auth_client_id() -> Result<Option<String>, Failure> {
    SPOTIFY.auth.client_id().await
}

#[tauri::command]
pub async fn auth_login(
    handle: AppHandle,
    client_id: String,
) -> Result<(), Failure> {
    SPOTIFY.auth.sign_in("A sign-in attempt is already open.", approve(&handle, client_id)).await
}

async fn approve(handle: &AppHandle, client_id: String) -> Result<Approval, Failure> {
    let client_id = client_id.trim().to_owned();
    if client_id.len() != 32 || !client_id.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err(Failure::local("Enter the 32-character Client ID from your Spotify app."));
    }

    let (verifier, state) = new_pkce_parameters();
    let code = authorize(handle, &client_id, state, &pkce_challenge(&verifier), &scope_string(IOS_EXTRA)).await?;
    Ok(Approval { client_id, code, redirect_uri: REDIRECT.to_owned(), verifier })
}

async fn authorize(handle: &AppHandle, client_id: &str, state: String, challenge: &str, scopes: &str) -> Result<String, Failure> {
    let (reply, code) = oneshot::channel();
    *SPOTIFY.pending.lock().unwrap() = Some(Pending { state: state.clone(), reply });

    let mut url = Url::parse("https://accounts.spotify.com/authorize").unwrap();
    url.query_pairs_mut().extend_pairs([
        ("client_id", client_id),
        ("response_type", "code"),
        ("redirect_uri", REDIRECT),
        ("code_challenge_method", "S256"),
        ("code_challenge", challenge),
        ("state", &state),
        ("scope", scopes),
    ]);
    handle
        .opener()
        .open_url(url.as_str(), None::<&str>)
        .map_err(|_| Failure::local("Could not open the browser."))?;

    let code = match tokio::time::timeout(Duration::from_secs(300), code).await {
        Ok(Ok(result)) => result?,
        Ok(Err(_)) => return Err(Failure::local("The sign-in was interrupted. Try connect again.")),
        Err(_) => {
            SPOTIFY.pending.lock().unwrap().take();
            return Err(Failure::local("Sign-in timed out after five minutes. Try connect again."));
        }
    };
    Ok(code)
}

/// Signs in the TV: scan its code, get it a Spotify code of its own, and send that over the home network.
#[tauri::command]
pub async fn connect_tv(handle: AppHandle) -> Result<(), Failure> {
    SPOTIFY.auth.attempt("Finish the open sign-in first.", async {
        let client = SPOTIFY.auth.client_id().await?.ok_or_else(|| Failure::local("Sign in first."))?;
        let scan = native::call("scanTv", json!({})).await?;
        let challenge = scan["challenge"].as_str().ok_or_else(|| Failure::local("Invalid code."))?;
        let (_, state) = new_pkce_parameters();
        let code = authorize(&handle, &client, state, challenge, &scope_string(&[])).await?;
        native::call("sendTv", json!({ "client": client, "code": code })).await.map(|_| ())
    }).await
}

/// Guided setup: opens the Spotify Developer Dashboard. The address is fixed here, never taken from the page.
#[tauri::command]
pub fn open_spotify_dashboard(handle: AppHandle) -> Result<(), Failure> {
    handle
        .opener()
        .open_url(DASHBOARD, None::<&str>)
        .map_err(|_| Failure::local("Could not open the Spotify dashboard in the browser."))
}

#[tauri::command]
pub fn open_spotify_store(handle: AppHandle) -> Result<(), Failure> {
    handle
        .opener()
        .open_url(SPOTIFY_STORE, None::<&str>)
        .map_err(|_| Failure::local("Could not open the App Store."))
}

#[tauri::command]
pub async fn auth_logout() -> Result<(), Failure> {
    SPOTIFY.auth.logout().await
}

#[tauri::command]
pub async fn spotify_api(
    path: String,
    method: String,
    body: Option<Value>,
) -> Result<Value, Failure> {
    SPOTIFY.auth.api(&path, &method, body).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn callback_with_wrong_state_is_ignored() {
        let app = Spotify::new();
        let (reply, mut code) = oneshot::channel();
        *app.pending.lock().unwrap() = Some(Pending { state: "good".into(), reply });
        assert!(!app.deep_link(&Url::parse("io.zplayer.ios://callback?code=abc&state=bad").unwrap()));
        assert!(code.try_recv().is_err());
        assert!(app.deep_link(&Url::parse("io.zplayer.ios://callback?code=abc&state=good").unwrap()));
        assert_eq!(code.try_recv().unwrap().unwrap(), "abc");
    }
}
