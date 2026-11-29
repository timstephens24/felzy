package com.edde746.plezy.mpv

import android.util.Log

/** The patched decoder's registry barrier, before a display/surface can retire BL metadata. */
internal object NativeFelControl {
    private val loaded = runCatching { System.loadLibrary("felzy_mpv_control") }.isSuccess

    fun setEnabled(enabled: Boolean): Boolean {
        if (!loaded) return false
        return runCatching { setEnabledNative(enabled) == 0 }.getOrElse {
            Log.w("NativeFelControl", "FEL shutdown control failed", it)
            false
        }
    }

    private external fun setEnabledNative(enabled: Boolean): Int
}
