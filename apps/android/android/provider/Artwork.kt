package com.timstephens24.felzy.lab

import android.graphics.Bitmap
import com.timstephens24.felzy.model.EpisodePosterMode
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Rect
import android.util.LruCache
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import java.util.concurrent.atomic.AtomicInteger

/** Session-scoped decoded art. Only opaque positive handles reach JS. */
internal class Artwork(private val scope: CoroutineScope, private val repaint: () -> Unit) {
    private data class Key(val owner:Account,val path: String, val wide: Boolean, val logo: Boolean, val preview: Boolean)
    private val handles = mutableMapOf<Key, Int>()
    private val images = object : LruCache<Int, Bitmap>(24 * 1024 * 1024) {
        override fun sizeOf(key: Int, value: Bitmap) = value.allocationByteCount
    }
    private val requests = mutableMapOf<Key, Job>()
    private val failed = mutableSetOf<Key>()
    private val slots = Semaphore(2)
    private var warm: Job? = null
    private val ahead = linkedMapOf<Int,String>()
    private var active: Feed? = null
    private var current: LivePage? = null
    private var inPlayback = false

    @Synchronized fun playback(active: Boolean) {
        inPlayback = active
        if (active) page(current) // Cancel pending shelf requests, not the active account.
    }

    @Synchronized fun trim() {
        if (!inPlayback) return
        images.evictAll()
        handles.clear()
    }

    @Synchronized fun reset(feed: Feed?) {
        page(null)
        active = feed
        handles.clear()
        images.evictAll()
    }

    @Synchronized fun page(next: LivePage?) {
        warm?.cancel()
        ahead.clear()
        current = next
        requests.values.forEach { it.cancel() }
        requests.clear()
        failed.clear()
    }

    fun bitmap(id: Int): Bitmap? = images.get(id)

    @Synchronized fun request(page: LivePage, index: Int, wide: Boolean, logo: Boolean = false, preview: Boolean = false, posterMode: String = "Series", speculative: Boolean = false): Int {
        if (page !== current || inPlayback && !logo) return 0
        val station = if(logo && index<0) page.stations.getOrNull(-index-1) else null
        val remote=page.homeArt[index]
        val card = if(station!=null) null else remote?.second ?: page.card(index) ?: return 0
        if (logo && card?.mediaId?.startsWith("discover-")==true && card.item.clearLogoPath==null) return 0
        val path = (if (card==null) station else if (logo) card.item.clearLogoPath ?: card.item.id
            else if (preview && card.kind in listOf("movie", "show", "season")) card.backdrop ?: card.poster
            else if (preview && (index >= page.labels.size || card.kind == "episode")) card.item.thumbPath ?: card.backdrop
            else if (wide) card.backdrop
            else if (card.kind == "season" && posterMode == "Series") card.item.parentThumbPath ?: card.item.grandparentThumbPath ?: card.poster
            else if (card.kind == "episode") card.item.posterThumb(when (posterMode) {
                "Season" -> EpisodePosterMode.SEASON_POSTER
                "Thumbnail" -> EpisodePosterMode.EPISODE_THUMBNAIL
                else -> EpisodePosterMode.SERIES_POSTER
            }) ?: card.poster ?: card.backdrop
            else card.poster ?: card.backdrop) ?: return 0
        val handle = fetch(page,path,wide,logo,preview,station!=null,card?.item,owner=remote?.first)
        if (remote==null && !speculative && !wide && !logo && page.tab == 0 && card != null) {
            // Only prime the next few cards in shelves that have actually been displayed.
            ahead.remove(index)
            for (i in index+1..index+3) {
                if (page.cards.getOrNull(i)?.section != card.section) break
                ahead[i] = posterMode
            }
            while (ahead.size > 12) ahead.remove(ahead.keys.first())
            if (warm?.isActive != true) warm = scope.launch {
                while (isActive) {
                    delay(100)
                    synchronized(this@Artwork) {
                        if (current !== page || ahead.isEmpty()) return@launch
                        if (requests.isEmpty()) {
                            val next = ahead.keys.first()
                            val mode = ahead.remove(next) ?: return@launch
                            request(page,next,false,posterMode=mode,speculative=true)
                        }
                    }
                }
            }
        }
        return handle
    }

    @Synchronized fun music(path:String,wide:Boolean):Int =
        if (inPlayback) 0 else current?.let { fetch(it,path,wide,false,false,false,null,square=!wide) } ?: 0

    @Synchronized fun still(path:String?):Int {
        if(path.isNullOrBlank() || path.contains("://") || path.contains(".."))return 0
        return fetch(current ?: return 0,path,false,false,true,false,null)
    }

