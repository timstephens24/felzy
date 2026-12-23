package com.timstephens24.felzy.lab

import com.timstephens24.felzy.app.HandedOverApiCache
import com.timstephens24.felzy.backend.PlaybackInitializationOptions
import com.timstephens24.felzy.backend.PlaybackInitializationResult
import com.timstephens24.felzy.backend.SubtitleSidecar
import com.timstephens24.felzy.jellyfin.*
import com.timstephens24.felzy.model.*
import com.timstephens24.felzy.net.FelzyHttpClient
import com.timstephens24.felzy.plex.*
import com.timstephens24.felzy.plex.tv.PlexAuthService
import com.timstephens24.felzy.plex.tv.PlexDiscoverClient
import com.timstephens24.felzy.plex.tv.PlexDiscoverSession
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import com.timstephens24.felzy.servers.PlexProfileScopeId
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.serialization.json.*
import io.ktor.client.request.*
import io.ktor.client.statement.bodyAsText
import kotlin.time.Clock
import kotlin.time.Duration.Companion.milliseconds
import kotlin.time.Instant
import com.timstephens24.felzy.backend.PlaybackReportMetadata

// The server may cap a page below the requested size. Always advance by the actual count.
internal class LibraryWindow(private val start: Int, private val progressive: Boolean) {
    private val firstIds = mutableSetOf<String>()
    var offset = start
        private set
    var more = true
        private set
    val limit get() = if (progressive && offset == start) 120 else 500

    fun accept(page: LibraryPage<MediaItem>): Boolean {
        val first = page.items.firstOrNull()
        if (first == null || !firstIds.add(first.id)) {
            more = false
            return false
        }
        offset += page.items.size
        more = offset < page.totalCount
        return true
    }
}

// A stalled promoted feed must not hold the entire screen or erase a successful resume row.
internal data class HomeResult(val cards: List<LiveCard>, val reusable: Boolean)

private suspend fun <T> homeRows(fetch: suspend () -> List<T>): List<T> = try {
    fetch()
} catch (e: CancellationException) {
    throw e
} catch (_: Exception) {
    emptyList()
}

internal const val CLIENT_NAME = "Felzy Beta"

private suspend fun PlexClient.homeVideos(path: String): List<MediaItem> {
    val result = getWithFailover(path, mapOf("includeGuids" to 1, "X-Plex-Container-Size" to 24, "X-Plex-Container-Start" to 0),
        timeout = 2400.milliseconds, allowEndpointFailover = false)
    val rows = result.data.mediaContainer()?.get("Metadata") as? JsonArray ?: return emptyList()
    return rows.mapNotNull { raw ->
        val item = try { mediaItemFromJson(raw as? JsonObject ?: return@mapNotNull null) }
            catch (_: IllegalArgumentException) { return@mapNotNull null }
        item.takeIf { it.isMovie || it.isEpisode || it.isShow || it.isSeason }
    }
}

internal suspend fun Feed.loadHome(globalHubs: Boolean = true, combined:Boolean=false): HomeResult = coroutineScope {
    val server = plex
    val promoted = async {
        if (server == null) home()
        else if (globalHubs) homeRows { home().filter { it.items.isNotEmpty() } }
        else {
            val limit = Semaphore(3)
            libraries.filter { !it.hidden && it.kind in listOf(MediaKind.MOVIE, MediaKind.SHOW) }.map { section ->
                async {
                    limit.withPermit {
                        homeRows { server.fetchLibraryHubs(section.id, section.title, 16, true, section.kind, null) }
                            .filter { it.items.isNotEmpty() && it.title.lowercase() !in setOf("continue watching", "on deck") }
                            .map { it.copy(title = section.title + " · " + it.title) }
                    }
                }
            }.awaitAll().flatten()
        }
    }
    val progress = async { homeRows(resume) }
    // Start the independent Plex endpoints only if the normal request is slow or empty.
    suspend fun <T> fetch(primary: kotlinx.coroutines.Deferred<List<T>>, path: String): Pair<List<T>, List<MediaItem>> {
        if (server == null) return primary.await() to emptyList()
        val fast = withTimeoutOrNull(900L) { primary.await() }
        if (!fast.isNullOrEmpty()) return fast to emptyList()
        val backup = async { homeRows { server.homeVideos(path) } }
        val normal = fast ?: withTimeoutOrNull(1600L) { primary.await() }.orEmpty()
        if (normal.isNotEmpty()) {
            backup.cancel()
            return normal to emptyList()
        }
        val alternate = withTimeoutOrNull(2500L) { backup.await() }.orEmpty()
        backup.cancel()
        // Give the primary one last chance if the fallback also failed.
        val late = if (primary.isCompleted || alternate.isEmpty())
            withTimeoutOrNull(1200L) { primary.await() }.orEmpty() else emptyList()
        primary.cancel()
        return late to alternate
    }
    val shelves = async { fetch(promoted, "/library/recentlyAdded") }
    val (resumeItems, alternate) = fetch(progress, "/hubs/continueWatching/items")
    val watching = resumeItems.ifEmpty { alternate }.distinctBy { it.id }
    val (primaryHubs, recent) = shelves.await()
    // Keep the mobile section fallback when both Plex hub routes are unavailable.
    val hubs = if (server != null && primaryHubs.isEmpty() && recent.isEmpty()) plexHomeFallback() else primaryHubs
    // Promoted hubs are customized and can omit recent items altogether.
    val additions=if(combined&&server!=null&&recent.isEmpty())
        homeRows { server.homeVideos("/library/recentlyAdded") } else recent
    val cards = watching.map { it.card("Continue Watching") } + hubs.flatMap { hub ->
        if(combined&&additions.isNotEmpty()&&hub.title.startsWith("Recently Added",true))return@flatMap emptyList()
        if (watching.isNotEmpty() && (hub.title.equals("Continue Watching", true) ||
            hub.title.equals("On Deck", true))) emptyList()
        else hub.items.map { it.card(hub.title) }
    } + if (combined||hubs.isEmpty()) additions.map { it.card("Recently Added") } else emptyList()
    HomeResult(cards, cards.isNotEmpty() && primaryHubs.isNotEmpty() && alternate.isEmpty())
}

