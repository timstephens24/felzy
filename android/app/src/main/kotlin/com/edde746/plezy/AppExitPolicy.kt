package com.edde746.plezy

import com.edde746.plezy.music.MusicPlaybackStatus

/** A track changing or buffering belongs to the ongoing background music session too. */
internal fun keepMusicOnExit(status: MusicPlaybackStatus?): Boolean =
    status == MusicPlaybackStatus.PLAYING || status == MusicPlaybackStatus.LOADING
