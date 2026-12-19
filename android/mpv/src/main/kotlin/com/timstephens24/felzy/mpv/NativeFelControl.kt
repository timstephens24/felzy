package com.timstephens24.felzy.mpv

import android.util.Log
import android.os.Build

/** The patched decoder's registry barrier, before a display/surface can retire BL metadata. */
internal object NativeFelControl {
    val backend: NativeFelBackend by lazy { nativeFelBackend(Build.MANUFACTURER, Build.MODEL, Build.DEVICE) }

    private val loaded by lazy {
        backend != NativeFelBackend.NONE && !android.os.Process.is64Bit() &&
            runCatching { System.loadLibrary("felzy_mpv_control") }.isSuccess
    }

    /** INFO only: no compositor ownership, module installation, root shell or display-mode change. */
    fun available(): Boolean {
        if (!loaded) return false
        return try {
            availableNative()
        } catch (_: UnsatisfiedLinkError) {
            // Earlier Fire-only AARs lack the INFO JNI entrypoint. Their decoder still validates INFO at open.
            // Never enable the Onn path with such an AAR.
            backend == NativeFelBackend.FIRE_TV_AV
        } catch (error: Exception) {
            Log.w("NativeFelControl", "FEL interface unavailable; using base layer", error)
            false
        }
    }

    fun setEnabled(enabled: Boolean): Boolean {
        if (!loaded || (enabled && !available())) return false
        return runCatching { setEnabledNative(enabled) == 0 }.getOrElse {
            Log.w("NativeFelControl", "FEL shutdown control failed", it)
            false
        }
    }

    private external fun availableNative(): Boolean

    /** Optional companion extension; old AARs keep the full-restart recovery. */
    fun seekHandoff(enabled: Boolean): Boolean = loaded && backend != NativeFelBackend.NONE &&
        runCatching { seekHandoffNative(enabled) }.getOrDefault(false)

    private external fun seekHandoffNative(enabled: Boolean): Boolean

    fun seekFrameReady(): Int = try {
        seekFrameReadyNative()
    } catch (_: UnsatisfiedLinkError) {
        -1
    }

    private external fun seekFrameReadyNative(): Int

    @Volatile private var hasPlaybackInfo = true
    fun playbackInfo(): String? {
        if (!loaded || !hasPlaybackInfo) return null
        return try { playbackInfoNative() } catch (_: UnsatisfiedLinkError) {
            hasPlaybackInfo = false
            null // Legacy AAR: the decoder log remains the source of actual FEL state.
        }
    }
    private external fun playbackInfoNative(): String?

    private external fun setEnabledNative(enabled: Boolean): Int
}

/** Module control is exclusive to Amazon's supported third-generation Cube. */
internal fun supportsNativeFelModule(manufacturer: String, model: String, device: String): Boolean =
    manufacturer.equals("Amazon", ignoreCase = true) && (model == "AFTGAZL" || device == "gazelle")

internal enum class NativeFelBackend { NONE, FIRE_TV_AV, ONN_DVFEL }

internal fun nativeFelBackend(manufacturer: String, model: String, device: String): NativeFelBackend = when {
    supportsNativeFelModule(manufacturer, model, device) -> NativeFelBackend.FIRE_TV_AV
    manufacturer.equals("onn", ignoreCase = true) && device in setOf("jarvis2", "jarvis2_row") -> NativeFelBackend.ONN_DVFEL
    else -> NativeFelBackend.NONE
}