// Match the portable Windows and tvOS video search, including individual episodes.
private suspend fun PlexClient.searchVideos(query: String): List<MediaItem> {
    val response = getWithFailover("/library/search", mapOf(
        "query" to query, "limit" to 60, "searchTypes" to "movies,tv,otherVideos", "X-Plex-Container-Size" to 60,
    ))
    val hits = response.data.mediaContainer()?.get("SearchResult") as? JsonArray ?: return emptyList()
    return hits.mapNotNull { hit ->
        val metadata = (hit as? JsonObject)?.get("Metadata") as? JsonObject ?: return@mapNotNull null
        val item = try { mediaItemFromJson(metadata) } catch (_: IllegalArgumentException) { return@mapNotNull null }
        item.takeIf { it.isMovie || it.isShow || it.isEpisode || it.isSeason || it.kind == MediaKind.CLIP }
    }
}

// Earlier beta.7 Android builds keyed Home shelves by provider, user and server.
// Resolve only exact prefixes from this profile's included accounts.
internal fun homeShelfTitle(title:String,aliases:Map<String,String>):String {
    val old=aliases.keys.firstOrNull { title.startsWith(it+" · ") } ?: return title
    return aliases.getValue(old)+title.removePrefix(old)
}

/** One active user. Only a successfully opened connection replaces the saved one. */
internal class Account(val token: String, val server: String, val label: String, val browser: JellyfinConnection? = null) {
    fun homeIdentity(vault:String):String {
        val identity=browser?.userId ?: token
        val fields=listOf(vault,browser?.dialect?.productName ?: "Plex",server,identity)
        return java.util.UUID.nameUUIDFromBytes(fields.joinToString("\u0000").toByteArray()).toString()
    }

    fun encode() = buildJsonObject {
        put("token", token)
        put("server", server)
        put("label", label)
        browser?.let {
            put("dialect", it.dialect.name)
            put("id", it.id)
            put("config", it.toConfigJson())
        }
    }.toString()

    companion object {
        fun decode(data: String): Account {
            val obj = Json.parseToJsonElement(data).jsonObject
            fun field(name: String) = obj.getValue(name).jsonPrimitive.content
            val connection = obj["config"]?.let {
                JellyfinConnection.fromConfigJson(field("id"), it.jsonObject, 0L,
                    dialect = MediaBrowserDialect.valueOf(field("dialect")))
            }
            return Account(field("token"), field("server"), field("label"), connection)
        }
    }
}

// Null means replay the local checkpoint. A newer completed play has no
// offset, so it must explicitly reset the downloaded copy to the beginning.
internal fun MediaItem.newerDownloadResume(recordedMs: Long): Int? {
    val serverSeconds = lastViewedAt ?: return null
    if (serverSeconds <= recordedMs / 1000L) return null
    return ((viewOffsetMs ?: 0L) / 1000L).coerceIn(0L, Int.MAX_VALUE.toLong()).toInt()
}