    private fun fetch(page:LivePage,path:String,wide:Boolean,logo:Boolean,preview:Boolean,stationIcon:Boolean,item:com.timstephens24.felzy.model.MediaItem?,square:Boolean=false,owner:Feed?=null):Int {
        val feed = owner ?: active ?: return 0
        val key = Key(feed.account,path, wide, logo, preview)
        handles[key]?.let { if (bitmap(it) != null) return it }
        if (key in requests || key in failed) return 0
        // Keep a complete visible shelf plus the focused backdrop inside the decoded cache.
        val width = when { square -> 300; stationIcon -> 180; logo -> 720; preview -> 400; wide -> 960; else -> 200 }
        val height = when { logo -> 154; preview -> 225; wide -> 540; else -> 300 }
        requests[key] = scope.launch {
            val result = try {
                if (wide) delay(85)
                slots.withPermit {
                    withContext(Dispatchers.IO) {
                        val address = if (!logo || item==null) path else item.clearLogoPath
                            ?: feed.plex?.fetchItem(item.grandparentId ?: item.id)?.clearLogoPath
                            ?: return@withContext null
                        val bytes = if (item?.id?.startsWith("discover-")==true) {
                            val url=java.net.URI("https://discover.provider.plex.tv/").resolve(address)
                            val host=url.host ?: return@withContext null
                            if (url.scheme!="https" || url.userInfo!=null || url.port != -1 ||
                                !(host.endsWith(".plex.tv") || host=="image.tmdb.org")) return@withContext null
                            val connection=url.toURL().openConnection() as javax.net.ssl.HttpsURLConnection
                            try {
                                connection.instanceFollowRedirects=false
                                connection.connectTimeout=6000
                                connection.readTimeout=8000
                                if(host=="discover.provider.plex.tv")connection.setRequestProperty("X-Plex-Token",feed.account.token)
                                if(connection.responseCode!=200)return@withContext null
                                connection.inputStream.use { stream ->
                                    val data=java.io.ByteArrayOutputStream()
                                    val buffer=ByteArray(16384)
                                    while(true) {
                                        val n=stream.read(buffer)
                                        if(n<0)break
                                        if(data.size()+n>4194304)return@withContext null
                                        data.write(buffer,0,n)
                                    }
                                    data.toByteArray()
                                }
                            } finally { connection.disconnect() }
                        } else feed.image(address,width,height)
                        decode(bytes, width, height, logo)
                    }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val status = (e as? com.timstephens24.felzy.backend.MediaServerHttpException)?.statusCode
                android.util.Log.w("FelzyArt", "Image failure " + e.javaClass.simpleName + " status " + status)
                null
            }
            synchronized(this@Artwork) {
                if (page !== current || !isActive) return@launch
                requests.remove(key)
                if (result == null) {
                    failed.add(key)
                    return@launch
                }
                val id = nextId.incrementAndGet()
                images.put(id, result)
                val retained = images.snapshot().keys
                handles.entries.removeAll { it.value !in retained }
                handles[key] = id
            }
            repaint()
        }
        return 0
    }

    private fun decode(bytes: ByteArray, width: Int, height: Int, logo: Boolean): Bitmap? {
        val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
        if (options.outWidth !in 1..16384 || options.outHeight !in 1..16384) return null
        // Some Android builds leave the default at zero, which the decoder treats as one.
        options.inSampleSize = 1
        options.inJustDecodeBounds = false
        while (options.outWidth / options.inSampleSize > width * 2 ||
            options.outHeight / options.inSampleSize > height * 2) options.inSampleSize *= 2
        val source = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options) ?: return null
        if (logo) {
            val ratio = minOf(width.toFloat()/source.width, height.toFloat()/source.height)
            val bottom = (source.height * ratio).toInt()
            val result = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
            val top = (height-bottom)/2
            Canvas(result).drawBitmap(source,null,Rect(0,top,(source.width*ratio).toInt(),top+bottom),Paint(Paint.FILTER_BITMAP_FLAG))
            source.recycle()
            return result
        }
        val scale = maxOf(width.toFloat()/source.width, height.toFloat()/source.height)
        val dx = ((source.width - width/scale)/2).toInt()
        val dy = ((source.height - height/scale)/2).toInt()
        // Up to 16 rows of nine 200x300 posters share the TV cache.
        val format = if (width == 200) Bitmap.Config.RGB_565 else Bitmap.Config.ARGB_8888
        val result = Bitmap.createBitmap(width, height, format)
        Canvas(result).drawBitmap(source, Rect(dx,dy,source.width-dx,source.height-dy),
            Rect(0,0,width,height), Paint(Paint.FILTER_BITMAP_FLAG))
        source.recycle()
        return result
    }

    companion object { private val nextId = AtomicInteger() }
}
