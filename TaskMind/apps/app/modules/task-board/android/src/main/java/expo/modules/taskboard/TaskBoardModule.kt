package expo.modules.taskboard

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.LinearLayout.LayoutParams
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.io.ByteArrayInputStream
import java.net.URI

class TaskBoardModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("TaskBoard")

    View(TaskBoardView::class) {
      Events("onBoardState")
      Prop("board") { view: TaskBoardView, session: BoardSession -> view.open(session) }
      OnViewDestroys { view: TaskBoardView -> view.close() }
    }
  }
}

internal class BoardSession : Record {
  @Field var url: String = ""
  @Field var cookieName: String = ""
  @Field var token: String = ""
}

internal class BoardLocation private constructor(val url: URI) {
  val path = url.rawPath
  val accountPath = path.removeSuffix("taskmind/") + "account/"
  private val port = if (url.port == -1) 443 else url.port

  companion object {
    fun parse(value: String): BoardLocation? {
      val url = runCatching { URI(value) }.getOrNull() ?: return null
      if (url.scheme != "https" || url.host.isNullOrEmpty() || url.rawUserInfo != null ||
        url.rawQuery != null || url.rawFragment != null || url.rawPath !in setOf("/taskmind/", "/test/taskmind/", "/dev/taskmind/")) return null
      return BoardLocation(url)
    }
  }

  fun route(value: Uri): Uri? {
    val targetPort = if (value.port == -1) 443 else value.port
    if (value.scheme != "https" || value.host != url.host || value.userInfo != null || targetPort != port) return null
    return value
  }

  fun isSignOut(value: Uri): Boolean = value.encodedPath == accountPath &&
    (value.getQueryParameter("next") != null || value.getQueryParameter("native_signed_out") == "taskmind")
}

internal class TaskBoardView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  override val shouldUseAndroidLayout = true
  private val onBoardState by EventDispatcher()
  private var webView: WebView? = null
  private var clearSessionCookie: (() -> Unit)? = null
  private var stopped = false

  @SuppressLint("SetJavaScriptEnabled")
  fun open(session: BoardSession) {
    if (webView != null || stopped) return
    val board = BoardLocation.parse(session.url)
    if (board == null || !session.cookieName.matches(Regex("[A-Za-z0-9_]+_APP_taskmind")) ||
      !session.token.matches(Regex("[a-f0-9]{64}"))) {
      post { stop("error") }
      return
    }

    val view = try {
      WebView(context)
    } catch (_: RuntimeException) {
      post { stop("error") }
      return
    }
    webView = view
    view.layoutParams = LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
    view.settings.apply {
      javaScriptEnabled = true
      javaScriptCanOpenWindowsAutomatically = false
      setSupportMultipleWindows(true)
      allowFileAccess = false
      allowContentAccess = false
      mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
      cacheMode = WebSettings.LOAD_NO_CACHE
    }
    view.webChromeClient = WebChromeClient()
    view.webViewClient = clientFor(board)
    addView(view)

    val cookies = CookieManager.getInstance()
    cookies.setAcceptCookie(true)
    cookies.setAcceptThirdPartyCookies(view, false)
    val origin = board.url.toString()
    val attributes = "Path=${board.path}; Secure; HttpOnly; SameSite=Lax"
    clearSessionCookie = { cookies.setCookie(origin, "${session.cookieName}=; $attributes; Max-Age=0") }

    // This jar belongs to the TaskMind app. Remove cookies left by older shells before loading private content.
    cookies.removeAllCookies {
      if (stopped || webView !== view) return@removeAllCookies
      cookies.setCookie(origin, "${session.cookieName}=${session.token}; $attributes") { stored ->
        if (stopped || webView !== view) return@setCookie
        if (stored) view.loadUrl(origin) else stop("error")
      }
    }
  }

  private fun clientFor(board: BoardLocation) = object : WebViewClient() {
    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
      if (!request.isForMainFrame) return true
      val target = board.route(request.url)
      if (target == null) {
        if (request.isRedirect) stop("error")
        return true
      }
      if (target.encodedPath == board.path) return false
      if (board.isSignOut(target)) {
        stop("signedOut")
      } else if (target.encodedPath == board.accountPath && target.encodedQuery == null && request.hasGesture()) {
        onBoardState(mapOf("kind" to "account"))
      } else if (request.isRedirect) {
        stop("error")
      }
      return true
    }

    // Android does not call shouldOverrideUrlLoading for POST navigations.
    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
      if (!request.isForMainFrame || board.route(request.url)?.encodedPath == board.path) return null
      return WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", emptyMap(), ByteArrayInputStream(byteArrayOf()))
    }

    override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
      val target = board.route(Uri.parse(url))
      if (target?.encodedPath == board.path) return
      stop(if (target != null && board.isSignOut(target)) "signedOut" else "error")
    }

    override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
      if (request.isForMainFrame) stop("error")
    }

    override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
      if (request.isForMainFrame && response.statusCode == 401) stop("signedOut")
    }

    override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
      if (!stopped) {
        close(rendererGone = true)
        onBoardState(mapOf("kind" to "error"))
      }
      return true
    }
  }

  private fun stop(kind: String) {
    if (stopped) return
    close()
    onBoardState(mapOf("kind" to kind))
  }

  fun close(rendererGone: Boolean = false) {
    if (stopped) return
    stopped = true
    clearSessionCookie?.invoke()
    clearSessionCookie = null
    webView?.let { view ->
      if (!rendererGone) view.stopLoading()
      removeView(view)
      Handler(Looper.getMainLooper()).post { view.destroy() }
    }
    webView = null
  }
}