internal class Feed(
    val account: Account,
    var libraries: List<MediaLibrary>,
    val reloadLibraries: suspend () -> List<MediaLibrary>,
    val home: suspend () -> List<MediaHub>,
    val resume: suspend () -> List<MediaItem>,
    val page: suspend (MediaLibrary, LibraryQuery) -> LibraryPage<MediaItem>,
    val image: suspend (String, Int, Int) -> ByteArray,
    private val resolveSource: suspend (MediaItem,String?) -> PlaySource,
    val children: suspend (String) -> List<MediaItem>,
    val collectionPage: suspend (String, Boolean, Int) -> LibraryPage<MediaItem>,
    val related: suspend (String) -> List<MediaHub>,
    val lookup: suspend (String) -> MediaItem?,
    val search: suspend (String) -> List<MediaItem>,
    val plex: PlexClient?,
    val close: () -> Unit,
    private val browserPlayback: JellyfinPlayback? = null,
    val liveTv: com.timstephens24.felzy.livetv.LiveTvSupport? = plex?.liveTv,
    private val browserUrl: ((String) -> String)? = null,
    private val userPreferences: JellyfinAccountPreferences? = null,
    val stampLibrary: suspend (MediaItem) -> MediaItem = { it },
    val seriesEpisodes: suspend (String) -> List<MediaItem>? = { plex?.fetchClientSideEpisodeQueue(it) },
    private val catalogSearch: JellyfinSearch? = null,
) {
    suspend fun catalog(target: com.timstephens24.felzy.links.PlayTarget.Catalog): List<MediaItem> =
        if (plex != null) plex.findByExternalIds(target.ids, target.kind, plexGuid = target.plexGuid).orEmpty()
        else catalogSearch?.findByExternalIds(target.ids, target.kind, plexGuid = target.plexGuid).orEmpty()

    val admin=ServerAdmin()
    val recordingMenu=RecordingMenu()
    // Album rows carry track identity. Playback still fetches the current stream and quality.
    private val recentTracks=object:LinkedHashMap<String,MediaItem>(128,0.75f,true){
        override fun removeEldestEntry(eldest:MutableMap.MutableEntry<String,MediaItem>?)=size>128
    }
    suspend fun musicPage(key:String):List<String> {
        val (_,section,kind,id,offset)=key.split(':')
        require(libraries.any { it.id==section && it.kind==MediaKind.ARTIST } && section.toLongOrNull()!=null)
        require(id.toLongOrNull()!=null && offset.toIntOrNull()!=null)
        val base="/library/sections/$section"
        val path=when(kind){
            "artists" -> "$base/all?type=8"
            "albums" -> "$base/all?type=9"
            "byArtist" -> "$base/all?type=9&sort=artist.titleSort,album.titleSort"
            "tracks" -> "$base/all?type=10"
            "recent" -> "$base/all?type=9&sort=addedAt:desc"
            "folders" -> if(id=="0") "$base/folder?includeCollections=0" else "$base/folder?parent=$id"
            "collections" -> "$base/collections?"
            "collection" -> "/library/collections/$id/children?"
            "playlists" -> "/playlists?playlistType=audio"
            "playlist" -> "/playlists/$id/items?"
            "children" -> "/library/metadata/$id/children?"
            else -> error("Invalid music category")
        }
        val query=path.substringAfter('?').split('&').filter { it.isNotEmpty() }.associate { it.substringBefore('=') to it.substringAfter('=') }
        val box=requireNotNull(plex).getWithFailover(path.substringBefore('?'),query+mapOf("X-Plex-Container-Start" to offset,"X-Plex-Container-Size" to 51)).data.mediaContainer() ?: return emptyList()
        return listOf("Directory","Metadata").flatMap { (box[it] as? JsonArray).orEmpty() }.mapNotNull { raw->
            val row=raw as? JsonObject ?: return@mapNotNull null
            fun field(name:String)=row[name]?.jsonPrimitive?.contentOrNull
            val item=field("ratingKey") ?: field("key")?.substringAfter("parent=")?.substringBefore('&') ?: return@mapNotNull null
            if(item.toLongOrNull()==null)return@mapNotNull null
            val title=field("title") ?: return@mapNotNull null
            if(field("type")=="track"){
                val track=runCatching { requireNotNull(plex).mediaItemFromJson(row) }.getOrNull()
                if(track?.kind==MediaKind.TRACK && track.id==item)synchronized(recentTracks){recentTracks[item]=track}
            }
            buildJsonObject {
                put("id",item)
                put("title",title)
                put("type",if(field("playlistType")!=null)"playlist" else field("type") ?: "directory")
                put("summary",field("summary").orEmpty().take(500))
                put("year",field("year").orEmpty())
                put("duration",field("duration").orEmpty())
                put("artist",field("grandparentTitle") ?: field("parentTitle").orEmpty())
            }.toString()
        }
    }

    suspend fun recentSongs(section:String?=null):List<Pair<String,String>> {
        val client=requireNotNull(plex)
        require(section==null || (section.toIntOrNull()!=null && libraries.any { it.id==section && it.kind==MediaKind.ARTIST }))
        val path=if(section==null) "/library/all" else "/library/sections/$section/all"
        val box=client.getWithFailover(path,mapOf("type" to 10,"sort" to "addedAt:desc","X-Plex-Container-Size" to 100))
        return (box.data.mediaContainer()?.get("Metadata") as? JsonArray).orEmpty().mapNotNull { raw ->
            val song=client.mediaItemFromJson(raw as? JsonObject ?: return@mapNotNull null)
            if(song.kind!=MediaKind.TRACK)null else song.id to song.displayTitle
        }
    }
    suspend fun song(id:String,kbps:Int):PlaySource {
        require(id.matches(Regex("[a-zA-Z0-9_-]+")))
        val item=synchronized(recentTracks){recentTracks[id]} ?: requireNotNull(lookup(id))
        require(item.kind==MediaKind.TRACK)
        val quality=com.timstephens24.felzy.backend.AudioQualityPreset.entries.firstOrNull { it.bitrateKbps==kbps }
            ?: com.timstephens24.felzy.backend.AudioQualityPreset.ORIGINAL
        val options=PlaybackInitializationOptions(item,0,audioQualityPreset=quality)
        val init=plex?.getPlaybackInitialization(options) ?: requireNotNull(browserPlayback).getPlaybackInitialization(options)
        return PlaySource(item.displayTitle,requireNotNull(init.videoUrl),emptyList(),0).also { it.music=true }
    }
    suspend fun rewatching(value:Boolean?):Boolean? {
        val prefs=userPreferences ?: return null
        val key=AccountPreferenceKey.REWATCHING_IN_NEXT_UP
        if(!prefs.capabilities.supports(key))return null
        return (if(value==null)prefs.fetchAccountPreferences()
            else prefs.updateAccountPreferences(AccountPreferencesPatch.of(key,value))).rewatchingInNextUp ?: false
    }

    suspend fun playbackExtras(id:String) =
        plex?.fetchPlaybackExtras(id,null,null,false,false) ?: browserPlayback?.fetchPlaybackExtras(id)

    suspend fun resolve(item:MediaItem,version:String?=null)=resolveSource(item,version)

    // Only used after the player has ruled out the original video stream.
    suspend fun compatibleStream(id:String,source:String,audio:Int?,subtitle:Int?):Pair<String,String> {
        val browser=requireNotNull(account.browser)
        val baseProfile=JellyfinDeviceProfile.build(browser.dialect,VideoCodecSupport(hevc=false,av1=false),
            maxStreamingBitrate=null,isLiveTv=false,audioProfile=false,burnSubtitles=subtitle!=null)
        // Emby fMP4 segments reset the mpv clock after a seek. Advertise TS
        // for this compatibility stream so server progress follows the movie.
        val profile=if(browser.dialect==MediaBrowserDialect.EMBY) {
            val ts=baseProfile.getValue("TranscodingProfiles").jsonArray.filter {
                it.jsonObject["Container"]?.jsonPrimitive?.content=="ts"
            }
            JsonObject(baseProfile + ("TranscodingProfiles" to JsonArray(ts)))
        } else baseProfile
        val info=requireNotNull(browserPlayback).getPlaybackInfo(id,maxStreamingBitrate=null,
            mediaSourceId=source,audioStreamIndex=audio,subtitleStreamIndex=subtitle,
            enableDirectPlay=false,enableDirectStream=false,enableTranscoding=true,
            allowVideoStreamCopy=false,deviceProfile=profile)
        return compatibleStreamUrl(info,source,browser.baseUrl,requireNotNull(browserUrl))
    }

    // Promoted hubs can time out independently of the section catalog.
    suspend fun plexHomeFallback(): List<MediaHub> {
        if (plex == null) return emptyList()
        for (library in libraries.filter { !it.hidden && it.kind in listOf(MediaKind.MOVIE, MediaKind.SHOW) }
            .sortedBy { it.kind != MediaKind.MOVIE }) {
            val items = try {
                val kind = if (library.kind == MediaKind.SHOW) MediaKind.EPISODE else MediaKind.MOVIE
                page(library, LibraryQuery(kind = kind, limit = 60, sort = LibrarySort("addedAt"))).items
            } catch (e: kotlinx.coroutines.CancellationException) { throw e }
            catch (_: Exception) { continue }
            if (items.isNotEmpty()) return listOf(
                MediaHub("recent." + library.id, "Recently Added " + library.title, "mixed", items)
            )
        }
        return emptyList()
    }

    suspend fun externalStop(item: MediaItem, positionMs: Long, durationMs: Long?) {
        val playback = requireNotNull(browserPlayback)
        val session = java.util.UUID.randomUUID().toString()
        playback.reportPlaybackStarted(item.id, positionMs.milliseconds, durationMs?.milliseconds, session, "DirectPlay")
        playback.reportPlaybackStopped(item.id, positionMs.milliseconds, durationMs?.milliseconds, session)
    }

    suspend fun replayDownload(item: MediaItem, offsetMs: Long, recordedAt: Long) {
        val position = offsetMs.milliseconds
        val duration = item.durationMs?.milliseconds
        val report = PlaybackReportMetadata.offlineReplay(Instant.fromEpochMilliseconds(recordedAt))
        if (plex != null) {
            plex.reportPlaybackStopped(item.id, position, duration, report = report)
        } else {
            val playback = requireNotNull(browserPlayback)
            val session = java.util.UUID.randomUUID().toString()
            playback.reportPlaybackStarted(item.id, position, duration, session, "DirectPlay")
            playback.reportPlaybackStopped(item.id, position, duration, session, report = report)
        }
    }
}

