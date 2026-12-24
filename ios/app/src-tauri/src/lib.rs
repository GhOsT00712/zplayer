//! ZPLAYER for iPhone: a Tauri v2 shell around the phone UI in android/frontend.
//! - auth.rs: Spotify sign-in and the Web API.
//! - native.rs: calls between Rust and the Swift in gen/apple/Sources (the Spotify app, the lock
//!   screen card, the TV code scanner).
//! - card.rs: what the lock screen card's buttons do.

mod auth;
mod card;
mod native;

use tauri::webview::PageLoadEvent;
use tauri_plugin_deep_link::DeepLinkExt;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_deep_link::init())
        .invoke_handler(tauri::generate_handler![
            auth::auth_settings,
            auth::auth_restore,
            auth::auth_scopes,
            auth::auth_client_id,
            auth::auth_login,
            auth::auth_logout,
            auth::spotify_api,
            auth::connect_tv,
            auth::open_spotify_dashboard,
            auth::open_spotify_store,
            native::native_info,
            native::clipboard_text,
            native::remote_connect,
            native::remote_call,
        ])
        .on_page_load(|webview, page| {
            // before the page's scripts run, so no player event is lost
            if page.event() == PageLoadEvent::Started {
                native::attach(webview);
            }
        })
        .setup(|app| {
            // Both sign-in and the Spotify app's "allow ZPLAYER" screen come back to
            // io.zplayer.ios://callback. Whatever isn't the waiting sign-in is for the Spotify SDK.
            app.deep_link().on_open_url(|event| {
                for url in event.urls() {
                    if !auth::SPOTIFY.deep_link(&url) {
                        native::open_url(&url);
                    }
                }
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Could not run ZPLAYER");
}
