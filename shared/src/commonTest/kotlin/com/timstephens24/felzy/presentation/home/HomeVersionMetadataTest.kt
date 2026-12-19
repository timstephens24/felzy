package com.timstephens24.felzy.presentation.home

import com.timstephens24.felzy.model.*
import com.timstephens24.felzy.presentation.browse.toCardUi
import kotlin.test.Test
import kotlin.test.assertTrue
import kotlin.test.assertFalse

class HomeVersionMetadataTest {
    @Test fun focusedMovieFactsFollowPlaybackQualityInsteadOfServerOrder() {
        val web = MediaVersion("web", videoResolution = "4k", bitrate = 23700, parts = listOf(MediaPart("web", streams = listOf(
            MediaStream("v", MediaStreamKind.VIDEO, hdr = true), MediaStream("a", MediaStreamKind.AUDIO, codec = "eac3", channels = 6)))))
        val remux = MediaVersion("remux", videoResolution = "4k", bitrate = 61500, parts = listOf(MediaPart("remux", streams = listOf(
            MediaStream("v", MediaStreamKind.VIDEO, dolbyVision = true, dolbyVisionProfile = 7),
            MediaStream("a", MediaStreamKind.AUDIO, codec = "truehd", title = "TrueHD Atmos", channels = 8)))))
        val movie = MediaItem("1", BackendKind.PLEX, MediaKind.MOVIE, mediaVersions = listOf(web, remux))
        val card = movie.toCardUi(null)
        val highest = card.withPlaybackVersion(movie, true).spotlightMetadata.orEmpty()
        assertTrue("DV P7" in highest)
        assertTrue("TrueHD Atmos" in highest)
        assertFalse("EAC3 5.1" in highest)
        val limited = card.withPlaybackVersion(movie, false).spotlightMetadata.orEmpty()
        assertTrue("HDR" in limited)
        assertTrue("EAC3 5.1" in limited)
        assertFalse("TrueHD Atmos" in limited)
    }
}