// Rank playable originals by picture size, then total bitrate. Keep server order on ties.
internal fun bestTvVersion(versions:List<MediaVersion>):Int =
    versions.indices.filter { versions[it].isPlayable && versions[it].parts.size<=1 }
        .maxWithOrNull(compareBy<Int> {
            val version=versions[it]
            val height=version.resolutionHeight ?: 0
            (version.width ?: (height*16+4)/9).toLong()*height
        }.thenBy { versions[it].bitrate ?: 0 }) ?: 0

internal class ProviderBackend(
    private val deviceId: String,
    private val scope: CoroutineScope,
    platformVersion: String,
    private val appVersion: String,
    internal val http: io.ktor.client.HttpClient = FelzyHttpClient.create(appVersion) { followRedirects = false },
) {
    var preferQuality:()->Boolean={ false }

    private suspend fun original(item:MediaItem,load:suspend (PlaybackInitializationOptions)->PlaybackInitializationResult,version:String?=null):PlaybackInitializationResult {
        if(version!=null) {
            val index=item.mediaVersions.orEmpty().indexOfFirst { it.id==version }
            require(index>=0)
            val result=load(PlaybackInitializationOptions(item,index,selectedMediaSourceId=version))
            require(result.availableVersions.getOrNull(result.selectedMediaIndex)?.id==version)
            return result
        }
        val tvPlayback=preferQuality()
        val initial=if(tvPlayback) bestTvVersion(item.mediaVersions.orEmpty()) else 0
        val result=load(PlaybackInitializationOptions(item,initial))
        if(!tvPlayback || result.availableVersions.size<2)return result
        // A Home card can omit versions. Re-resolve the selected part and all of its tracks together.
        val best=bestTvVersion(result.availableVersions)
        return if(best==result.selectedMediaIndex) result else load(PlaybackInitializationOptions(item,best))
    }

    suspend fun catalog(feed: Feed, target: com.timstephens24.felzy.links.PlayTarget.Catalog): List<MediaItem> {
        if (feed.plex == null || target.plexHash != null) return feed.catalog(target)
        val cloud = PlexDiscoverClient(PlexDiscoverSession(feed.account.token, deviceId), http,
            { java.util.Locale.getDefault().toLanguageTag() }, product = CLIENT_NAME)
        val hash = try {
            com.timstephens24.felzy.catalog.plex.PlexCatalogSource(cloud).resolveItemIds(target.kind, target.ids)?.plex
        } catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (_: Exception) { null }
        return feed.catalog(target.copy(plexHash = hash))
    }

    suspend fun explore(feed: Feed): List<LiveCard> = coroutineScope {
        val server = requireNotNull(feed.plex)
        val cloud = PlexDiscoverClient(PlexDiscoverSession(feed.account.token, deviceId), http,
            { java.util.Locale.getDefault().toLanguageTag() }, product = CLIENT_NAME)
        val watch = async { optionalShelf { cloud.getWatchlist(limit = 50).items } }
        val hubs = optionalShelf { cloud.getHomeHubs(limit = 20, concurrency = 4, includeImageVariants = true) }
        val shelves = listOf("Watchlist" to watch.await()) + hubs.filterNot { it.title.equals("Watchlist",true) }
            .take(16).map { it.title to it.page.items }
        val entries = shelves.flatMap { (name,items) ->
            items.mapNotNull { exploreItem(it)?.card(name) }.distinctBy { it.mediaId }
        }
        val slots = Semaphore(3)
        val local = entries.map { it.item }.distinctBy { it.guid }.groupBy { it.kind }.flatMap { (kind,items) ->
            items.mapNotNull { it.guid }.chunked(40).map { ids -> async {
                slots.withPermit { optionalShelf {
                    val result = server.getWithFailover("/library/all", mapOf("type" to (if (kind == MediaKind.MOVIE) 1 else 2),
                        "includeGuids" to 1, "guid" to ids.joinToString(",")))
                    val matches = result.data.mediaContainer()?.get("Metadata") as? JsonArray
                    matches.orEmpty().mapNotNull { raw ->
                        val item = server.mediaItemFromJson(raw as? JsonObject ?: return@mapNotNull null)
                        item.takeIf { it.kind == kind && it.guid in ids && it.id.toLongOrNull() != null }
                    }
                } }
            } }
        }.awaitAll().flatten().associateBy { it.guid }
        entries.map { local[it.item.guid]?.card(it.section) ?: it }
    }

    private val identity = JellyfinDeviceIdentity(CLIENT_NAME, "Android", appVersion, deviceId)
    val plex = PlexAuthService(http, deviceId, appVersion, platformVersion, "Android", product = CLIENT_NAME, deviceName = CLIENT_NAME)

    suspend fun quick(url:String, display:(String)->Unit):Account {
        require(mediaEndpoint(url))
        val service=JellyfinAuthService(http,identity,MediaBrowserDialect.JELLYFIN)
        val info=service.probe(url)
        if(info.dialect==MediaBrowserDialect.EMBY) throw WrongServer()
        val challenge=service.initiateQuickConnect(url)
        display(challenge.code)
        val connection=service.authenticateByQuickConnect(url,challenge.secret,serverInfo=info)
            ?: throw IllegalStateException("Code expired")
        return Account("",connection.serverMachineId,connection.displayName,connection)
    }

    private fun connectEndpoint(address:String):Boolean {
        if (!mediaEndpoint(address)) return false
        if (address.startsWith("https://")) return true
        // A hostname returned by discovery can resolve outside the LAN.
        val host = java.net.URI(address).host
        return host.startsWith("[") && host != "[::1]" ||
            host.all { it.isDigit() || it == '.' } && host != "127.0.0.1"
    }

    class ConnectServer(val label:String,val address:String,val machine:String,val user:String,val key:String)
    private suspend fun connectJson(url:String,headers:Map<String,String>,body:String?=null,server:ConnectServer?=null):JsonElement {
        if (server == null) require(url.startsWith("https://connect.emby.media/service/"))
        else require(body == null && connectEndpoint(server.address) && url.startsWith(server.address+"/"))
        val response=http.request(url) {
            headers.forEach { (k,v)->header(k,v) }
            if(body!=null) {
                method=io.ktor.http.HttpMethod.Post
                header("Content-Type","application/x-www-form-urlencoded; charset=UTF-8")
                setBody(body)
            }
        }
        if(response.status.value !in 200..299) throw ConnectFailure(when {
            body!=null && response.status.value in listOf(400,401,403) -> "Emby Connect rejected the sign-in. Check your email or username and password."
            body!=null -> "Emby Connect is unavailable. Try signing in again later."
            url.startsWith("https://connect.emby.media/service/servers?") -> "Emby Connect could not load your servers."
            else -> "The selected server rejected Emby Connect. Check the linked account or use server sign-in."
        })
        return Json.parseToJsonElement(response.bodyAsText())
    }
    suspend fun embyServers(name:String,password:String):List<ConnectServer> {
        val base="https://connect.emby.media/service"
        val headers=mapOf("X-Application" to "Felzy Beta/$appVersion")
        fun encode(v:String)=java.net.URLEncoder.encode(v,"UTF-8")
        val auth=connectJson("$base/user/authenticate",headers,"nameOrEmail="+encode(name)+"&rawpw="+encode(password)).jsonObject
        val user=auth["User"]?.let { it as? JsonObject }?.get("Id")?.jsonPrimitive?.contentOrNull
            ?: auth["ConnectUserId"]?.jsonPrimitive?.contentOrNull
        val token=auth["AccessToken"]?.jsonPrimitive?.contentOrNull ?: auth["ConnectAccessToken"]?.jsonPrimitive?.contentOrNull
        if(user==null || !user.matches(Regex("[a-zA-Z0-9_-]+")) || token.isNullOrBlank())
            throw ConnectFailure("Emby Connect did not return a valid account. Try signing in again.")
        val servers=connectJson("$base/servers?userId=$user",headers+("X-Connect-UserToken" to token)).jsonArray
        return servers.flatMap { entry ->
            val row=entry.jsonObject
            fun field(key:String)=row[key]?.jsonPrimitive?.contentOrNull.orEmpty()
            listOf(field("Url"),field("LocalAddress")).distinct().filter(::connectEndpoint).map {
                ConnectServer(field("Name")+" · "+it,it.trimEnd('/'),field("SystemId"),user,field("AccessKey"))
            }
        }
    }
    suspend fun exchange(server:ConnectServer):Account {
        require(connectEndpoint(server.address))
        val info=JellyfinAuthService(http,identity,MediaBrowserDialect.EMBY).probe(server.address)
        check(info.machineId==server.machine && server.machine.isNotBlank() && server.key.isNotBlank())
        val headers=mapOf("X-Emby-Token" to server.key,"X-Emby-Authorization" to
            "MediaBrowser Client=\"Felzy%20Beta\", Device=\"Android\", DeviceId=\"$deviceId\", Version=\"$appVersion\"")
        val result=connectJson(server.address+"/Connect/Exchange?format=json&ConnectUserId="+server.user,headers,server=server).jsonObject
        val id=result.getValue("LocalUserId").jsonPrimitive.content
        val token=result.getValue("AccessToken").jsonPrimitive.content
        check(id.matches(Regex("[a-zA-Z0-9_-]+")) && token.isNotBlank())
        val profile=connectJson(server.address+"/Users/$id",headers+("X-Emby-Token" to token),server=server).jsonObject
        val connection=JellyfinConnection(id=server.machine+"/"+id,baseUrl=server.address,baseUrls=listOf(server.address),
            serverName=server.label.substringBefore(" · "),serverMachineId=server.machine,userId=id,
            userName=profile.getValue("Name").jsonPrimitive.content,accessToken=token,deviceId=deviceId,
            dialect=MediaBrowserDialect.EMBY,createdAt=System.currentTimeMillis())
        return Account("",connection.serverMachineId,connection.displayName,connection)
    }

    suspend fun login(dialect: MediaBrowserDialect, url: String, name: String, password: String): Account {
        require(mediaEndpoint(url))
        val service = JellyfinAuthService(http, identity, dialect)
        val info = service.probe(url)
        if (info.dialect != null && info.dialect != dialect) throw WrongServer()
        val connection = service.authenticateByName(url, name, password, serverInfo = info)
        return Account("", connection.serverMachineId, connection.displayName, connection)
    }

    suspend fun open(account: Account, selected: PlexServer? = null): Feed {
        val browser = account.browser
        if (browser != null) {
            val core = JellyfinCore(browser, http, identity)
            try {
                val browse = JellyfinBrowse(core) { SpecialsOrdering.RESPECT_SERVER }
                var libraries = browse.fetchLibraries()
                val search = JellyfinSearch(core, { libraries }, browse::fetchItem, browse::fetchChildren, browse::stampLibrary)
                val collections = JellyfinCollections(core)
                val userPreferences=JellyfinAccountPreferences(core)
                core.loadRewatchingInNextUp=userPreferences::loadRewatchingInNextUp
                val hubs = JellyfinHubs(core) { libraries }
                val images = JellyfinPlayback(core, browse::fetchItem, browse::fetchItemFreshCacheFirst, { null })
                val tv = JellyfinLiveTvSupport(core, images, { _, _ -> error("Favorites unavailable") },
                    { emptyList() }, { _, _ -> error("Favorites unavailable") }, scope)
                return Feed(account, libraries, { browse.fetchLibraries().also { libraries = it } }, { hubs.recentVideoHubs(60) }, { hubs.fetchContinueWatching(count = 100) },
                    { library, query -> browse.fetchLibraryPagedContent(library.id, query, library.kind) },
                    { path, width, height ->
                        val url = images.thumbnailUrl(path, width, height)
                        require(url.startsWith(browser.baseUrl.trimEnd('/') + "/"))
                        core.transport.getBytes(url, headers = IMAGE_HEADERS, maxBytes = MAX_IMAGE_BYTES)
                    },
                    { item,version -> directSource(browser.baseUrl, item,
                        original(item,images::getPlaybackInitialization,version)) },
                    browse::fetchChildren,
                { id, members, offset ->
                    if (members) collections.fetchCollectionPage(id,offset,120,null,null)
                    else collections.fetchCollectionsPage(id,offset,120)
                }, { browse.fetchRelatedHubs(it, 10) }, browse::fetchItem, { search.searchItems(it, 60) }, null, { core.transport.close() }, images, tv.takeIf { it.isAvailable() }, core::withApiKey,userPreferences,browse::stampLibrary,browse::fetchClientSideEpisodeQueue,search)
            } catch (e: Exception) {
                core.transport.close()
                throw e
            }
        }
        val server = selected ?: plex.fetchServers(account.token).first { it.clientIdentifier == account.server }
        val candidates = server.prioritizedCandidates().map { it.url }.filter { it.startsWith("https://", true) }
        val url = candidates.firstOrNull {
            currentCoroutineContext().ensureActive()
            PlexClient.testConnectionWithLatency(http, it, server.accessToken, clientIdentifier = deviceId, product = CLIENT_NAME, deviceName = CLIENT_NAME).success
        } ?: error("No reachable secure endpoint")
        val client = PlexClient(
            PlexConfig(url, server.accessToken, deviceId, appVersion, "Android", product = CLIENT_NAME, deviceName = CLIENT_NAME),
            server.serverId, PlexProfileScopeId.of(server.serverId, deviceId), server.name, http,
            PlexApiCache(HandedOverApiCache(Clock.System)), prioritizedEndpoints = listOf(url), appScope = scope,
        )
        try {
            client.initMediaProviders()
            client.fetchServerPrefs()
            return Feed(account, client.fetchLibraries(), { client.fetchLibraries() }, { client.fetchGlobalHubs(60) },
                { client.fetchContinueWatching(count = 100) },
                { library, query -> client.fetchLibraryPagedContent(library.id, query, library.kind) },
                { path, width, height ->
                    val image = client.thumbnailUrl(path, width, height, cover = height != 154)
                    require(image.startsWith(url.trimEnd('/') + "/"))
                    client.http.getBytes(image, headers = IMAGE_HEADERS, maxBytes = MAX_IMAGE_BYTES)
                },
                { item,version -> directSource(url, item,
                    original(item,client::getPlaybackInitialization,version)) },
                client::fetchChildren,
                { id, members, offset ->
                    if (members) client.fetchCollectionPage(id,offset,120,null,null)
                    else client.fetchCollectionsPage(id,offset,120)
                }, { client.fetchRelatedHubs(it, 10) }, client::fetchItem, { client.searchVideos(it) }, client, { client.close() })
        } catch (e: Exception) {
            client.close()
            throw e
        }
    }

    suspend fun castSource(access: com.timstephens24.felzy.cast.ServerAccess, id: String): PlaySource {
        require(id.matches(Regex("[a-zA-Z0-9_-]{1,128}")))
        val base = access.baseUrls.first().trimEnd('/')
        val uri = java.net.URI(base)
        require(uri.scheme == "https" && uri.host != null && uri.userInfo == null && uri.query == null && uri.fragment == null)
        if (access.kind == BackendKind.PLEX) {
            val server = ServerId(access.serverId)
            val client = PlexClient(
                PlexConfig(base, access.token, deviceId, appVersion, "Android", product = CLIENT_NAME, deviceName = CLIENT_NAME), server,
                PlexProfileScopeId.of(server, "cast"), access.name, http,
                PlexApiCache(HandedOverApiCache(Clock.System)), prioritizedEndpoints = listOf(base), appScope = scope,
            )
            try {
                val video = requireNotNull(client.fetchItem(id))
                require(video.isMovie || video.isEpisode)
                return directSource(base, video, original(video,client::getPlaybackInitialization))
            } finally { client.close() }
        }
        val connection = JellyfinConnection(
            id = access.serverId + "/" + access.userId, baseUrl = base, baseUrls = listOf(base),
            serverName = access.name, serverMachineId = access.serverId, userId = requireNotNull(access.userId),
            userName = access.userName.orEmpty(), accessToken = access.token, deviceId = access.deviceId.orEmpty(),
            dialect = MediaBrowserDialect.entries.first { it.backend == access.kind }, createdAt = 0L,
        )
        val core = JellyfinCore(connection, http, identity)
        val browse = JellyfinBrowse(core) { SpecialsOrdering.RESPECT_SERVER }
        val video = requireNotNull(browse.fetchItem(id))
        require(video.isMovie || video.isEpisode)
        val playback = JellyfinPlayback(core, browse::fetchItem, browse::fetchItemFreshCacheFirst, { null })
        return directSource(base, video, original(video,playback::getPlaybackInitialization))
    }

    fun close() = http.close()
}

