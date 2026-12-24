//! Calls between Rust and Swift. The functions named zp_* in the `extern` block are written in
//! Swift (gen/apple/Sources/zplayer-ios/Bridge.swift) and linked in by Xcode; the ones marked
//! `no_mangle` here are declared for Swift in Bridging-Header.h.

use std::collections::HashMap;
use std::ffi::{c_char, CStr, CString};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex};

use serde_json::{json, Value};
use tokio::sync::oneshot;
use url::Url;
use zplayer_spotify_auth::Failure;

use crate::auth::SPOTIFY;

#[cfg(target_os = "ios")]
mod swift {
    use std::ffi::{c_char, c_void};
    extern "C" {
        /// Gives Swift the page's WKWebView, for events and the back swipe.
        pub fn zp_attach(webview: *mut c_void);
        /// Runs `{ "method": ..., ... }`; the answer comes to `zp_reply` with the same id.
        pub fn zp_call(id: u64, json: *const c_char);
    }
}

pub fn attach(webview: &tauri::Webview) {
    #[cfg(target_os = "ios")]
    let _ = webview.with_webview(|view| unsafe { swift::zp_attach(view.inner().cast()) });
    #[cfg(not(target_os = "ios"))]
    let _ = webview;
}

type Reply = Result<Value, String>;
static WAITING: LazyLock<Mutex<HashMap<u64, oneshot::Sender<Reply>>>> = LazyLock::new(Mutex::default);
static NEXT_ID: AtomicU64 = AtomicU64::new(1);

/// Runs a Swift method and waits for its answer.
pub async fn call(method: &str, mut args: Value) -> Result<Value, Failure> {
    args["method"] = method.into();
    let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
    let (reply, answer) = oneshot::channel();
    WAITING.lock().unwrap().insert(id, reply);
    send(id, &args);
    answer
        .await
        .map_err(|_| Failure::local("The iPhone didn't answer. Try again."))?
        .map_err(Failure::local)
}

fn send(id: u64, args: &Value) {
    // JSON escapes control characters, so there is never a NUL inside
    let text = CString::new(args.to_string()).unwrap_or_default();
    #[cfg(target_os = "ios")]
    unsafe {
        swift::zp_call(id, text.as_ptr())
    };
    #[cfg(not(target_os = "ios"))]
    {
        let _ = text;
        finish(id, Err("This needs an iPhone.".into()));
    }
}

fn finish(id: u64, reply: Reply) {
    if let Some(waiting) = WAITING.lock().unwrap().remove(&id) {
        let _ = waiting.send(reply);
    }
}

/// Swift's answer to `zp_call`: JSON when `ok`, otherwise a message to show.
///
/// # Safety
/// `text` must be a valid C string for the length of the call.
#[no_mangle]
pub unsafe extern "C" fn zp_reply(id: u64, ok: bool, text: *const c_char) {
    let text = CStr::from_ptr(text).to_string_lossy().into_owned();
    finish(id, if ok { Ok(serde_json::from_str(&text).unwrap_or(Value::Null)) } else { Err(text) });
}

/// Hands Swift a link that wasn't the waiting sign-in's.
pub fn open_url(url: &Url) {
    let url = url.to_string();
    tauri::async_runtime::spawn(async move { call("openUrl", json!({ "url": url })).await });
}

/// `{ installed, bundleId }`: whether the Spotify app is here, and the bundle ID this copy was
/// installed under (sideloading tools change it), which the Spotify dashboard needs.
#[tauri::command]
pub async fn native_info() -> Result<Value, Failure> {
    call("info", json!({})).await
}

#[tauri::command]
pub async fn clipboard_text() -> Result<Value, Failure> {
    call("clipboard", json!({})).await
}

/// Connects to the Spotify app with the sign-in's own token, which has `app-remote-control`.
#[tauri::command]
pub async fn remote_connect() -> Result<Value, Failure> {
    let missing = || Failure::local("Sign in first.");
    let token = SPOTIFY.auth.access(None).await?.ok_or_else(missing)?;
    let client = SPOTIFY.auth.client_id().await?.ok_or_else(missing)?;
    call("connect", json!({ "token": token, "clientId": client })).await
}

/// What the page may ask of the player. Checked here so it can't reach the other Swift methods.
const PLAYER: &[&str] = &[
    "disconnect", "refreshState", "play", "playAt", "playTracks", "pause", "resume", "next",
    "previous", "seek", "setShuffle", "setRepeat", "card", "keepAwake",
];

#[tauri::command]
pub async fn remote_call(method: String, args: Value) -> Result<Value, Failure> {
    if !PLAYER.contains(&method.as_str()) || !args.is_object() {
        return Err(Failure::local("Unknown player command."));
    }
    call(&method, args).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn replies_reach_the_call_that_asked() {
        let (send_a, mut a) = oneshot::channel();
        let (send_b, mut b) = oneshot::channel();
        WAITING.lock().unwrap().extend([(u64::MAX, send_a), (u64::MAX - 1, send_b)]);
        let text = CString::new("{\"ok\":1}").unwrap();
        unsafe { zp_reply(u64::MAX - 1, true, text.as_ptr()) };
        assert!(a.try_recv().is_err());
        assert_eq!(b.try_recv().unwrap().unwrap()["ok"], 1);
        unsafe { zp_reply(u64::MAX, false, text.as_ptr()) };
        assert!(a.try_recv().unwrap().is_err());
    }

    #[test]
    fn the_page_only_reaches_player_methods() {
        let blocked = tauri::async_runtime::block_on(remote_call("openUrl".into(), json!({})));
        assert_eq!(blocked.unwrap_err().message, "Unknown player command.");
    }
}
