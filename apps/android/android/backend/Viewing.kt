package com.timstephens24.felzy.lab

import com.timstephens24.felzy.model.*
import com.timstephens24.felzy.playback.report.*
import com.timstephens24.felzy.plex.PlexClient
import com.timstephens24.felzy.servers.WatchStateNotifier
import kotlinx.coroutines.CoroutineScope
import kotlin.time.Duration.Companion.seconds

internal class Viewing(val item: MediaItem, client: PlexClient?, scope: CoroutineScope) {
    private var progress = PlayerProgress(0.seconds,0.seconds,false)
    private val tracker = client?.let {
        PlaybackProgressTracker(it, item, { progress }, scope, WatchStateNotifier(),
            playMethod = PlayMethod.DIRECT_PLAY, rememberTrackSelections = { false })
    }
    private var started = false
    private var stopped = false
    val terminated get() = tracker?.stoppedByServer == true

    fun sample(position: Int, duration: Int, paused: Boolean) {
        if (tracker == null || stopped || duration <= 0) return
        val changed = progress.isActive == paused
        progress = PlayerProgress(position.coerceIn(0,duration).seconds, duration.seconds, !paused)
        if (!started) {
            started = true
            tracker.startTracking()
        } else if (changed) tracker.onTracksChanged()
    }

    suspend fun stop(): Boolean {
        if (stopped || !started || tracker == null) return false
        stopped = true
        tracker.stopTracking()
        try {
            tracker.sendStoppedProgressOnce()
            return tracker.stoppedReportDelivered
        } finally {
            tracker.dispose()
        }
    }
}

internal fun followingEpisode(episodes: List<MediaItem>, current: MediaItem): MediaItem? {
    val index = episodes.indexOfFirst { it.id == current.id }
    if (index < 0) return null
    return episodes.drop(index + 1).firstOrNull {
        it.isEpisode && it.id != current.id && it.grandparentId == current.grandparentId
    }
}

internal suspend fun Feed.nextEpisode(current: MediaItem): MediaItem? {
    val show = current.grandparentId ?: return null
    if (!current.isEpisode || plex == null) return null
    return followingEpisode(plex.fetchClientSideEpisodeQueue(show).orEmpty(), current)
}

/** Recently viewed titles across the active Plex profile's video libraries. */
internal suspend fun Feed.recentlyViewed(): List<MediaItem> {
    val client = plex ?: return emptyList()
    return libraries.filter { !it.hidden && it.kind in listOf(MediaKind.SHOW, MediaKind.MOVIE) }
        .flatMap { library ->
            val kind = if (library.kind == MediaKind.SHOW) MediaKind.EPISODE else MediaKind.MOVIE
            client.fetchLibraryPagedContent(library.id,
                LibraryQuery(kind = kind, limit = 30, sort = LibrarySort("lastViewedAt"))).items
        }.filter { (it.lastViewedAt ?: 0) > 0 }
        .distinctBy { it.id }.sortedByDescending { it.lastViewedAt }.take(30)
}
