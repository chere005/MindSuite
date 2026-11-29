package com.seancheren.mindsignin

import android.app.Activity
import android.content.Intent
import android.os.Bundle

/**
 * Receives "<applicationId>:/signin?..." from the Custom Tab, hands it to the waiting sign-in, brings the app's own activity
 * back (which closes the tab above it) and finishes. Nothing is shown and nothing is kept.
 */
class SigninRedirectActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    intent?.data?.let { SigninPlugin.deliver(it) }
    packageManager.getLaunchIntentForPackage(packageName)?.let { launch ->
      launch.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
      startActivity(launch)
    }
    finish()
  }
}
