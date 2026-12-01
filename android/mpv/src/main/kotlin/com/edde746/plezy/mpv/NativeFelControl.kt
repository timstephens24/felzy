package com.edde746.plezy.mpv

import android.util.Log
import android.os.Build

/** The patched decoder's registry barrier, before a display/surface can retire BL metadata. */
internal object NativeFelControl {
    private val loaded by lazy {
        supportsNativeFelModule(Build.MANUFACTURER, Build.MODEL, Build.DEVICE) &&
            runCatching { System.loadLibrary("felzy_mpv_control") }.isSuccess
    }

    fun setEnabled(enabled: Boolean): Boolean {
        if (!loaded) return false
        return runCatching { setEnabledNative(enabled) == 0 }.getOrElse {
            Log.w("NativeFelControl", "FEL shutdown control failed", it)
            false
        }
    }

    private external fun setEnabledNative(enabled: Boolean): Int
}

/** Module control is exclusive to Amazon's supported third-generation Cube. */
internal fun supportsNativeFelModule(manufacturer: String, model: String, device: String): Boolean =
    manufacturer.equals("Amazon", ignoreCase = true) && (model == "AFTGAZL" || device == "gazelle")
