package com.seancheren.mindsignin

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.webkit.CookieManager
import androidx.appcompat.app.AppCompatActivity
import androidx.browser.customtabs.CustomTabsIntent
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL

@InvokeArg
class AuthenticateArgs {
  lateinit var url: String
  lateinit var callbackScheme: String
}

@InvokeArg
class RedeemArgs {
  lateinit var url: String
  lateinit var body: String
}

@InvokeArg
class CookieArgs {
  lateinit var url: String
  lateinit var header: String
}

@InvokeArg
class ClearArgs {
  lateinit var url: String
  lateinit var name: String
}

@InvokeArg
class UrlArgs {
  lateinit var url: String
}

/**
 * The Android half of the shells' sign-in: a Custom Tab on the confirm page, the redemption POST, and the webview's cookie
 * store (wry's cookie calls do nothing on Android). Every check is in the Rust protocol; nothing here logs an address, a code
 * or a reply.
 */
@TauriPlugin
class SigninPlugin(private val activity: Activity) : Plugin(activity) {
  companion object {
    private val lock = Any()
    private var pending: Invoke? = null
    private var scheme: String? = null
    private var leftForBrowser = false

    /** SigninRedirectActivity hands the return here; true when a sign-in was waiting for it. */
    fun deliver(uri: Uri): Boolean {
      val invoke: Invoke
      synchronized(lock) {
        val waiting = pending ?: return false
        if (uri.scheme != scheme) return false
        invoke = waiting
        pending = null
      }
      invoke.resolve(JSObject().put("url", uri.toString()))
      return true
    }

    private fun cancelPending() {
      val invoke: Invoke
      synchronized(lock) {
        invoke = pending ?: return
        pending = null
      }
      invoke.resolve(JSObject().put("cancelled", true))
    }
  }

  private val main = Handler(Looper.getMainLooper())

  @Command
  fun authenticate(invoke: Invoke) {
    val args = invoke.parseArgs(AuthenticateArgs::class.java)
    val uri = Uri.parse(args.url)
    if (uri.scheme != "https" && uri.host != "127.0.0.1") { invoke.reject("bad address"); return }
    cancelPending()   // a second sign-in replaces the first
    synchronized(lock) { pending = invoke; scheme = args.callbackScheme; leftForBrowser = false }
    activity.runOnUiThread {
      try {
        CustomTabsIntent.Builder().setShowTitle(true).build().launchUrl(activity, uri)
      } catch (e: Exception) {
        synchronized(lock) { if (pending === invoke) pending = null }
        invoke.reject("no browser")
      }
    }
  }

  override fun onPause(activity: AppCompatActivity) {
    synchronized(lock) { if (pending != null) leftForBrowser = true }
  }

  // Back from the Custom Tab without a return: the person closed it. The grace period lets SigninRedirectActivity, which
  // starts this activity again, deliver first.
  override fun onResume(activity: AppCompatActivity) {
    val armed = synchronized(lock) { pending != null && leftForBrowser }
    if (!armed) return
    main.postDelayed({
      val still = synchronized(lock) { pending != null && leftForBrowser }
      if (still) cancelPending()
    }, 1500)
  }

  @Command
  fun redeem(invoke: Invoke) {
    val args = invoke.parseArgs(RedeemArgs::class.java)
    Thread {
      var conn: HttpURLConnection? = null
      try {
        val url = URL(args.url)
        if (url.protocol != "https" && url.host != "127.0.0.1") { invoke.reject("bad address"); return@Thread }
        conn = (url.openConnection() as HttpURLConnection).apply {
          requestMethod = "POST"
          doOutput = true
          useCaches = false
          instanceFollowRedirects = false
          connectTimeout = 30000
          readTimeout = 30000
          setRequestProperty("Content-Type", "application/json")
        }
        conn.outputStream.use { it.write(args.body.toByteArray(Charsets.UTF_8)) }
        val status = conn.responseCode
        val stream = if (status in 200..299) conn.inputStream else conn.errorStream
        val out = ByteArrayOutputStream()
        stream?.use { s -> val buf = ByteArray(4096); while (true) { val n = s.read(buf); if (n < 0) break; out.write(buf, 0, n) } }
        invoke.resolve(JSObject().put("status", status).put("body", out.toString("UTF-8")))
      } catch (e: Exception) {
        invoke.reject("network")
      } finally {
        conn?.disconnect()
      }
    }.start()
  }

  @Command
  fun setCookie(invoke: Invoke) {
    val args = invoke.parseArgs(CookieArgs::class.java)
    write(invoke, args.url, args.header)
  }

  @Command
  fun clearCookie(invoke: Invoke) {
    val args = invoke.parseArgs(ClearArgs::class.java)
    write(invoke, args.url, "${args.name}=; Path=/; Max-Age=0")
  }

  /** One cookie into the webview's store, then flushed to disk so it outlives the process. */
  private fun write(invoke: Invoke, url: String, header: String) {
    activity.runOnUiThread {
      val cookies = CookieManager.getInstance()
      cookies.setCookie(url, header) { ok ->
        cookies.flush()
        if (ok) invoke.resolve(JSObject()) else invoke.reject("cookie")
      }
    }
  }

  @Command
  fun openExternal(invoke: Invoke) {
    val args = invoke.parseArgs(UrlArgs::class.java)
    val uri = Uri.parse(args.url)
    if (uri.scheme != "https" && uri.scheme != "http") { invoke.reject("bad address"); return }
    activity.runOnUiThread {
      try {
        activity.startActivity(Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE))
        invoke.resolve(JSObject())
      } catch (e: Exception) {
        invoke.reject("no browser")
      }
    }
  }
}
