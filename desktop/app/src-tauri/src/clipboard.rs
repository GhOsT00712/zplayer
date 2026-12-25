//! Guided setup reads a copied Client ID when you come back from the browser. The Mac's webview only
//! reads the clipboard after a click and a "Paste" prompt, so the Mac app reads it here instead.
//! WebView2 lets the page read it directly (see enable_clipboard_access in main.rs).

#[cfg(target_os = "macos")]
#[tauri::command]
pub fn clipboard_text() -> Result<String, String> {
    arboard::Clipboard::new()
        .and_then(|mut clipboard| clipboard.get_text())
        .map_err(|error| format!("Could not read the clipboard: {error}"))
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
pub fn clipboard_text() -> Result<String, String> {
    Err("The page reads the clipboard itself on this system.".into())
}
