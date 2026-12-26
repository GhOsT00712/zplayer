use serde_json::{json, Value};
use std::sync::Arc;
use tauri::{plugin::PluginHandle, Manager, State, Wry};
use zplayer_spotify_auth::{
    new_pkce_parameters, pkce_challenge, Approval, Auth, Credential, CredentialStore, Failure,
};

struct Native(PluginHandle<Wry>);
impl Native {
    fn call(&self, method: &str, args: Value) -> Result<Value, Failure> {
        self.0
            .run_mobile_plugin(method, args)
            .map_err(|e| Failure::local(e.to_string()))
    }
}

impl CredentialStore for Native {
    fn read(&self) -> Result<Option<Credential>, Failure> {
        let result = self.call("readCredential", json!({}))?;
        result["value"]
            .as_str()
            .map(|s| {
                serde_json::from_str(s)
                    .map_err(|_| Failure::local("Saved sign-in is unreadable. Pair again."))
            })
            .transpose()
    }

    fn save(&self, credential: &Credential) -> Result<(), Failure> {
        let value = serde_json::to_string(credential)
            .map_err(|_| Failure::local("Cannot encode sign-in."))?;
        self.call("saveCredential", json!({ "value": value }))
            .map(|_| ())
    }

    fn delete(&self) -> Result<(), Failure> {
        self.call("clearCredential", json!({})).map(|_| ())
    }
}

mod browser;

struct Tv {
    cancel: std::sync::Mutex<Option<tokio::sync::oneshot::Sender<()>>>,
    native: Arc<Native>,
    auth: Auth,
}

#[tauri::command]
async fn auth_login(
    app: State<'_, Tv>,
    handle: tauri::AppHandle,
    client_id: String,
) -> Result<(), Failure> {
    app.auth.sign_in("A code is already on screen.", approve(&app, handle, client_id)).await
}

async fn approve(app: &Tv, handle: tauri::AppHandle, client_id: String) -> Result<Approval, Failure> {
    use tauri::Emitter;
    if client_id == "browser" {
        let (tx, rx) = tokio::sync::oneshot::channel();
        *app.cancel.lock().unwrap() = Some(tx);
        let result = browser::login(handle, rx).await;
        app.cancel.lock().unwrap().take();
        return result;
    }
    let (verifier, session) = new_pkce_parameters();
    let qr: Value = app
        .native
        .0
        .run_mobile_plugin_async(
            "startPairing",
            json!({"session": session, "challenge": pkce_challenge(&verifier)}),
        )
        .await
        .map_err(|e| Failure::local(e.to_string()))?;
    handle
        .emit("pairing", qr)
        .map_err(|_| Failure::local("Could not show code."))?;
    let result: Value = app
        .native
        .0
        .run_mobile_plugin_async("receive", json!({"session":session}))
        .await
        .map_err(|e| Failure::local(e.to_string()))?;
    let code = result["code"]
        .as_str()
        .ok_or_else(|| Failure::local("Missing code."))?;
    let client = result["client"]
        .as_str()
        .ok_or_else(|| Failure::local("Missing client."))?;
    Ok(Approval {
        client_id: client.to_owned(),
        code: code.to_owned(),
        redirect_uri: "io.zplayer.android://callback".to_owned(),
        verifier,
    })
}

#[tauri::command]
async fn cancel_pairing(app: State<'_, Tv>) -> Result<(), Failure> {
    if let Some(tx) = app.cancel.lock().unwrap().take() {
        let _ = tx.send(());
        return Ok(());
    }
    app.native.call("cancelPairing", json!({})).map(|_| ())
}

#[tauri::command]
async fn open_spotify(app: State<'_, Tv>) -> Result<(), Failure> {
    app.native.call("openSpotify", json!({})).map(|_| ())
}

#[tauri::command]
async fn auth_restore(app: State<'_, Tv>) -> Result<bool, Failure> {
    Ok(app.auth.access(None).await?.is_some())
}
#[tauri::command]
async fn auth_scopes(app: State<'_, Tv>) -> Result<Vec<String>, Failure> {
    app.auth.granted_scopes().await
}
#[tauri::command]
async fn auth_logout(app: State<'_, Tv>) -> Result<(), Failure> {
    app.auth.logout().await
}
#[tauri::command]
async fn spotify_api(
    app: State<'_, Tv>,
    path: String,
    method: String,
    body: Option<Value>,
) -> Result<Value, Failure> {
    app.auth.api(&path, &method, body).await
}

#[tauri::mobile_entry_point]
pub fn run() {
    let plugin = tauri::plugin::Builder::<Wry>::new("tv")
        .setup(|app, api| {
            let native = Arc::new(Native(
                api.register_android_plugin("io.zplayer.tv", "TvPlugin")?,
            ));
            app.manage(Tv {
                cancel: Default::default(),
                auth: Auth::new(native.clone()),
                native,
            });
            Ok(())
        })
        .build();
    tauri::Builder::default()
        .plugin(plugin)
        .invoke_handler(tauri::generate_handler![
            auth_login,
            auth_restore,
            auth_logout,
            auth_scopes,
            spotify_api,
            open_spotify,
            cancel_pairing
        ])
        .run(tauri::generate_context!())
        .expect("Could not run ZPLAYER TV");
}
