package io.zplayer.tv

import android.view.KeyEvent
import android.webkit.WebView
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
    private var browser: WebView? = null

    override fun onWebViewCreate(webView: WebView) {
        super.onWebViewCreate(webView)
        browser = webView
        webView.requestFocus()
    }

    // Home and task switches bypass the WebView's Back handler.
    var openingSpotify = false

    override fun onUserLeaveHint() {
        if (!openingSpotify) browser?.evaluateJavascript("window.dispatchEvent(new Event('tv-leave'))", null)
        super.onUserLeaveHint()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) {
            openingSpotify = false
            WindowCompat.getInsetsController(window, window.decorView).hide(WindowInsetsCompat.Type.systemBars())
            browser?.evaluateJavascript("window.dispatchEvent(new Event('tv-resume'))", null)
        }
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val key = when (event.keyCode) {
            KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> "MediaPlayPause"
            KeyEvent.KEYCODE_MEDIA_PLAY -> "MediaPlay"
            KeyEvent.KEYCODE_MEDIA_PAUSE -> "MediaPause"
            KeyEvent.KEYCODE_MEDIA_NEXT -> "MediaTrackNext"
            KeyEvent.KEYCODE_MEDIA_PREVIOUS -> "MediaTrackPrevious"
            else -> return super.dispatchKeyEvent(event)
        }
        if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) {
            browser?.evaluateJavascript("window.dispatchEvent(new KeyboardEvent('keydown',{key:'$key'}))", null)
        }
        return true
    }
}
