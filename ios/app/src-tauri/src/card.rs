//! The lock screen card's buttons. iOS wakes ZPLAYER in the background for a moment when one is
//! tapped, without its window or a connection to the Spotify app, so these go through the Web API,
//! which reaches the Spotify app while it's playing or was just paused.

use std::ffi::{c_char, c_void, CStr, CString};
use std::time::Duration;

use serde_json::{json, Value};
use zplayer_spotify_auth::Failure;

use crate::auth::SPOTIFY;

/// Swift's callback: JSON (see `summary`), or null when Spotify couldn't be reached.
type Done = extern "C" fn(*mut c_void, *const c_char);

struct Context(*mut c_void);
// Swift hands over a retained object and takes it back in the callback, once.
unsafe impl Send for Context {}

/// Runs a card button: "toggle", "next", "previous" or "refresh".
///
/// # Safety
/// `action` must be a valid C string for the length of the call. `done` runs exactly once.
#[no_mangle]
pub unsafe extern "C" fn zp_card_action(action: *const c_char, context: *mut c_void, done: Done) {
    let action = CStr::from_ptr(action).to_string_lossy().into_owned();
    let context = Context(context);
    tauri::async_runtime::spawn(async move {
        let context = context;
        let text = match run(&action).await {
            Ok(state) => CString::new(state.to_string()).ok(),
            // 404: no Spotify app is awake, so nothing is playing
            Err(error) if error.status == Some(404) => CString::new("{\"stopped\":true}").ok(),
            Err(_) => None,
        };
        done(context.0, text.as_ref().map_or(std::ptr::null(), |t| t.as_ptr()));
    });
}

async fn api(path: &str, method: &str) -> Result<Value, Failure> {
    SPOTIFY.auth.api(path, method, None).await
}

async fn run(action: &str) -> Result<Value, Failure> {
    let before = api("/me/player", "GET").await?;
    match action {
        // what Spotify is really doing, because the card can be out of date
        "toggle" if before["is_playing"] == true => api("/me/player/pause", "PUT").await?,
        "toggle" => api("/me/player/play", "PUT").await?,
        "next" => api("/me/player/next", "POST").await?,
        "previous" => api("/me/player/previous", "POST").await?,
        _ => Value::Null,
    };
    // Spotify takes a moment to report a change
    let mut after = before.clone();
    for _ in 0..5 {
        if action != "refresh" {
            tokio::time::sleep(Duration::from_millis(400)).await;
            after = api("/me/player", "GET").await?;
        }
        if action == "refresh" || changed(&before, &after) {
            break;
        }
    }
    let queue = api("/me/player/queue", "GET").await.unwrap_or_default();
    Ok(summary(&after, &queue))
}

fn changed(before: &Value, after: &Value) -> bool {
    let progress = |state: &Value| state["progress_ms"].as_u64().unwrap_or(0);
    before["item"]["uri"] != after["item"]["uri"]
        || before["is_playing"] != after["is_playing"]
        // previous, early in a playlist or late in a song, starts the same song again
        || progress(after) < progress(before)
}

fn artists(item: &Value) -> String {
    let names = item["artists"].as_array().into_iter().flatten().filter_map(|a| a["name"].as_str());
    names.collect::<Vec<_>>().join(", ")
}

/// The song in the shape Swift's `Song` reads.
fn summary(state: &Value, queue: &Value) -> Value {
    let item = &state["item"];
    if !item.is_object() {
        return json!({ "stopped": true });
    }
    // Spotify lists images widest first; the card's is small
    let image = item["album"]["images"].as_array().and_then(|all| {
        all.iter().rev().find(|i| i["width"].as_u64().unwrap_or(0) >= 200).or(all.first())
    });
    let next = queue["queue"].as_array().and_then(|songs| songs.first());
    json!({
        "title": item["name"],
        "artist": artists(item),
        "image": image.map(|i| i["url"].clone()),
        "paused": state["is_playing"] != true,
        "positionMs": state["progress_ms"].as_u64().unwrap_or(0),
        "durationMs": item["duration_ms"].as_u64().unwrap_or(0),
        "nextTitle": next.map(|n| n["name"].clone()),
        "nextArtist": next.map(artists),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn playing(uri: &str, progress: u64) -> Value {
        json!({ "is_playing": true, "progress_ms": progress, "item": {
            "uri": uri, "name": "Song", "duration_ms": 200_000,
            "artists": [{ "name": "A" }, { "name": "B" }],
            "album": { "images": [{ "url": "big", "width": 640 }, { "url": "mid", "width": 300 }, { "url": "small", "width": 64 }] },
        }})
    }

    #[test]
    fn summary_names_the_song_and_what_is_next() {
        let queue = json!({ "queue": [{ "name": "After", "artists": [{ "name": "C" }] }] });
        let song = summary(&playing("a", 1000), &queue);
        assert_eq!(song["artist"], "A, B");
        assert_eq!(song["image"], "mid");
        assert_eq!(song["paused"], false);
        assert_eq!((&song["nextTitle"], &song["nextArtist"]), (&json!("After"), &json!("C")));
        assert_eq!(summary(&playing("a", 0), &Value::Null)["nextTitle"], Value::Null);
        assert_eq!(summary(&Value::Null, &queue)["stopped"], true);
    }

    #[test]
    fn notices_every_kind_of_change() {
        let before = playing("a", 60_000);
        assert!(!changed(&before, &playing("a", 60_400)));
        assert!(changed(&before, &playing("b", 60_400)));
        assert!(changed(&before, &playing("a", 100)));
        let mut paused = playing("a", 60_400);
        paused["is_playing"] = json!(false);
        assert!(changed(&before, &paused));
    }
}
