package dev.offdesk.desktop

import android.graphics.Color
import android.os.Bundle
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  override val handleBackNavigation: Boolean = false
  private var terminalWebView: WebView? = null
  private var keyboardVisible: Boolean? = null

  private fun isBundledShellUrl(url: String?): Boolean {
    if (url.isNullOrBlank()) return false
    return url.startsWith("http://tauri.localhost") ||
      url.startsWith("https://tauri.localhost") ||
      url.startsWith("tauri://")
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    terminalWebView = webView
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    // The app chrome is always dark regardless of the system theme, so force
    // light (white) system-bar icons; the default auto style picks dark icons
    // under a light system theme, unreadable on the dark strip we paint.
    enableEdgeToEdge(
      statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
      navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
    )
    super.onCreate(savedInstanceState)

    // Handle Android Back directly instead of WryActivity's blind `webView.goBack()`.
    // In `mobile_hub` mode, WebView history entry [0] is the bundled `tauri.localhost`
    // launch shell, so Chromium's History Manipulation Intervention or a root Back
    // press would otherwise pop straight into "Can't reach Hub / Not reached on launch".
    onBackPressedDispatcher.addCallback(
      this,
      object : OnBackPressedCallback(true) {
        override fun handleOnBackPressed() {
          val wv = terminalWebView
          if (wv == null) {
            moveTaskToBack(true)
            return
          }
          wv.evaluateJavascript(
            "(function(){ return typeof window.__odkHandleNativeBack === 'function' ? window.__odkHandleNativeBack() : 'unhandled'; })()",
          ) { raw ->
            val result = raw?.trim()?.trim('"')
            when (result) {
              "handled" -> Unit
              "exit" -> moveTaskToBack(true)
              else -> {
                val currentUrl = wv.url
                val history = wv.copyBackForwardList()
                val prevUrl = if (history.currentIndex > 0) {
                  history.getItemAtIndex(history.currentIndex - 1)?.url
                } else {
                  null
                }
                val wouldPopToBundledShell =
                  !isBundledShellUrl(currentUrl) && isBundledShellUrl(prevUrl)
                if (wv.canGoBack() && !wouldPopToBundledShell) {
                  wv.goBack()
                } else {
                  moveTaskToBack(true)
                }
              }
            }
          }
        }
      },
    )

    // Edge-to-edge lets the WebView draw under the status bar, and the
    // WebView does not expose that region via env(safe-area-inset-top), so
    // web content overlapped the clock/battery. Pad the content view by the
    // status-bar/cutout inset instead; the strip behind the status bar shows
    // the content background, matched to the app's bg0 color.
    //
    // Same for the soft keyboard: under edge-to-edge Android no longer
    // resizes the window for the IME, so the WebView stayed full-height
    // behind the keyboard and Chromium fell back to visual-viewport panning
    // to chase the caret. xterm moves its hidden textarea to the cursor cell
    // on every render, so busy TUIs (Cursor spinners/status lines) made the
    // page scroll frantically while typing. Padding the content view by the
    // IME inset genuinely shrinks the WebView instead — the layout viewport
    // resizes and there is nothing left to pan.
    val content = findViewById<android.view.View>(android.R.id.content)
    content.setBackgroundColor(Color.parseColor("#0b0c0f"))
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      // Android WebView does not reliably publish system navigation insets
      // to CSS. Reserve them here for both three-button and gesture navigation,
      // including side-mounted bars/cutouts in landscape and split screen.
      val bars = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
      )
      val ime = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
      // IME bounds already include the navigation bar. Adding them would leave
      // a second empty strip above the keyboard.
      view.setPadding(bars.left, bars.top, bars.right, maxOf(ime, bars.bottom))
      val visible = insets.isVisible(WindowInsetsCompat.Type.ime())
      if (keyboardVisible != visible) {
        keyboardVisible = visible
        // The IME's own dismiss button does not necessarily blur the DOM
        // textarea. Tell the bundled/Hub UI the real state, including floating
        // keyboards and split-screen layouts where viewport heuristics fail.
        terminalWebView?.evaluateJavascript(
          "window.dispatchEvent(new CustomEvent('offdesk:keyboard-visibility', {detail: $visible}))",
          null,
        )
      }
      insets
    }
  }
}
