use reqwest::{Client, StatusCode, Url};
use serde_json::{json, Value};
use std::time::Duration;
use tauri::Emitter;
use tokio::sync::oneshot;
use zplayer_spotify_auth::{
    new_pkce_parameters, pkce_challenge, scopes::scope_string, Auth, Failure,
};

const LOCAL: &str = "http://127.0.0.1:17654";

pub async fn login(
    auth: &Auth,
    handle: tauri::AppHandle,
    mut cancel: oneshot::Receiver<()>,
) -> Result<(), Failure> {
    let origin = option_env!("ZPLAYER_RELAY_ORIGIN").unwrap_or(LOCAL);
    let base = Url::parse(origin).map_err(|_| Failure::local("Invalid pairing relay address."))?;
    if (base.scheme() != "https" && origin != LOCAL)
        || base.origin().ascii_serialization() != origin
    {
        return Err(Failure::local(
            "Use an HTTPS origin without a trailing slash.",
        ));
    }
    let client_id = option_env!("SPOTIFY_CLIENT_ID").ok_or_else(|| {
        Failure::local("Build TV with the Spotify Client ID to enable camera sign-in.")
    })?;
    let (verifier, _) = new_pkce_parameters();
    let http = Client::builder()
        .timeout(Duration::from_secs(6))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| Failure::local("Cannot initialize pairing."))?;
    let offline = || {
        Failure::local(if origin == LOCAL {
            "Start the local pairing relay on your PC and connect the TV through ADB."
        } else {
            "Cannot reach the pairing relay. Check your connection."
        })
    };
    let response = http
        .post(format!("{origin}/start"))
        .header("x-zplayer", "tv")
        .header("x-client", client_id)
        .header("x-challenge", pkce_challenge(&verifier))
        .header("x-scope", scope_string(&[]))
        .send()
        .await
        .map_err(|_| offline())?;
    if response.status() != StatusCode::CREATED {
        return Err(offline());
    }
    let session: Value = response.json().await.map_err(|_| offline())?;
    let field = |name: &str| {
        session[name]
            .as_str()
            .filter(|s| {
                s.len() == 43
                    && s.bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
            })
            .ok_or_else(offline)
    };
    let state = field("state")?;
    let secret = field("secret")?;
    let ticket = field("ticket")?;
    let request = |path: &str| {
        http.post(format!("{origin}/{path}"))
            .header("x-zplayer", "tv")
            .header("x-state", state)
            .bearer_auth(secret)
    };
    let poll = async {
        handle
            .emit(
                "pairing",
                json!({"url": format!("{origin}/pair?ticket={ticket}"), "local":origin == LOCAL}),
            )
            .map_err(|_| Failure::local("Cannot display the code."))?;
        loop {
            tokio::time::sleep(Duration::from_secs(2)).await;
            let Ok(response) = request("poll").send().await else {
                continue;
            };
            match response.status() {
                StatusCode::NO_CONTENT => continue,
                StatusCode::GONE => return Err(Failure::local("Code expired. Get a new code.")),
                StatusCode::OK => {
                    let result: Value = response.json().await.map_err(|_| offline())?;
                    return result["code"]
                        .as_str()
                        .map(str::to_owned)
                        .ok_or_else(|| Failure::local("Spotify sign-in cancelled."));
                }
                _ => return Err(offline()),
            }
        }
    };
    let result = tokio::select! {
        _ = &mut cancel => Err(Failure::local("Pairing cancelled.")),
        _ = tokio::time::sleep(Duration::from_secs(300)) => Err(Failure::local("Code expired. Get a new code.")),
        result = poll => result,
    };
    let code = match result {
        Ok(code) => code,
        Err(error) => {
            let _ = request("cancel")
                .timeout(Duration::from_secs(2))
                .send()
                .await;
            return Err(error);
        }
    };
    auth.complete_login(
        client_id.to_owned(),
        &code,
        &format!("{origin}/callback"),
        &verifier,
    )
    .await
}