private val IMAGE_HEADERS = mapOf("Accept" to "image/*")
private const val MAX_IMAGE_BYTES = 4L * 1024 * 1024

class LiveCard internal constructor(
    val title: String,
    val section: String,
    val subtitle: String,
    val facts: String,
    val summary: String,
    val percent: Int,
    internal val item: MediaItem,
    internal val poster: String?,
    internal val backdrop: String?,
    private val displayVersion:MediaVersion?=item.mediaVersions?.firstOrNull(),
) {
    fun forDisplay(highest:Boolean):LiveCard {
        val versions=item.mediaVersions ?: return this
        if(!highest || versions.size<2)return this
        val index=bestTvVersion(versions)
        return if(index==0)this else LiveCard(title,section,subtitle,facts,summary,percent,item,poster,backdrop,versions[index])
    }
    val homeSection get() = item.libraryId
    val multipleVersions get()=item.mediaVersions.orEmpty().size>1
    val kind get() = if (item.kind == MediaKind.COLLECTION) "collection" else if (item.isShow) "show" else if (item.isSeason) "season" else if (item.isEpisode) "episode" else "movie"
    val year get() = item.year
    val mediaId get() = item.id
    val versions get() = item.mediaVersions.orEmpty().filter { it.isPlayable && it.parts.size<=1 && it.id.isNotEmpty() }.map { v ->
        val video=v.parts.firstOrNull()?.streams?.firstOrNull { it.kind==MediaStreamKind.VIDEO }
        val height=v.resolutionHeight ?: 0
        mapOf("id" to v.id,"pixels" to (v.width ?: (height*16+4)/9).toLong()*height,
            "size" to if(height>0) "${height}p" else v.videoResolution.orEmpty(),
            "codec" to v.videoCodec.orEmpty().uppercase(),"bitrate" to (v.bitrate ?: 0),
            "range" to (video?.dolbyVisionProfile?.let { "DV P$it" } ?: ""))
    }
    val watched get() = item.isWatched
    val unwatchedCount get() = item.unwatchedCount
    val runtime get() = (item.durationMs ?: 0L) / 1000
    val sortName get() = item.titleSort
    val facets get() = mapOf(
        "studio" to item.studio, "added" to item.addedAt, "played" to item.lastViewedAt,
        "plays" to item.viewCount, "score" to item.rating, "userRating" to item.userRating,
        "release" to item.originallyAvailableAt, "directors" to item.directors.orEmpty(),
        "bitrate" to displayVersion?.bitrate,
        "duplicate" to (item.mediaVersions.orEmpty().size > 1),
        "unmatched" to item.guid?.startsWith("local://"),
        "hdr" to streams.any { it.hdr || it.dolbyVision },
        "dovi" to streams.any { it.dolbyVision },
        "atmos" to streams.any { it.kind == MediaStreamKind.AUDIO &&
            listOfNotNull(it.displayTitle,it.title).any { label -> label.contains("Atmos",ignoreCase=true) } },
        "languages" to streams.filter { it.kind == MediaStreamKind.AUDIO }.mapNotNull { it.language }.distinct(),
        "captions" to streams.filter { it.kind == MediaStreamKind.SUBTITLE }.mapNotNull { it.language }.distinct(),
        "actors" to item.roles.orEmpty().map { it.tag }, "countries" to item.countries.orEmpty(), "collections" to item.collections.orEmpty(),
    )
    val edition get() = item.editionTitle
    val certificate get() = item.contentRating
    val genres get() = item.genres.orEmpty()
    val resolution get() = displayVersion?.videoResolution?.uppercase()
    val codec get() = displayVersion?.videoCodec
    private val streams get() = displayVersion?.parts?.firstOrNull()?.streams.orEmpty()
    val serverAudio get() = streams.filter { it.kind==MediaStreamKind.AUDIO && !it.isExternal }.indexOfFirst { it.selected }+1
    val serverSidecar get() = streams.firstOrNull { it.kind==MediaStreamKind.SUBTITLE && it.isExternal && it.selected }
        ?.let { it.displayTitle ?: it.title ?: it.language ?: "External subtitles" }
    val serverSubtitle get() = streams.filter { it.kind==MediaStreamKind.SUBTITLE && !it.isExternal }.indexOfFirst { it.selected }+1
    val audioTracks get() = trackNames(MediaStreamKind.AUDIO)
    val subtitleTracks get() = trackNames(MediaStreamKind.SUBTITLE)
    private fun trackNames(kind: MediaStreamKind) = streams.filter { it.kind == kind && !it.isExternal }
        .mapIndexed { i, track -> track.displayTitle ?: track.title ?: track.language ?: "Track ${i+1}" }
    val bytes get() = displayVersion?.sizeBytes
    val channels get() = streams.firstOrNull { it.kind == MediaStreamKind.AUDIO }?.channels
    val audio get() = streams.firstOrNull { it.kind == MediaStreamKind.AUDIO }?.codec
    val profile get() = streams.firstNotNullOfOrNull { it.dolbyVisionProfile }
    val ratingIds get() = (item.raw?.get("ProviderIds") as? JsonObject)?.toString()
    val ratings get() = item.ratings.orEmpty().associate {
        // Plex can return both audience badges under the same normalized source.
        val key = if (it.source == "rottenTomatoesAudience" && it.value < 6.0) "spilled" else it.source
        key to it.value
    }
    val resumable get() = (item.viewOffsetMs ?: 0) > 0
}

