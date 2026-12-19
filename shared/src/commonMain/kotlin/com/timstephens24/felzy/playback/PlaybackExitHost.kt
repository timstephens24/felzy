package com.timstephens24.felzy.playback

/** Optional surface barrier: keep the video attached and covered until its native pipeline is safe to retire. */
interface PlaybackExitHost {
    fun prepareForClose(onReady: () -> Unit)
}
