fn main() {
    // Generates allow-* permissions for the app's own commands (used in capabilities/default.json).
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "cancel_pairing",
            "auth_restore",
            "auth_scopes",
            "open_spotify",
            "auth_login",
            "auth_logout",
            "spotify_api",
        ]),
    ))
    .expect("failed to run tauri-build");
}