internal fun MediaItem.card(section: String): LiveCard {
    val length = durationMs?.takeIf { it > 0 }
    val progress = if (length != null && viewOffsetMs != null)
        (viewOffsetMs.toDouble() * 100 / length).toInt().coerceIn(0, 100) else 0
    val episode = if (kind == MediaKind.EPISODE && parentIndex != null && index != null)
        "S" + parentIndex + " E" + index else null
    val info = listOfNotNull(year?.toString(), contentRating,
        length?.let { ((it + 59999) / 60000).toString() + " min" },
        genres?.firstOrNull(), if (isWatched) "Watched" else null, rating?.takeIf { it > 0 }?.let { "$it/10" })
    val name = if (isSeason) title.orEmpty().ifBlank { displayTitle } else displayTitle
    return LiveCard(name.ifBlank { "Untitled" }, section,
        listOfNotNull(episode, displaySubtitle).joinToString("  ·  "),
        info.joinToString("  ·  "), summary.orEmpty(), progress, this,
        (if (isEpisode) grandparentThumbPath else null) ?: posterThumb() ?: posterThumbFallback(),
        heroBackdropPaths.firstOrNull() ?: thumbPath)
}

/** Native player input. Never put these capability URLs in scene data, traces or intents. */
class PlaySource internal constructor(
    val title: String,
    val url: String?,
    val subtitles: List<SubtitleSidecar>,
    var resumeMs: Long,
) {
    var music = false
    var library = ""
    var series = ""
    val episodeLabel: String? get() = original?.takeIf { it.isEpisode }?.let { item ->
        val number = listOfNotNull(item.parentIndex?.let { "S$it" }, item.index?.let { "E$it" }).joinToString(" ")
        listOf(number, item.title.orEmpty()).filter { it.isNotBlank() && it != series }.joinToString(" · ")
    }
    var provider = ""
    var castService:String? = null
    var chapterArt = emptyList<String?>()
    var previewKey = ""
    var chapters = emptyList<Pair<String,Double>>()
    var markers = "[]"
    internal var original: MediaItem? = null
    internal var chosenVersion:String? = null
    var quality = "Original"
    var canTranscode = false
    var retryStartup: (() -> Unit)? = null
    @Volatile internal var episodes: List<MediaItem> = emptyList()
    @Volatile var queue = "[]"
    @Volatile var queueIndex = -1
    var skips: List<LongArray> = emptyList()
    var sourceTransfer: String? = null
    var hdrSource = false
    var doviProfile: Int? = null
    var outputWidth = 0
    var outputHeight = 0
    var outputFps: Double? = null
    var audioTrack = 0
    var subtitleTrack = 0
}

