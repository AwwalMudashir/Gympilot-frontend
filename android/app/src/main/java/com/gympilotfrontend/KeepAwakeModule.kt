package com.gympilotfrontend

import android.view.WindowManager
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class KeepAwakeModule(
  private val reactContext: ReactApplicationContext,
) : ReactContextBaseJavaModule(reactContext) {
  private var activeRequests = 0

  override fun getName(): String = "GymBroKeepAwake"

  @ReactMethod
  fun activate() {
    synchronized(this) {
      activeRequests += 1
    }
    updateWindowFlag()
  }

  @ReactMethod
  fun deactivate() {
    synchronized(this) {
      activeRequests = maxOf(0, activeRequests - 1)
    }
    updateWindowFlag()
  }

  private fun updateWindowFlag() {
    val shouldStayAwake = synchronized(this) { activeRequests > 0 }
    reactContext.currentActivity?.runOnUiThread {
      val window = reactContext.currentActivity?.window ?: return@runOnUiThread
      if (shouldStayAwake) {
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
      } else {
        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
      }
    }
  }

  override fun invalidate() {
    synchronized(this) {
      activeRequests = 0
    }
    updateWindowFlag()
    super.invalidate()
  }
}
