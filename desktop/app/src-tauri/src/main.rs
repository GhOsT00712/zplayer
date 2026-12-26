#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod auth;
mod clipboard;
mod origin;

use auth::{
    auth_client_id, auth_login, auth_logout, auth_restore, auth_scopes, auth_settings, open_spotify_dashboard,
    spotify_api, spotify_open_source, spotify_sdk_token,
};
use clipboard::clipboard_text;
use origin::{allow_navigation, loopback_bootstrap};
use tauri::{webview::NewWindowResponse, WebviewUrl, WebviewWindowBuilder};

/// The Mac's webview is Safari's engine but leaves Safari's name out of its user agent. Spotify's
/// player supports Safari by name, so say which browser this matches.
#[cfg(target_os = "macos")]
const SAFARI_USER_AGENT: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15";

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(auth::new_auth())
        .manage(origin::FrontendServer::default())
        .invoke_handler(tauri::generate_handler![
            auth_settings,
            auth_restore,
            auth_scopes,
            auth_client_id,
            auth_login,
            auth_logout,
            spotify_sdk_token,
            spotify_api,
            spotify_open_source,
            open_spotify_dashboard,
            loopback_bootstrap,
            clipboard_text
        ])
        .setup(|app| {
            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("ZPLAYER")
                .inner_size(1280.0, 800.0)
                .min_inner_size(640.0, 520.0)
                // Guided setup reads a copied Client ID; without this WebView2 asks for permission first.
                .enable_clipboard_access()
                .on_navigation(allow_navigation)
                .on_new_window(|_, _| NewWindowResponse::Deny);
            // No Windows title bar: the app draws its own minimize / maximize / close buttons
            // and the top bars drag the window (see WindowControls in shared/theme/Controls.tsx).
            #[cfg(not(target_os = "macos"))]
            let window = window.decorations(false).shadow(true);
            // The Mac keeps its own close / minimize / zoom buttons, drawn over the page (see
            // TitleBar in shared/theme/Controls.tsx).
            #[cfg(target_os = "macos")]
            let window = window
                .title_bar_style(tauri::TitleBarStyle::Overlay)
                .hidden_title(true)
                .user_agent(SAFARI_USER_AGENT);
            window.build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Could not run ZPLAYER");
}