internal fun compatibleStreamUrl(info:JsonObject, source:String, baseUrl:String, authorize:(String)->String):Pair<String,String> {
    val media=(info["MediaSources"] as? JsonArray)?.filterIsInstance<JsonObject>()
        ?.firstOrNull { (it["Id"] as? JsonPrimitive)?.contentOrNull==source } ?: throw UnsupportedStream()
    val path=(media["TranscodingUrl"] as? JsonPrimitive)?.contentOrNull
        ?.takeIf { it.startsWith("/") && !it.startsWith("//") && '\\' !in it && it.none(Char::isISOControl) }
        ?: throw UnsupportedStream()
    val url=authorize(path)
    if(!url.startsWith(baseUrl.trimEnd('/')+"/") || !mediaEndpoint(baseUrl)) throw UnsupportedStream()
    val session=JellyfinImageAbsolutizer.queryParams(path)["PlaySessionId"]?.takeIf { it.isNotBlank() }
        ?: (info["PlaySessionId"] as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotBlank() }
        ?: throw UnsupportedStream()
    return url to session
}

// Only an explicitly selected LAN endpoint may carry a cleartext account.
internal fun mediaEndpoint(value: String): Boolean = runCatching {
    val u = java.net.URI(value)
    val h = u.host?.lowercase() ?: return false
    if (u.userInfo != null || u.query != null || u.fragment != null || u.port == 0 || u.port > 65535) return false
    if (u.scheme == "https") return true
    if (u.scheme != "http") return false
    if (h.endsWith(".local") || h == "localhost" || h == "127.0.0.1" || h == "[::1]" ||
        Regex("""\[f[cd][a-f0-9]{2}:.*]""").matches(h)) return true
    val ip = h.split('.').map { it.toIntOrNull() ?: return false }
    ip.size == 4 && ip.all { it in 0..255 } && ip.joinToString(".") == h &&
        (ip[0] == 10 || ip[0] == 192 && ip[1] == 168 || ip[0] == 172 && ip[1] in 16..31)
}.getOrDefault(false)

