package com.edde746.plezy

import com.edde746.plezy.music.MusicPlaybackStatus
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AppExitPolicyTest {
    @Test
    fun playingOrLoadingMusicSurvivesExit() {
        assertTrue(keepMusicOnExit(MusicPlaybackStatus.PLAYING))
        assertTrue(keepMusicOnExit(MusicPlaybackStatus.LOADING))
    }

    @Test
    fun pausedStoppedFailedAndAbsentSessionsFullyExit() {
        assertFalse(keepMusicOnExit(MusicPlaybackStatus.PAUSED))
        assertFalse(keepMusicOnExit(MusicPlaybackStatus.IDLE))
        assertFalse(keepMusicOnExit(MusicPlaybackStatus.ERROR))
        assertFalse(keepMusicOnExit(null))
    }
}
