package com.timstephens24.felzy.mpv

import android.media.MediaCodecList
import android.os.Build

/** The MIME accepted by FFmpeg's vc1_mediacodec. Rebooting after a module change renews the list. */
internal object Vc1Decoder {
    @JvmStatic
    val available: Boolean by lazy {
        runCatching {
            MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos.any { info ->
                runCatching {
                    val name = info.name.lowercase()
                    !info.isEncoder && !name.endsWith(".secure") &&
                        info.supportedTypes.any { it.equals("video/wvc1", ignoreCase = true) } &&
                        if (Build.VERSION.SDK_INT >= 29) info.isHardwareAccelerated
                        else (name.startsWith("omx.") || name.startsWith("c2.")) &&
                            !name.startsWith("omx.google.") && !name.startsWith("c2.android.") &&
                            !name.startsWith("c2.google.") && !name.contains(".sw.")
                }.getOrDefault(false)
            }
        }.getOrDefault(false)
    }
}