internal class ConnectFailure(val reason:String):Exception()
internal class WrongServer : Exception()
internal class UnsupportedStream : Exception()

internal fun directSource(origin: String, item: MediaItem, result: PlaybackInitializationResult): PlaySource {
    val base = origin.trimEnd('/') + "/"
    fun accepted(url: String) = mediaEndpoint(origin) && url.startsWith(base) &&
        url.none { it.isISOControl() } && !url.contains('\\')
    val video = result.videoUrl
    if (video == null || !accepted(video) || result.isTranscoding ||
        result.mediaInfo?.partTimeline != null) throw UnsupportedStream()
    return PlaySource(item.displayTitle, video, result.externalSubtitles.filter { accepted(it.url) },
        item.viewOffsetMs?.coerceAtLeast(0) ?: 0L).also { source ->
        val version = result.availableVersions.getOrNull(result.selectedMediaIndex)
            ?: item.mediaVersions?.getOrNull(result.selectedMediaIndex)
        // mpv uses one-based positions per track type, not provider IDs or container indexes.
        val streams=version?.parts?.firstOrNull()?.streams.orEmpty()
        val info=result.mediaInfo
        val audio=info?.audioTracks.orEmpty().filterNot { it.external }
        val captions=info?.subtitleTracks.orEmpty()
        val embedded=captions.filterNot { it.isExternal }
        val preferredAudio=info?.defaultAudioStreamIndex
        val preferredSub=info?.defaultSubtitleStreamIndex
        source.audioTrack=if(audio.isNotEmpty()) audio.indexOfFirst {
            if(preferredAudio!=null) it.index==preferredAudio else it.selected
        }+1 else streams.filter { it.kind==MediaStreamKind.AUDIO && !it.isExternal }.indexOfFirst { it.selected }+1
        source.subtitleTrack=if(preferredSub==-1) 0 else if(captions.isNotEmpty()) embedded.indexOfFirst {
            if(preferredSub!=null) it.index==preferredSub else it.selected
        }+1 else streams.filter { it.kind==MediaStreamKind.SUBTITLE && !it.isExternal }.indexOfFirst { it.selected }+1
        if(source.subtitleTrack==0 && preferredSub!=-1) {
            val sideId=captions.firstOrNull { it.isExternal &&
                (if(preferredSub!=null) it.index==preferredSub else it.selected) }?.id
                ?: streams.firstOrNull { it.kind==MediaStreamKind.SUBTITLE && it.isExternal && it.selected }?.id?.toIntOrNull()
            if(sideId!=null)source.subtitleTrack= -1-result.subtitleSidecars.filter { accepted(it.track.url) }.indexOfFirst { it.sourceStreamId==sideId }
        }
        val criteria = result.mediaInfo?.displayCriteria
        source.sourceTransfer = criteria?.transfer
        source.hdrSource=streams.any { it.hdr || it.dolbyVision } ||
            criteria?.transfer?.lowercase() in setOf("pq","smpte2084","smpte-st-2084","hlg","arib-std-b67")
        source.outputWidth = criteria?.width ?: version?.width ?: 0
        source.outputHeight = criteria?.height ?: version?.height ?: 0
        source.outputFps = criteria?.fps
        source.library = item.libraryGlobalKey ?: item.libraryTitle.orEmpty()
        source.series = item.grandparentTitle.orEmpty()
        source.chapterArt = result.mediaInfo?.chapters.orEmpty().map { it.thumb }
        source.chapters = result.mediaInfo?.chapters.orEmpty().mapIndexed { index,chapter ->
            (chapter.title ?: "Chapter "+(index+1)) to (chapter.startTimeOffset ?: 0)/1000.0
        }
        source.doviProfile = result.mediaInfo?.displayCriteria?.doviProfile
            ?: version?.parts?.firstOrNull()?.streams?.firstNotNullOfOrNull { it.dolbyVisionProfile }
    }
}


internal fun com.timstephens24.felzy.livetv.LiveTvProgram.canSchedule(
    permitted: Boolean, series: Boolean, now: Long,
): Boolean {
    val start = beginsAt ?: return false
    val end = endsAt ?: return false
    if (!permitted || guid.isNullOrBlank() || end <= now || end <= start) return false
    return if (series) isSeries && seriesTimerId == null else subscriptionId == null
}

private suspend fun <T> optionalShelf(load: suspend () -> List<T>): List<T> = try {
    load()
} catch (e: CancellationException) { throw e } catch (_: Exception) { emptyList() }

internal fun exploreItem(json: JsonObject): MediaItem? {
    fun text(key:String) = (json[key] as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotBlank() }
    fun image(vararg types:String) = (json["Image"] as? JsonArray)?.filterIsInstance<JsonObject>()
        ?.firstOrNull { (it["type"] as? JsonPrimitive)?.content in types }?.get("url")?.jsonPrimitive?.contentOrNull
    val type = text("type")
    val kind = when (type) { "movie" -> MediaKind.MOVIE; "show" -> MediaKind.SHOW; else -> return null }
    val key = text("guid")?.removePrefix("plex://$type/") ?: text("ratingKey") ?: return null
    if (!key.matches(Regex("[a-zA-Z0-9_-]+"))) return null
    val poster = text("thumb") ?: image("coverPoster","coverArt")
    return MediaItem(id="discover-$type-$key",backend=BackendKind.PLEX,kind=kind,guid="plex://$type/$key",
        title=text("title") ?: return null,year=text("year")?.toIntOrNull(),summary=text("summary"),
        contentRating=text("contentRating"),durationMs=text("duration")?.toLongOrNull(),
        thumbPath=poster,artPath=text("art") ?: image("background") ?: poster,clearLogoPath=image("clearLogoWide","clearLogo"))
}
