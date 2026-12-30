package com.timstephens24.felzy.mpv

import android.system.Os
import android.system.OsConstants
import com.timstephens24.felzy.playback.Track
import com.timstephens24.felzy.playback.TrackKind
import java.io.FileDescriptor

/** Fire TV AV DV-LEVELS-INTERFACE v1. UI, surface and mpv events arrive on different threads. */
internal class FireTvDvLevels private constructor() {
    companion object {
        private const val PATH = "/dev/ftav_dvlevels"

        fun create(): FireTvDvLevels? {
            if (NativeFelControl.backend != NativeFelBackend.FIRE_TV_AV) return null
            return runCatching {
                if (OsConstants.S_ISCHR(Os.lstat(PATH).st_mode)) FireTvDvLevels() else null
            }.getOrNull()
        }
    }

    private var descriptor: FileDescriptor? = null
    private var last = -1
    private var disabled = false
    private var attached = false
    private var controls: Boolean? = null

    private class SubtitlePlane {
        var enabled = true
        var cue = false
        var track: Track? = null

        // Bitmap cues have no text event. Protect those tracks and unknown formats throughout.
        val visible: Boolean
            get() {
                val selected = track ?: return false
                return enabled && when (selected.codec?.lowercase()) {
                    "ass", "ssa", "subrip", "srt", "webvtt", "mov_text", "text" -> cue
                    else -> true
                }
            }

        fun reset() {
            cue = false
            track = null
        }
    }

    private val primary = SubtitlePlane()
    private val secondary = SubtitlePlane()

    private fun plane(second: Boolean) = if (second) secondary else primary

    @Synchronized fun surface(value: Boolean) {
        attached = value
        report()
    }

    @Synchronized fun overlay(value: Boolean?) {
        if (controls == value) return
        controls = value
        report()
    }

    @Synchronized fun visibility(second: Boolean, enabled: Boolean) {
        plane(second).enabled = enabled
        report()
    }

    @Synchronized fun cue(second: Boolean, shown: Boolean) {
        plane(second).cue = shown
        report()
    }

    @Synchronized fun tracks(tracks: List<Track>) {
        primary.track = tracks.firstOrNull { it.kind == TrackKind.SUBTITLE && it.selected }
        secondary.track = tracks.firstOrNull { it.kind == TrackKind.SUBTITLE && it.secondary }
        report()
    }

    @Synchronized fun resetCues() {
        primary.reset()
        secondary.reset()
        report()
    }

    @Synchronized fun release() {
        disabled = true
        close()
    }

    private fun report() {
        if (disabled) return
        if (!attached || controls == null) return close()
        val mask = (if (controls == true) 1 else 0) or (if (primary.visible || secondary.visible) 2 else 0)
        if (mask == last) return
        try {
            val fd = descriptor ?: Os.open(
                PATH, OsConstants.O_WRONLY or OsConstants.O_CLOEXEC or OsConstants.O_NOFOLLOW, 0,
            ).also { descriptor = it }
            if (Os.write(fd, byteArrayOf(1, mask.toByte()), 0, 2) != 2) return release()
            last = mask
        } catch (_: Exception) {
            // Stop reporting so the module can resume its conservative default.
            release()
        }
    }

    private fun close() {
        descriptor?.let { runCatching { Os.close(it) } }
        descriptor = null
        last = -1
    }
}
