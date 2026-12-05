package com.edde746.plezy.ui.image

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.platform.LocalDensity
import coil3.SingletonImageLoader
import coil3.compose.LocalPlatformContext
import coil3.request.ImageRequest
import com.edde746.plezy.image.Artwork
import kotlinx.coroutines.Job
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit

internal data class ArtworkPrefetchWindow(val artwork: List<Artwork>, val width: Int, val height: Int)

// Shared by every shelf/grid; per-row limits multiply the decode pressure as Home composes more rows.
private val backgroundArtworkSlots = Semaphore(2)

/** Two background requests at most leave network/decoder capacity for posters actually on screen. */
@Composable
internal fun PrefetchArtwork(readWindow: () -> ArtworkPrefetchWindow?) {
    val context = LocalPlatformContext.current
    val display = LocalArtworkDisplay.current
    val density = LocalDensity.current.density
    val read by rememberUpdatedState(readWindow)
    LaunchedEffect(context, display, density) {
        coroutineScope {
            val workers = this
            val jobs = mutableMapOf<String, Job>()
            snapshotFlow { read() }.collectLatest { window ->
                val requests = window?.takeIf { it.width > 0 && it.height > 0 }?.artwork.orEmpty()
                    .associateBy { "${it.key}:${window!!.width}:${window.height}" }
                // Cancel stale queued/in-flight work immediately, but retain nearby work across scroll steps.
                jobs.entries.removeAll { (key, job) -> (key !in requests).also { if (it) job.cancel() } }
                if (requests.isEmpty()) return@collectLatest
                delay(100)
                for ((key, artwork) in requests) if (key !in jobs) {
                    jobs[key] = workers.launch {
                        backgroundArtworkSlots.withPermit {
                            SingletonImageLoader.get(context).execute(ImageRequest.Builder(context)
                                .data(SizedArtwork(artwork, display, density))
                                .size(window!!.width, window.height).build())
                        }
                    }
                }
            }
        }
    }
}
