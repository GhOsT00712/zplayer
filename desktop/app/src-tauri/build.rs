fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "auth_settings",
            "auth_restore",
            "auth_scopes",
            "auth_client_id",
            "auth_login",
            "auth_logout",
            "spotify_sdk_token",
            "spotify_api",
            "spotify_open_source",
            "open_spotify_dashboard",
            "loopback_bootstrap",
            "clipboard_text",
        ]),
    ))
    .expect("Tauri build configuration failed");
}
