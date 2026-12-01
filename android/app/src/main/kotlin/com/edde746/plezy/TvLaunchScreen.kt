package com.edde746.plezy

import android.app.Activity
import android.view.View
import android.view.ViewTreeObserver

/** Draw a real branded frame before synchronous product construction can occupy the main thread. */
internal fun Activity.showTvLaunchScreen(onReady: () -> Unit): View {
    val launchView = View(this).apply { setBackgroundResource(R.drawable.felzy_launch_background) }
    setContentView(launchView)
    launchView.viewTreeObserver.addOnPreDrawListener(object : ViewTreeObserver.OnPreDrawListener {
        override fun onPreDraw(): Boolean {
            launchView.viewTreeObserver.removeOnPreDrawListener(this)
            launchView.post { if (!isFinishing && !isDestroyed) onReady() }
            return true
        }
    })
    return launchView
}
