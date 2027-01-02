package com.timstephens24.felzy.lab

import android.app.Activity
import com.timstephens24.felzy.cast.*
import com.timstephens24.felzy.presentation.cast.CastDeviceKind
import com.timstephens24.felzy.secrets.AndroidSecretStore
import io.ktor.network.selector.SelectorManager
import kotlinx.coroutines.flow.collect
import android.app.Dialog
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.ViewGroup
import android.widget.TextView
import android.os.Handler
import android.os.Looper
import android.text.InputType
import android.view.WindowManager
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import com.timstephens24.felzy.backend.MediaServerAuthException
import com.timstephens24.felzy.model.*
import kotlinx.coroutines.*
import org.json.JSONObject
import org.json.JSONArray
import java.net.URI
import com.timstephens24.felzy.links.DeepLink
import com.timstephens24.felzy.links.PlayMode
import com.timstephens24.felzy.links.PlayTarget
import com.timstephens24.felzy.links.matchLinkProfile
import com.timstephens24.felzy.livetv.LiveTvStartPosition
import com.timstephens24.felzy.livetv.playback.liveStartOffset
import com.timstephens24.felzy.livetv.LiveTvProgram
import com.timstephens24.felzy.livetv.LiveTvPlaybackSession
import com.timstephens24.felzy.livetv.LiveTimelineState
import com.timstephens24.felzy.livetv.MediaSubscription
import com.timstephens24.felzy.livetv.MediaSubscriptionCreateRequest
import com.timstephens24.felzy.backend.TranscodeQualityPreset
import kotlin.time.Clock
import kotlin.time.Duration.Companion.minutes
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import com.timstephens24.felzy.plex.mediaContainer
import com.timstephens24.felzy.plex.searchSubtitles
import com.timstephens24.felzy.plex.downloadSubtitle
import com.timstephens24.felzy.plex.PlexSubtitleSearchResult
import java.util.concurrent.Executor

/** No secrets, URLs or raw server responses cross into a renderer. */
class LivePage(val tab: Int, val heading: String, labels: List<String>, cards: List<LiveCard>, val nested: Boolean) {
    internal var combined:HomeSources?=null
    internal val homeArt get()=combined?.art.orEmpty()
    val homeServers get()=combined?.servers
    val homeOwner get()=combined?.owner
    var homeLookup:String?=null
    var homeGuide:String?=null
    var linkedDetails = false
    @Volatile var labels = labels
        private set
    @Volatile var cards = cards
        private set
    @Volatile var filling = false
    // Appended cards must never reuse a trailer handle issued on the initial screen.
    var extrasStart = labels.size
    fun completeLibrary(all: List<LiveCard>) {
        cards = all
        labels = all.map { it.title }
        filling = false
    }
    var seasons = emptyList<Pair<String,String>>()
    var seasonWatched = emptyList<Boolean>()
    var seasonIndex = 0
    var query: String? = null
    var section: MediaLibrary? = null
    var directory: JSONObject? = null
    var stations = listOf<String?>()
    var guide: List<org.json.JSONObject>? = null
    internal var broadcasts = emptyList<LiveTvProgram>()
    @Volatile var metadata: Pair<Int, LiveCard>? = null
    @Volatile var extras: Pair<Int, List<LiveCard>>? = null
    fun card(index: Int) = if (index < extrasStart) cards.getOrNull(index)
        else extras?.second?.getOrNull(index - extrasStart)
}

class Providers(private val host: Activity, private val repaint: () -> Unit, private val play: (PlaySource, Boolean) -> Unit, private val publish: (LivePage?) -> Unit, private val playerIdle: () -> Boolean, private val playerCommand: (String) -> Unit) {
    private val handler = Handler(Looper.getMainLooper())
    private val scope = CoroutineScope(SupervisorJob() + Executor { handler.post(it) }.asCoroutineDispatcher())
    @Volatile private var vault = AccountVault(host)
    private val appVersion = requireNotNull(host.packageManager.getPackageInfo(host.packageName, 0).versionName)
    private val backend = ProviderBackend(vault.deviceId, scope, android.os.Build.VERSION.RELEASE, appVersion)
    private val television=host.packageManager.hasSystemFeature("android.software.leanback") ||
        host.packageManager.hasSystemFeature("android.hardware.type.television")
    init {
        backend.preferQuality={
            val settings=JSONObject(host.getSharedPreferences("lab-player",0).getString("preferences","{}") ?: "{}")
            settings.optString("versionChoice",if(television) "Highest Bitrate" else "Server Default")=="Highest Bitrate"
        }
    }
    fun preferQuality()=backend.preferQuality()
    private var feed: Feed? = null
    val serviceName get() = feed?.account?.browser?.dialect?.productName ?: "Plex"
    var profile: String? = null
    var avatar: String? = null
        private set
    var refreshProfile: () -> Unit = {}
    private var accountRead: kotlinx.coroutines.Deferred<List<String>>? = null
    private var readAt = 0L
    private fun prefetchAccount(account:Account) {
        readAt = android.os.SystemClock.elapsedRealtime()
        accountRead = scope.async {
            try { accountFields(account,"accountprefs") }
            catch(e:CancellationException) { throw e }
            catch(_:Exception) { emptyList() }
        }
    }
    private suspend fun portrait(account: Account): String? {
        val user = backend.plex.getUserInfo(account.token)
        if (account === feed?.account) profile = (user["title"] ?: user["username"])?.jsonPrimitive?.content
        return publicImage(user["thumb"]?.jsonPrimitive?.content ?: return null)
    }
    private suspend fun publicImage(thumb:String):String? {
        return withContext(Dispatchers.IO) {
            var uri = URI(thumb)
            repeat(3) {
                if (uri.scheme != "https" || uri.host !in setOf("plex.tv","www.plex.tv","clients.plex.tv","assets.plex.tv") ||
                    uri.userInfo != null || uri.port != -1) return@withContext null
                val connection = uri.toURL().openConnection() as javax.net.ssl.HttpsURLConnection
                connection.instanceFollowRedirects = false
                connection.connectTimeout = 4000
                connection.readTimeout = 4000
                try {
                    if (connection.responseCode in 300..399) {
                        uri = uri.resolve(connection.getHeaderField("Location") ?: return@withContext null)
                        return@repeat
                    }
                    if (connection.responseCode != 200) return@withContext null
                    val type = connection.contentType?.substringBefore(';')
                    if (type !in setOf("image/jpeg","image/png","image/webp")) return@withContext null
                    val data = java.io.ByteArrayOutputStream()
                    connection.inputStream.use { input ->
                        val buffer = ByteArray(8192)
                        while (true) {
                            val n = input.read(buffer)
                            if (n < 0) break
                            if (data.size()+n > 256000) return@withContext null
                            data.write(buffer,0,n)
                        }
                    }
                    return@withContext "data:$type;base64," + android.util.Base64.encodeToString(data.toByteArray(),android.util.Base64.NO_WRAP)
                } finally { connection.disconnect() }
            }
            null
        }
    }
    val hasLiveTV get() = feed?.liveTv != null
    private suspend fun guideWindow(active:Feed,slot:Int):List<String> {
        require(slot in 0..336 && slot%24==0)
        val tv=requireNotNull(active.liveTv)
        val from=kotlin.time.Instant.fromEpochSeconds((Clock.System.now().epochSeconds/1800+slot)*1800)
        val channels=if(active.plex==null)tv.fetchChannels(null).associateBy { it.key } else emptyMap()
        val programs=if(tv is com.timstephens24.felzy.plex.PlexLiveTvSupport)
            tv.fetchGrid(from,from+720.minutes,strict=true) else tv.fetchSchedule(from,from+720.minutes)
        return listOf("guide")+programs.mapNotNull { show ->
            val station=channels[show.channelIdentifier]
            if(active.plex==null && station==null)return@mapNotNull null
            val name=station?.let { it.callSign ?: it.title ?: it.number ?: it.key } ?: show.channelCallSign
            JSONObject().put("title",listOfNotNull(name,show.grandparentTitle ?: show.title).joinToString(" · "))
                .put("episode",show.grandparentTitle?.let { show.title })
                .put("number",station?.number).put("seasonNumber",show.parentIndex).put("episodeNumber",show.index)
                .put("summary",show.summary?.take(480)).put("start",show.beginsAt).put("end",show.endsAt).toString()
        }
    }

    fun guide(page: LivePage, slot: Int, refresh: () -> Unit) {
        val active = feed ?: return
        val tv = active.liveTv ?: return
        scope.launch {
            val now = kotlin.time.Instant.fromEpochSeconds(Clock.System.now().epochSeconds / 1800 * 1800)
            val programs = try {
                val schedule = tv.fetchSchedule(now + (slot*30).minutes,now + (slot*30+240).minutes)
                    .distinctBy { Triple(it.channelIdentifier,it.beginsAt,it.title) }
                val dvr = if (active.plex == null) null else try { tv.dvr?.fetchDvrs()?.singleOrNull() }
                catch (e: CancellationException) { throw e }
                catch (_: Exception) { null }
                val canRecord = active.plex == null && try { tv.dvr?.canManageRecordings() == true }
                catch (e: CancellationException) { throw e }
                catch (_: Exception) { false }
                val guideTime = Clock.System.now().epochSeconds
                val channels = if (active.plex != null && dvr == null) emptyMap() else try {
                    tv.fetchChannels(dvr?.lineup).flatMap { c ->
                        listOfNotNull(c.key,c.identifier,c.callSign).map { it to c }
                    }.toMap()
                } catch (e: CancellationException) { throw e }
                catch (_: Exception) { emptyMap() }
                val rows = if (active.plex != null) schedule else {
                    val grouped = schedule.groupBy { it.channelIdentifier }
                    val begin = now + (slot*30).minutes
                    channels.values.distinctBy { it.key }.flatMap { c ->
                        val shows = grouped[c.key] ?: listOf(LiveTvProgram(title="No program information",
                            beginsAt=begin.epochSeconds, endsAt=(begin+240.minutes).epochSeconds))
                        shows.map { it.copy(channelIdentifier=c.key, channelCallSign=c.callSign ?: c.title ?: c.number ?: c.key) }
                    }
                }
                page.broadcasts = rows
                page.stations = rows.map { show ->
                    val c=channels[show.channelIdentifier] ?: channels[show.channelCallSign]
                    c?.thumb ?: c?.art
                }
                rows.mapIndexed { index,it ->
                    org.json.JSONObject().put("title",listOfNotNull(it.channelCallSign,it.grandparentTitle ?: it.title).joinToString(" · "))
                        .put("episode",it.grandparentTitle?.let { _ -> it.title })
                        .put("premiere",it.premiere==true)
                        .put("seasonNumber",it.parentIndex)
                        .put("episodeNumber",it.index)
                        .put("number",channels[it.channelIdentifier]?.number)
                        .put("station",page.stations[index]?.let { -1-index })
                        .put("watch",(active.plex == null || dvr != null) && !it.channelIdentifier.isNullOrBlank())
                        .put("episodic",if(active.plex == null) it.isSeries else it.type=="episode")
                        .put("record",if(active.plex == null) it.canSchedule(canRecord,false,guideTime) else dvr != null && !it.guid.isNullOrBlank())
                        .put("recordSeries",if(active.plex == null) it.canSchedule(canRecord,true,guideTime) else null)
                        .put("summary",it.summary?.take(480)).put("start",it.beginsAt).put("end",it.endsAt)
                }
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) { listOf(org.json.JSONObject().put("title","Guide unavailable")) }
            if (active === feed && current === page) {
                page.guide = programs.ifEmpty { listOf(org.json.JSONObject().put("title","No current listings")) }
                refresh()
            }
        }
    }
    private var live: LiveTvPlaybackSession? = null
    private var heartbeat: Job? = null
    private var liveStarted = 0L
    private val recording = mutableSetOf<String>()
    private fun visibilityKey(account: Account? = feed?.account) =
        "hidden-"+account?.server+"-"+(account?.browser?.dialect?.productName ?: "Plex")
    private fun sidebarKey() = "sidebar-"+layoutScope
    val hidden:List<Int> get() {
        val key=sidebarKey()
        val legacy=visibilityKey()
        if(profile!=null && prefs.contains(legacy) && !prefs.contains(key)) {
            prefs.edit().putStringSet(key,prefs.getStringSet(legacy,emptySet())).remove(legacy).apply()
        }
        val ids=prefs.getStringSet(key,emptySet()).orEmpty()
        return feed?.libraries.orEmpty().mapIndexedNotNull { i,library -> i.takeIf { library.id in ids } }
    }
    fun clearImages() {
        artwork.reset(feed)
        navigate(0)
    }
    private fun homeKey(account: Account? = feed?.account, name: String? = profile) =
        "layout-"+visibilityKey(account)+"-"+(account?.browser?.userId ?: name.orEmpty())
    // Keep existing layout and checkpoint keys intact. Combined feeds require a
    // stronger binding than a display name, particularly in a PIN-unlocked vault.
    val homeProfile get()=feed?.account?.let { vault.homeIdentity(it) }
    val layout:JSONObject? get() {
        val old=prefs.getString(homeKey(),null)?.let { JSONObject(it) }
        val selected=prefs.getString("home-sources-"+homeProfile,null) ?: return old
        val result=(old ?: JSONObject()).put("homeSources",JSONArray(selected))
        combined?.takeIf { it.owner==homeProfile }?.resolveLayout(result)
        return result
    }
    fun saveLayout(data:String) {
        val values=JSONObject(data)
        val editor=prefs.edit()
        val selected=values.remove("homeSources") as? JSONArray
        if(selected!=null)editor.putString("home-sources-"+homeProfile,selected.toString())
        editor.putString(homeKey(),values.toString()).apply()
    }
    fun saveSidebar(data:String) {
        val ids = data.split(',').mapNotNull { it.toIntOrNull()?.let { i -> feed?.libraries?.getOrNull(i)?.id } }
        prefs.edit().putStringSet(sidebarKey(),ids.toSet()).apply()
    }

    fun broadcast(page:LivePage,index:Int,record:Boolean,series:Boolean=false) {
        val active = feed ?: return
        val tv = active.liveTv ?: return
        val recorder = tv.dvr ?: return
        val program = page.broadcasts.getOrNull(index) ?: return
        if (page !== current || operation?.isActive == true) return
        if (record) {
            val guid = program.guid ?: return
            val mediaBrowser = active.plex == null
            if (mediaBrowser && !program.canSchedule(true,series,Clock.System.now().epochSeconds)) return
            val guard = if (mediaBrowser) homeKey(active.account) + ":$series:$guid" else guid
            if (!recording.add(guard)) return
            scope.launch {
                val result = try {
                    if (mediaBrowser) check(recorder.canManageRecordings())
                    val templates = recorder.getSubscriptionTemplate(guid).flatMap { it.subscriptions }
                    if (mediaBrowser) {
                        val type = if (series) MediaSubscription.TYPE_SERIES else MediaSubscription.TYPE_EPISODE
                        val template = templates.single { it.type == type }
                        check(active === feed && current === page && program.canSchedule(true,series,Clock.System.now().epochSeconds))
                        // Both MediaBrowser servers return an empty success response.
                        recorder.createRecordingRule(MediaSubscriptionCreateRequest.fromTemplate(template))
                    } else {
                        val template = if(series) templates.first { it.type == MediaSubscription.TYPE_SERIES } else templates.firstOrNull { it.selected == true } ?: templates.single()
                        require(template.settings.any { it.id == "oneShot" })
                        require(template.targetLibrarySectionId != null && !template.parameters.isNullOrEmpty())
                        val request = MediaSubscriptionCreateRequest.fromTemplate(template,prefs=mapOf("oneShot" to !series))
                        check(recorder.createRecordingRule(request) != null)
                    }
                    "Recording scheduled"
                } catch (e: CancellationException) { throw e }
                catch (_: Exception) { "Recording not confirmed. Check your DVR." }
                finally { if (mediaBrowser) recording.remove(guard) }
                if (foreground && feed === active) dialog=felzyMenu(result,listOf("OK")) {}
            }
            return
        }
        runTask("Tuning channel…") {
            val dvr = if (active.plex != null) recorder.fetchDvrs().single() else null
            val channel = tv.fetchChannels(dvr?.lineup).first { it.key == program.channelIdentifier || it.identifier == program.channelIdentifier }
            tune(active, page, channel.key, dvr?.key, program.title, LiveTvStartPosition.LIVE)
        }
    }

    private suspend fun tune(active: Feed, page: LivePage, channel: String, dvrKey: String?,
                             title: String, start: LiveTvStartPosition) {
        val tv = active.liveTv ?: return
        val session = tv.startPlayback(channel,dvrKey,TranscodeQualityPreset.P1080_8MBPS) ?: error("Tune failed")
        try {
            val offset = liveStartOffset(session, start, Clock.System.now().epochSeconds) { minutes ->
                val answer = kotlinx.coroutines.CompletableDeferred<Boolean>()
                val prompt = felzyMenu("Join channel", listOf("Watch from start ($minutes min ago)", "Watch live"),
                    cancel = { answer.complete(false) }) { answer.complete(it == 0) }
                dialog = prompt
                try { answer.await() } finally { prompt.dismiss() }
            }
            val url = session.streamUrlAt(offset) ?: error("No live stream")
            if (feed !== active || !foreground || current !== page) return
            live = session
            liveStarted = android.os.SystemClock.elapsedRealtime()
            play(PlaySource(title,url,emptyList(),0),false)
            heartbeat = scope.launch {
                var seconds = 0L
                while (isActive) {
                    delay(10000)
                    seconds += 10
                    runCatching { session.reportTimeline(LiveTimelineState.PLAYING,seconds*1000,seconds*1000) }
                }
            }
        } finally { if (live !== session) withContext(NonCancellable) { session.discard() } }
    }

    private fun stopLive() {
        val session = live ?: return
        live = null
        val timer = heartbeat
        heartbeat = null
        timer?.cancel()
        val elapsed = android.os.SystemClock.elapsedRealtime() - liveStarted
        scope.launch(NonCancellable) {
            // Releasing a tuner alone leaves the server's Now Playing entry active.
            timer?.join()
            runCatching { session.reportTimeline(LiveTimelineState.STOPPED, elapsed, elapsed) }
            runCatching { session.discard() }
        }
    }
    private val artwork = Artwork(scope, repaint)
    private var libraryRefresh: Job? = null
    private var pendingLibraries: (() -> Unit)? = null
    private var pendingWatched: LivePage? = null

    fun playback(active: Boolean) {
        artwork.playback(active)
        if (active) {
            watchedRefresh?.cancel()
            libraryRefresh?.cancel()
            supplement?.cancel()
        } else {
            pendingLibraries?.let { refreshLibraries(it) }
            pendingWatched?.takeIf { it === current }?.let { refreshWatched(it) }
            pendingWatched = null
        }
    }

    fun trimPlaybackArtwork() = artwork.trim()
    val musicSections get() = feed?.libraries?.filter { it.kind==MediaKind.ARTIST }?.map { it.id }.orEmpty()
    val sectionKeys get() = feed?.libraries?.map { it.id }.orEmpty()
    val libraries get() = feed?.libraries?.map { it.title }.orEmpty()
    fun libraryIndex(page: LivePage) = page.section?.let { feed?.libraries?.indexOf(it) }
    private var openPlaylist: ((Int) -> Unit)? = null
    fun selectPlaylist(page: LivePage,index: Int) {
        if (page === current) openPlaylist?.invoke(index)
        openPlaylist = null
    }
    fun playlists(page: LivePage, refresh: () -> Unit) {
        val client = feed?.plex ?: return
        runTask("Loading playlists…") {
            val lists = client.fetchPlaylistsPage("video", null, 0, 250).items
            if (page !== current) return@runTask
            page.directory=JSONObject().put("kind","playlists").put("labels",JSONArray(lists.map { it.title })).put("serial",System.nanoTime().toString())
            refresh()
            openPlaylist = choose@{ index ->
                if (feed?.plex !== client || current !== page) return@choose
                val playlist = lists.getOrNull(index) ?: return@choose
                runTask("Loading playlist…") {
                    val cards = mutableListOf<LiveCard>()
                    do {
                        val result = client.fetchPlaylistPage(playlist.id,cards.size,250)
                        if (result.items.isEmpty()) break
                        cards.addAll(result.items.map { it.card(playlist.title) })
                    } while (cards.size < result.totalCount)
                    parents.add(page to selections)
                    display(2,playlist.title,cards.map(::entry),cards)
                }
            }
        }
    }

    fun openLibrary(index: Int, inlineWait: Boolean = false): Job? {
        val active = feed ?: return null
        val entry = active.libraries.getOrNull(index) ?: return null
        library(active, entry, 0, opening = true, inlineWait = inlineWait)
        return operation
    }
    fun preview(page: LivePage, index: Int) = artwork.request(page, index, wide = true, preview = true)
    fun logo(page: LivePage, index: Int) = artwork.request(page, index, wide = false, logo = true)
    // Android artwork handles are integers, but Jellyfin IDs are opaque.
    private val musicIds=mutableMapOf<String,Int>()
    private val musicImages=mutableMapOf<Int,String>()
    private fun musicHandle(id:String):Int = musicIds.getOrPut(id) {
        val handle=musicIds.size+1
        musicImages[handle]=id
        handle
    }
    fun musicArt(id:Int,wide:Boolean):Int {
        if(id<=0)return 0
        if(feed?.plex==null){
            val item=musicImages[id] ?: return 0
            return artwork.music("/Items/$item/Images/Primary",wide)
        }
        return artwork.music("/library/metadata/$id/"+if(wide)"art" else "thumb",wide)
    }
    fun image(page: LivePage, index: Int, wide: Boolean, posterMode: String = "Series"): Int =
        artwork.request(page, index, wide, posterMode = posterMode)
    fun playbackLogo(source:PlaySource):Int {
        val page=current ?: return 0
        val id=source.original?.id ?: return 0
        val index=page.cards.indexOfFirst { it.item.id==id }
        return if(index>=0) logo(page,index) else 0
    }
    fun synopsis(source:PlaySource) = source.original?.summary?.take(800)
    fun chapterStill(source:PlaySource,index:Int) = artwork.still(source.chapterArt.getOrNull(index))
    fun still(source: PlaySource):Int {
        val index=source.previewKey.substringAfter(':').toIntOrNull() ?: return 0
        return artwork.still(if(source.previewKey.startsWith("queue:")) source.episodes.getOrNull(index)?.thumbPath else source.chapterArt.getOrNull(index))
    }
    fun bitmap(id: Int) = artwork.bitmap(id)
    private var operation: Job? = null
    private var dialog: Dialog? = null
    private var selections = listOf<() -> Unit>()
    private var visitOrigin:Account?=null
    val homeVisit get()=visitOrigin!=null
    private var combined:HomeSources?=null
    private fun releaseHome() {
        combined?.close()
        combined=null
    }

    private suspend fun combinedPage(active:Feed,original:List<LiveCard>) {
        val snapshot=HomeSources(homeProfile ?: return)
        try {
            val global=JSONObject(prefs.getString("preferences","{}") ?: "{}").optBoolean("globalHubs",true)
            val cards=snapshot.load(active,original,vault,backend,layout.homeConfig(),global)
            currentCoroutineContext().ensureActive()
            if(active!==feed||snapshot.owner!=homeProfile){
                if(active===feed)navigate(0)
                return
            }
            releaseHome()
            combined=snapshot
            display(0,active.account.label,cards.map(::entry),cards,home=snapshot)
        }finally{if(combined!==snapshot)snapshot.close()}
    }

    fun visitHome(page:LivePage,action:String) {
        val parts=action.split(':')
        val snapshot=page.combined ?: return
        if(parts.size!=4||page!==current||snapshot!==combined||snapshot.owner!=homeProfile||homeVisit)return
        val target=snapshot.feeds[parts[1]] ?: return
        val origin=feed?.account ?: return
        val config=layout.homeConfig()
        val key=vault.homeIdentity(target.account)
        if("all" !in config||"include:$key" !in config)return
        val id=parts[3]
        val guide=parts[2]=="guide"
        val item=when(parts[2]){
            "guide" -> {
                if(id!="0" || (target.account.browser!=null && target.liveTv==null))return
                null
            }
            "lookup" -> snapshot.art[id.toIntOrNull() ?: return]?.takeIf { it.first===target }?.second ?: return
            "section" -> {
                if("$key:$id" in config||target.libraries.none { it.id==id })return
                null
            }
            else -> return
        }
        runTask("Opening server…"){
            connect(target.account,origin=origin,visitItem=item?.mediaId,visitSection=if(parts[2]=="section")id else null,visitGuide=guide)
        }
    }

    private var homePage: Pair<LivePage,List<() -> Unit>>? = null
    private var current: LivePage? = null

    private val importable = host.packageName in setOf("com.timstephens24.felzy","com.timstephens24.felzy.alpha","com.timstephens24.felzy.mobile","com.timstephens24.felzy.dev")
    private val mobile = useTouchLayout(host)
    private val sharedHost = importable || host.packageName.endsWith(".rnlab")
    private fun peer(name:String) = CastPeerInfo(vault.deviceId,name,
        if(mobile) "Android" else "Android TV", if(mobile) CastDeviceKind.HANDHELD else CastDeviceKind.TV)
    private var viewing: Viewing? = null
    private var lastSeconds=0
    private var lastLength=0
    private var lastTrackerPause=false
    private var playbackSession=""
    private var reports: Job?=null
    private fun resumeKey(id:String)="checkpoint-$layoutScope-$id"
    fun checkpoint(card:LiveCard,profileScope:String=layoutScope):Long {
        val key="checkpoint-$profileScope-"+card.mediaId
        val time=prefs.getLong("$key-time",0)
        return if(System.currentTimeMillis()-time in 0L..300000L)
            prefs.getLong(key,0) else card.item.viewOffsetMs ?: 0L
    }
    private fun reportBrowser(session:Viewing,event:String,seconds:Int) {
        val account=feed?.account ?: return
        if(account.browser==null || playbackSession.isEmpty())return
        val payload=JSONObject().put("ItemId",session.item.id).put("PlaySessionId",playbackSession)
            .put("PositionTicks",seconds*10000000L).put("PlayMethod",if(transcodeId==null)"DirectPlay" else "Transcode")
        val previous=reports
        reports=scope.launch {
            previous?.join()
            try { directoryRequest(account,"/Sessions/Playing"+event,payload,method="POST") }
            catch(e:CancellationException){ throw e } catch(_:Exception){ android.util.Log.w("FelzyBeta","Playback report failed") }
        }
    }
    private var stopping: Job? = null
    private val prefs = host.getSharedPreferences("lab-player", 0)
    private var countdown: Job? = null
    private var foreground = true
    private val incoming = kotlinx.coroutines.flow.MutableStateFlow<CastState?>(null)
    private fun castingEnabled() = JSONObject(prefs.getString("preferences","{}") ?: "{}").optBoolean("allowCasting",true)
    private val accepting = kotlinx.coroutines.flow.MutableStateFlow(castingEnabled())
    fun refreshCasting() { accepting.value=foreground && castingEnabled() }
    private var approval: Dialog? = null

    // Native prompts can also appear when the React Home screen is not mounted.
    private fun felzyMenu(title:String, rows:List<String>, message:String?=null,
                         input:EditText?=null, cancel:()->Unit={}, initialRow:Int=0,
                         rowFocused:((Int)->Unit)?=null, keepOpen:Set<Int> = emptySet(), select:(Int)->Unit):Dialog {
        val dialog=Dialog(host,android.R.style.Theme_Material_NoActionBar)
        val screen=host.resources.displayMetrics
        val scale=if(mobile) screen.density else minOf(screen.widthPixels/960f,screen.heightPixels/520f)
        val rowHeight=if(mobile) 48 else 41
        fun px(v:Int)=(v*scale).toInt()
        fun round(color:Int,radius:Int)=GradientDrawable().apply {
            setColor(color)
            cornerRadius=px(radius).toFloat()
        }
        fun text(label:String,size:Int)=TextView(host).apply {
            text=label
            setTextSize(android.util.TypedValue.COMPLEX_UNIT_PX,px(size).toFloat())
            setTextColor(Color.WHITE)
            gravity=Gravity.CENTER_VERTICAL
            setPadding(px(16),0,px(16),0)
        }
        val box=LinearLayout(host).apply {
            orientation=LinearLayout.VERTICAL
            background=round(0xff151517.toInt(),20)
            setPadding(px(12),px(12),px(12),px(12))
        }
        box.addView(text(title,17).apply {
            setTypeface(typeface,android.graphics.Typeface.BOLD)
            minHeight=px(39)
        })
        if(input!=null) {
            input.setTextColor(Color.WHITE)
            input.setHintTextColor(0xffbbbbbb.toInt())
            input.setTextSize(android.util.TypedValue.COMPLEX_UNIT_PX,px(15).toFloat())
            input.setPadding(px(16),0,px(16),0)
            input.background=round(0xff232325.toInt(),22)
            input.setOnFocusChangeListener { _,focused ->
                input.background=round(if(focused)0xff414145.toInt() else 0xff232325.toInt(),22)
            }
            input.imeOptions=android.view.inputmethod.EditorInfo.IME_ACTION_DONE
            box.addView(input,LinearLayout.LayoutParams(-1,px(46)).apply { bottomMargin=px(8) })
        }
        if(message!=null)box.addView(text(message,14).apply {
            tag="felzy-message"
            setTextColor(0xffcccccc.toInt())
            setPadding(px(16),px(5),px(16),px(12))
        })
        val list=LinearLayout(host).apply { orientation=LinearLayout.VERTICAL }
        val scroll=ScrollView(host).apply {
            isFocusable=false
            isVerticalScrollBarEnabled=false
            addView(list)
        }
        box.addView(scroll,LinearLayout.LayoutParams(-1,px(minOf(7,rows.size)*(rowHeight+4)),if(mobile) 1f else 0f))
        rows.forEachIndexed { i,label ->
            val row=text(label,if(mobile) 16 else 14).apply {
                isFocusable=true
                isSingleLine=true
                ellipsize=android.text.TextUtils.TruncateAt.END
                fun highlight(on:Boolean) {
                    background=round(if(on)Color.WHITE else 0xff232325.toInt(),21)
                    setTextColor(if(on)Color.BLACK else Color.WHITE)
                }
                highlight(false)
                setOnFocusChangeListener { _,on ->
                    highlight(on)
                    if(on)rowFocused?.invoke(i)
                }
                setOnClickListener { if(i !in keepOpen)dialog.dismiss();select(i) }
            }
            list.addView(row,LinearLayout.LayoutParams(-1,px(rowHeight)).apply { topMargin=px(4) })
        }
        dialog.setContentView(box)
        dialog.setOnCancelListener { cancel() }
        dialog.window?.apply {
            setBackgroundDrawableResource(android.R.color.transparent)
            addFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND)
            setDimAmount(.54f)
            setGravity(Gravity.CENTER)
            val width=px(if(message!=null || title.length>32)420 else 332)
            setLayout(if(mobile) minOf(width,screen.widthPixels-px(32)) else width,ViewGroup.LayoutParams.WRAP_CONTENT)
        }
        if(input!=null) {
            dialog.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
            input.setOnEditorActionListener { _,action,event ->
                if(action==android.view.inputmethod.EditorInfo.IME_ACTION_DONE ||
                    (event?.keyCode==android.view.KeyEvent.KEYCODE_ENTER && event.action==android.view.KeyEvent.ACTION_UP)) {
                    list.getChildAt(0)?.performClick()
                    true
                } else false
            }
        }
        dialog.show()
        val target=input ?: list.getChildAt(initialRow)
        target?.requestFocus()
        if(initialRow>0)target?.post { if(dialog.isShowing)target.requestFocus() }
        return dialog
    }
    private val trustedSenders by lazy {
        CastPeers(AndroidSecretStore(host,"felzy-cast","com.timstephens24.felzy.cast"),CastPeers.SENDERS)
    }
    private fun startReceiver() {
        val selector = SelectorManager(Dispatchers.IO)
        scope.coroutineContext[Job]?.invokeOnCompletion { selector.close() }
        val receiver = CastReceiver(scope,
            { peer("Felzy · "+android.os.Build.MODEL) },
            trustedSenders,
            accepting, object: DirectCastPlayback {
                override val state = incoming
                override suspend fun load(item: CastItem, access: ServerAccess, senderName: String) {
                    try {
                        require(item is CastItem.Video && playerIdle() && foreground)
                        val source = backend.castSource(access,item.itemId)
                        source.castService = when(access.kind.name) {
                            "PLEX" -> "Plex"
                            "JELLYFIN" -> "Jellyfin"
                            "EMBY" -> "Emby"
                            else -> "Cast"
                        }
                        currentCoroutineContext().ensureActive()
                        require(playerIdle() && foreground)
                        item.startMs?.let { source.resumeMs = it.coerceAtLeast(0) }
                        play(source,true)
                        check(!playerIdle())
                        incoming.value = CastState(com.timstephens24.felzy.presentation.cast.CastMediaKind.VIDEO,
                            source.title,paused=false,positionMs=source.resumeMs,durationMs=0,canSeek=false,from=senderName)
                    } catch(e: CancellationException) { throw e }
                    catch(_: Exception) { throw CastLoadException(CastFailure.PLAYBACK_FAILED,"Unable to play video") }
                }
                override fun control(command: CastCommand) {
                    val playing = incoming.value ?: return
                    when(command) {
                        CastCommand.Stop -> playerCommand("stop")
                        CastCommand.TogglePause -> playerCommand("toggle")
                        is CastCommand.SeekTo -> playerCommand("seek:"+(command.ms.coerceIn(0L,playing.durationMs)/1000))
                        is CastCommand.SeekBy -> playerCommand("seek:"+((playing.positionMs+command.ms).coerceIn(0L,playing.durationMs)/1000))
                        else -> Unit
                    }
                }
            }, endpoint=CastServer(selector,scope),discovery=NsdCastDiscovery(host.applicationContext))
        scope.launch {
            receiver.state.collect { status ->
                approval?.dismiss()
                approval = null
                val prompt = status.prompt ?: return@collect
                if(!foreground || !playerIdle()) { receiver.refuse();return@collect }
                approval=felzyMenu(prompt.title,listOf("Refuse","Allow & Remember"),prompt.code+" · "+prompt.message,
                    cancel={receiver.refuse()}) { if(it==1)receiver.approve() else receiver.refuse() }
            }
        }
    }
    private val parents = mutableListOf<Pair<LivePage,List<() -> Unit>>>()

    fun foreground(value: Boolean) {
        foreground = value
        if (value) scheduleDownloadSync()
        refreshCasting()
        if(!value) { castWatch?.cancel();castDialog?.dismiss();castSender?.closePicker() }
        if (!value && countdown?.isActive == true) {
            countdown?.cancel()
            dialog?.dismiss()
        }
    }

    private var transcodeId: String? = null

    // Keep the active encoding tied to the exact account, device and session.
    private suspend fun browserTranscode(active:Feed,item:MediaItem,rate:Int?,audio:Int,subs:Int,version:String?):Pair<PlaySource,String> {
        val account=active.account
        val browser=requireNotNull(account.browser)
        val id=item.id
        require(id.matches(Regex("[a-zA-Z0-9_-]+")))
        val details=directoryRequest(account,"/Users/"+android.net.Uri.encode(browser.userId)+"/Items/"+id) as JSONObject
        val sources=details.optJSONArray("MediaSources")
        val media=if(version==null) sources?.optJSONObject(0) else requireNotNull(
            (0 until (sources?.length() ?: 0)).mapNotNull { sources?.optJSONObject(it) }.find { it.optString("Id")==version })
        val source=media?.optString("Id")?.takeIf { it.isNotBlank() } ?: id
        val streams=media?.optJSONArray("MediaStreams") ?: details.optJSONArray("MediaStreams")
        fun track(type:String,choice:Int):Int? {
            if(choice<0)return media?.optInt("Default"+type+"StreamIndex",-1)?.takeIf { it>=0 }
            if(choice==0 || streams==null)return null
            return (0 until streams.length()).mapNotNull { streams.optJSONObject(it) }
                .filter { it.optString("Type")==type }.getOrNull(choice-1)?.optInt("Index",-1)?.takeIf { it>=0 }
        }
        val (url,session)=if(rate==null) {
            active.compatibleStream(id,source,track("Audio",audio),track("Subtitle",subs))
        } else {
            val sid=java.util.UUID.randomUUID().toString()
            val uri=android.net.Uri.parse(browser.baseUrl.trimEnd('/')+"/Videos/$id/master.m3u8").buildUpon()
            fun param(name:String,value:Any) { uri.appendQueryParameter(name,value.toString()) }
            param("DeviceId",browser.deviceId);param("PlaySessionId",sid);param("MediaSourceId",source)
            param("VideoCodec","h264");param("AudioCodec","aac");param("SegmentContainer","ts")
            param("VideoBitrate",rate*1000000);param("AudioBitrate",256000)
            param("MaxWidth",if(rate<=4)1280 else 1920);param("MaxHeight",if(rate<=4)720 else 1080)
            param("AllowVideoStreamCopy",false);param("AllowAudioStreamCopy",false)
            track("Audio",audio)?.let { param("AudioStreamIndex",it) }
            track("Subtitle",subs)?.let { param("SubtitleStreamIndex",it);param("SubtitleMethod","Encode") }
            param(if(browser.dialect==MediaBrowserDialect.JELLYFIN)"ApiKey" else "api_key",browser.accessToken)
            val address=uri.build()
            require(mediaEndpoint(browser.baseUrl) && address.toString().startsWith(browser.baseUrl.trimEnd('/')+"/") && address.userInfo==null)
            address.toString() to sid
        }
        return PlaySource(item.displayTitle,url,emptyList(),0).also {
            it.quality=if(rate==null) "Automatic" else "$rate Mbps"
            it.library=item.libraryGlobalKey ?: item.libraryTitle.orEmpty()
            it.series=item.grandparentTitle.orEmpty()
            val chapters=details.optJSONArray("Chapters")
            if(chapters!=null) {
                it.chapters=(0 until chapters.length()).map { n ->
                    val c=chapters.getJSONObject(n)
                    (c.optString("Name").ifBlank { "Chapter "+(n+1) }) to (c.optLong("StartPositionTicks")/10000000.0)
                }
                it.chapterArt=(0 until chapters.length()).map { n ->
                    if(chapters.getJSONObject(n).isNull("ImageTag"))null else "/Items/$id/Images/Chapter/$n"
                }
            }
        } to session
    }
    fun changeQuality(source:PlaySource, quality:String, seconds:Int) {
        val active=feed ?: return
        val item=source.original ?: return
        if (foreground && viewing == null) openVideo(active,item,true,quality=quality,offset=seconds,version=source.chosenVersion)
    }

    // Check the actual HDR profile and frame size, not just the HEVC MIME type.
    private fun canDecodeUhd(media:com.timstephens24.felzy.model.MediaVersion):Boolean {
        if(!media.videoCodec.equals("hevc",true) ||
            ((media.width ?: 0)<3840 && (media.resolutionHeight ?: 0)<2160) ||
            media.parts.firstOrNull()?.streams.orEmpty().none { it.hdr || it.dolbyVision }) return true
        return try {
            val format=android.media.MediaFormat.createVideoFormat("video/hevc",media.width ?: 3840,media.height ?: 2160)
            format.setInteger(android.media.MediaFormat.KEY_PROFILE,android.media.MediaCodecInfo.CodecProfileLevel.HEVCProfileMain10HDR10)
            media.bitrate?.takeIf { it>0 }?.let { format.setInteger(android.media.MediaFormat.KEY_BIT_RATE,it*1000) }
            android.media.MediaCodecList(android.media.MediaCodecList.REGULAR_CODECS).codecInfos.any {
                !it.isEncoder && (android.os.Build.VERSION.SDK_INT<29 || it.isHardwareAccelerated) &&
                    it.supportedTypes.contains("video/hevc") && it.getCapabilitiesForType("video/hevc").isFormatSupported(format)
            }
        } catch (_:RuntimeException) { true }
    }

    private fun openVideo(active: Feed, item: MediaItem, resume: Boolean, audio: Int = -1, subs: Int = -1,
                          quality:String="",offset:Int?=null,version:String?=null,retryCompatible:Boolean=false, shuffle:List<MediaItem>?=null) {
        android.util.Log.i("FelzyBeta", "resolve " + android.os.SystemClock.elapsedRealtime())
        runTask("", { openVideo(active,item,resume,audio,subs,quality=quality,offset=offset,version=version,retryCompatible=retryCompatible,shuffle=shuffle) },panel=true) {
            stopping?.join()
            val options=JSONObject(prefs.getString("preferences","{}") ?: "{}")
            val versions=item.mediaVersions.orEmpty()
            val cellular=options.optInt("cellularLimit").takeIf { rate ->
                mobile && quality.isBlank() && !options.optBoolean("onlyDirect") && rate in listOf(2,4,8,12,20) &&
                    connectivity.getNetworkCapabilities(connectivity.activeNetwork)?.hasTransport(android.net.NetworkCapabilities.TRANSPORT_CELLULAR)==true
            }
            val automatic=cellular==null && quality.isBlank() && options.optString("videoDelivery","Automatic")=="Automatic"
            val negotiate=mobile && automatic && (active.plex!=null || active.account.browser!=null) && !options.optBoolean("onlyDirect")
            val preferred=when {
                version!=null -> versions.indexOfFirst { it.id==version }.also { require(it>=0) }
                negotiate && backend.preferQuality() -> bestTvVersion(versions)
                else -> 0
            }
            val unsupported=negotiate && versions.getOrNull(preferred)?.let { !canDecodeUhd(it) }==true
            val alternatives=if(unsupported && version==null) versions.filter {
                it.isPlayable && it.parts.size<=1 && it.id.isNotEmpty() && canDecodeUhd(it)
            } else emptyList()
            val alternate=alternatives.getOrNull(if(backend.preferQuality()) bestTvVersion(alternatives) else 0)
            val selected=alternate?.id ?: version
            val serverDecision=negotiate && (retryCompatible || (unsupported && alternate==null))
            val requested=if(cellular!=null) "$cellular Mbps" else if(serverDecision) "Automatic" else quality.ifBlank {
                if(options.optString("videoDelivery")=="Transcode") "${options.optInt("quality",8)} Mbps" else "Original"
            }
            val mbps=requested.substringBefore(" ").toIntOrNull()
            val preset=if(serverDecision) TranscodeQualityPreset.ORIGINAL else mbps?.let { rate -> TranscodeQualityPreset.entries.firstOrNull { it.videoBitrateKbps==rate*1000 } }
            val encode=preset!=null && !options.optBoolean("onlyDirect")
            val chosen=when {
                selected!=null -> versions.indexOfFirst { it.id==selected }
                encode && backend.preferQuality() -> bestTvVersion(versions)
                else -> 0
            }
            var encoding:String?=null
            val source = if(encode && active.account.browser!=null) {
                val (stream,session)=browserTranscode(active,item,mbps,audio,subs,versions.getOrNull(chosen)?.id)
                encoding=session
                stream
            } else if(encode && preset!=null && active.plex!=null) {
                val id=java.util.UUID.randomUUID().toString()
                val result=active.plex.getPlaybackInitialization(com.timstephens24.felzy.backend.PlaybackInitializationOptions(
                    item,chosen,selectedMediaSourceId=selected,qualityPreset=preset,sessionIdentifier=java.util.UUID.randomUUID().toString(),
                    transcodeSessionId=id,forceTranscode=true))
                val url=result.videoUrl
                if(result.isTranscoding && url!=null && url.startsWith(active.plex.baseUrl.trimEnd('/')+"/") &&
                    url.startsWith("https://") && !url.any { it.isISOControl() }) {
                    encoding=id
                    PlaySource(item.displayTitle,url,emptyList(),0).also {
                        it.quality=requested
                        it.library=item.libraryGlobalKey ?: item.libraryTitle.orEmpty()
                        it.series=item.grandparentTitle.orEmpty()
                    }
                } else error("Plex did not return a transcoded stream")
            } else active.resolve(item,selected)
            source.original=item
            source.chosenVersion=selected
            source.canTranscode=(active.plex!=null || active.account.browser!=null) && !options.optBoolean("onlyDirect")
            if(resume)source.resumeMs=checkpoint(item.card(""))
            if(offset!=null)source.resumeMs=(offset+options.optInt("rewind"))*1000L
            // One compatibility retry for a mobile original that never started.
            // Preserve the original request, including an explicit play from zero.
            if (mobile && source.canTranscode && quality.isBlank() && !encode &&
                options.optString("videoDelivery","Automatic") == "Automatic") {
                source.retryStartup = {
                    if (foreground && feed === active && viewing == null) {
                        openVideo(active,item,resume,audio,subs,offset=offset,version=selected,retryCompatible=true,shuffle=shuffle)
                    }
                }
            }
            source.provider = active.account.server.hashCode().toString()
            shuffledEpisodes = shuffle
            if (item.isEpisode && sharedHost) {
                scope.launch {
                    try {
                        val order = when (options.optString("specialsOrder")) {
                            "Air date" -> SpecialsOrdering.AIR_DATE
                            "Specials last" -> SpecialsOrdering.SPECIALS_LAST
                            else -> SpecialsOrdering.RESPECT_SERVER
                        }
                        val queue = shuffle ?: if(order != SpecialsOrdering.RESPECT_SERVER && item.grandparentId != null) {
                            val show = requireNotNull(item.grandparentId)
                            sortEpisodesByWatchOrder(active.seriesEpisodes(show).orEmpty().filter { it.isEpisode }, order)
                        } else if(active.plex!=null) {
                            val show = item.grandparentId ?: return@launch
                            active.plex.fetchClientSideEpisodeQueue(show).orEmpty().filter { it.isEpisode && it.grandparentId==show }
                        } else active.children(item.parentId ?: return@launch).filter { it.isEpisode }
                        val at = queue.indexOfFirst { it.id == item.id }
                        if(at<0)return@launch
                        source.episodes = queue
                        source.queueIndex = at
                        source.queue = JSONArray(queue.map { it.title ?: it.displayTitle }).toString()
                    } catch (e: CancellationException) { throw e }
                    catch (_: Exception) { /* Keep the current episode playable. */ }
                }
            }
            val settings = org.json.JSONObject(prefs.getString("preferences","{}") ?: "{}")
            if (sharedHost) {
                try {
                    val extras = withTimeoutOrNull(2500L) {
                        active.playbackExtras(item.id)
                    }
                    if (!extras?.chapters.isNullOrEmpty()) {
                        source.chapterArt = extras!!.chapters.map { it.thumb }
                        source.chapters = extras.chapters.mapIndexed { i,c -> (c.title ?: "Chapter "+(i+1)) to (c.startTimeOffset ?: 0)/1000.0 }
                    }
                    source.markers = JSONArray().apply {
                        extras?.markers?.forEach { m ->
                            put(JSONObject().put("type",m.type).put("start",m.startTimeOffset/1000.0).put("end",m.endTimeOffset/1000.0))
                        }
                    }.toString()
                    source.skips = extras?.markers.orEmpty().filter {
                        (it.type == "intro" && settings.optBoolean("skipIntro")) ||
                            (it.type == "credits" && settings.optBoolean("skipCredits"))
                    }.map { longArrayOf(it.startTimeOffset+1000L*settings.optInt("skipDelay"),it.endTimeOffset) }
                } catch (e: CancellationException) { throw e }
                catch (_: Exception) { /* Marker availability must not block playback. */ }
            }
            if(encoding==null) {
                if(audio>=0)source.audioTrack = audio
                if(subs>=0)source.subtitleTrack = subs
            }
            currentCoroutineContext().ensureActive()
            if (feed === active && foreground && !host.isFinishing) {
                viewing = Viewing(item, active.plex, scope)
                lastSeconds=0
                lastLength=0
                transcodeId=encoding
                playbackSession=encoding ?: java.util.UUID.randomUUID().toString()
                play(source, resume)
            }
        }
    }

    /** Returns true only for a natural episode end or a server-terminated session. */
    private var songKey:String?=null
    private var songSeconds=0
    fun song(id:String,resume:Boolean=true){
        val active=feed ?: return
        val owner=layoutScope
        scope.launch {
            try {
                val config=JSONObject(prefs.getString("preferences","{}") ?: "{}")
                val song=active.song(id,config.optString("musicQuality").substringBefore(" ").toIntOrNull() ?: 0)
                if(active!==feed || owner!=layoutScope || !playerIdle() || !foreground)return@launch
                songKey=if(config.optBoolean("resumeMusic",true)) "song-$owner-$id" else null
                songSeconds=if(resume) songKey?.let { prefs.getInt(it,0) } ?: 0 else 0
                song.resumeMs=songSeconds*1000L
                play(song,songSeconds>0)
            }catch(e:CancellationException){ throw e }
            catch(_:Exception){android.widget.Toast.makeText(host,"Track unavailable",android.widget.Toast.LENGTH_SHORT).show()}
        }
    }
    fun progress(position: Int, duration: Int, paused: Boolean, ended: Boolean): Boolean {
        if(songKey!=null){ songSeconds=if(ended)0 else position.coerceAtLeast(0);return false }
        incoming.value?.let {
            incoming.value = it.copy(positionMs=position*1000L,durationMs=duration*1000L,paused=paused,canSeek=duration>0)
            return false
        }
        localPlayback?.let { local ->
            if (duration > 0 && position > 0) {
                local.duration = duration
                local.seconds = if (ended || position >= duration - 5) 0 else position
                if (paused || ended || kotlin.math.abs(local.seconds - local.saved) >= 10) local.save()
            }
            return false
        }
        val session = viewing ?: return false
        if(duration>0 && position>0) {
            if(!ended && (lastLength==0 || paused!=lastTrackerPause)) {
                lastTrackerPause=paused
                feed?.let { history(it,session.item,false,playback=if(paused)"PAUSE" else "START",percent=100.0*position/duration) }
            }
            if(lastLength==0) reportBrowser(session,"",position)
            lastLength=duration
            lastSeconds=if(ended) duration else position
        }
        session.sample(if (ended) duration else position, duration, paused)
        return session.terminated || (ended && session.item.isEpisode && feed?.plex != null &&
            prefs.getBoolean("autoplay", true))
    }

    private var shuffledEpisodes: List<MediaItem>? = null

    fun startNext(source:PlaySource, index:Int) {
        val active = feed ?: return
        val next = source.episodes.getOrNull(index) ?: return
        if (viewing == null && foreground) openVideo(active,next,false,shuffle=shuffledEpisodes)
    }

    fun stopped(ended: Boolean) {
        songKey?.let { prefs.edit().putInt(it,if(ended)0 else songSeconds).apply();songKey=null;return }
        localPlayback?.let { local ->
            localPlayback = null
            if (ended) local.seconds = 0
            local.save(ended)
            local.onReturn?.invoke()
            scheduleDownloadSync()
            return
        }
        if(incoming.value!=null) { incoming.value=null;return }
        stopLive()
        val session = viewing ?: return
        viewing = null
        val active = feed ?: return
        val page = current
        if(lastLength>0 && lastSeconds>0) {
            val key=resumeKey(session.item.id)
            val offset=if(ended || lastSeconds>=lastLength-5) 0L else lastSeconds*1000L
            prefs.edit().putLong(key,offset).putLong("$key-time",System.currentTimeMillis()).apply()
            reportBrowser(session,"/Stopped",lastSeconds)
            if (!session.terminated) history(active, session.item, ended,playback="STOP",percent=100.0*lastSeconds/lastLength)
        }
        val shuffle = shuffledEpisodes
        val advance = ended && !session.terminated && session.item.isEpisode &&
            (shuffle != null || active.plex != null) && prefs.getBoolean("autoplay", true)
        val transcode=transcodeId
        transcodeId=null
        stopping = scope.launch {
            if(transcode!=null) try {
                val browser=active.account.browser
                if(browser==null) active.plex?.http?.get("/video/:/transcode/universal/stop",mapOf("session" to transcode))
                else directoryRequest(active.account,"/Videos/ActiveEncodings?DeviceId="+android.net.Uri.encode(browser.deviceId)+"&PlaySessionId="+android.net.Uri.encode(transcode),method="DELETE")
            } catch(e:CancellationException){throw e} catch(_:Exception){ }
            val delivered = session.stop()
            if (feed !== active || viewing != null) return@launch
            if (delivered && page === current && !advance && page?.tab in listOf(0,1) && foreground &&
                dialog?.isShowing != true && operation?.isActive != true) navigate(page!!.tab)
        }
        if (advance && foreground) runTask("Finding next episode…") {
            val next = if (shuffle == null) active.nextEpisode(session.item) ?: return@runTask
                else shuffle.getOrNull(shuffle.indexOfFirst { it.id == session.item.id } + 1) ?: return@runTask
            if (!foreground || feed !== active || viewing != null || current !== page) return@runTask
            dialog?.dismiss()
            val box=felzyMenu("Up Next",listOf("Play Now","Cancel"),next.title ?: next.displayTitle) {
                if(it==0 && foreground && feed===active && current===page)openVideo(active,next,false,shuffle=shuffle)
            }
            dialog=box
            countdown = scope.launch {
                for (seconds in prefs.getInt("countdown",8).coerceIn(3,30) downTo 1) {
                    if (!box.isShowing || !foreground) return@launch
                    box.window?.decorView?.findViewWithTag<TextView>("felzy-message")?.text=(next.title ?: next.displayTitle) + "\nPlaying in " + seconds + "s"
                    delay(1000)
                }
                if (box.isShowing && foreground && feed === active && current === page) {
                    box.dismiss()
                    openVideo(active,next,false,shuffle=shuffle)
                }
            }
            box.setOnDismissListener { countdown?.cancel() }
        }
    }

    // App-private originals. Only a completed atomic rename makes a title playable.
    private var castScope:CoroutineScope?=null
    private var castDialog:Dialog?=null
    private val receivers by lazy {
        CastPeers(AndroidSecretStore(host,"felzy-cast","com.timstephens24.felzy.cast"),CastPeers.RECEIVERS)
    }
    private var castSender:CastSender?=null
    private var castWatch:Job?=null
    private fun resetCast() {
        castWatch?.cancel()
        castDialog?.dismiss()
        castSender?.disconnect()
        castSender=null
        castScope?.cancel()
        castScope=null
    }

    private fun confirmCast(page:LivePage,card:LiveCard,sender:CastSender,start:Long?) {
        val active=feed ?: return
        val target=sender.state.value.target ?: return
        castWatch?.cancel()
        castDialog=felzyMenu("Share Server Access?",listOf("Cancel","Play"),
            "Allow "+target.name+" to play "+card.title+" using this server account?") { choice ->
            if(choice==1 && foreground && current===page && feed===active && castSender===sender &&
                sender.state.value.target?.id==target.id &&
                sender.state.value.casting) {
                if(sender.cast(active.account.server,CastItem.Video(card.mediaId,start))) {
                    castVideo(page,page.cards.indexOf(card).takeIf { it>=0 })
                } else android.widget.Toast.makeText(host,"Cast unavailable",android.widget.Toast.LENGTH_LONG).show()
            }
        }
    }

    fun castVideo(page:LivePage,index:Int?=null) {
        val active=feed ?: return
        val card=index?.let { page.cards.getOrNull(it) ?: return }
        if(current!==page || card!=null && card.kind !in listOf("episode","movie"))return
        val account=active.account
        val sender=castSender ?: run {
            val session=CoroutineScope(scope.coroutineContext+SupervisorJob(scope.coroutineContext[Job]))
            castScope=session
            val selector=SelectorManager(Dispatchers.IO)
            session.coroutineContext[Job]?.invokeOnCompletion { selector.close() }
            CastSender(session,{ peer(android.os.Build.MODEL) },
                receivers,NsdCastDiscovery(host.applicationContext),
                { address,port -> connectCast(selector,session,address,port) },
                object:CastSource {
                    override fun current():Pair<String,CastItem>?=null
                    override fun stopLocal()=Unit
                    override fun artworkUrl(serverId:String,thumb:String):String?=null
                    override fun access(serverId:String):ServerAccess? {
                        if(feed!==active || serverId!=account.server)return null
                        account.browser?.let { c ->
                            val urls=c.baseUrls.filter { it.startsWith("https://") }
                            if(urls.isEmpty())return null
                            return ServerAccess(c.kind,c.serverMachineId,c.serverName,urls,c.accessToken,c.userId,c.userName,c.deviceId)
                        }
                        val client=active.plex ?: return null
                        val token=client.config.token ?: return null
                        return ServerAccess(BackendKind.PLEX,serverId,client.serverName.orEmpty(),listOf(client.baseUrl),token)
                    }
                }).also { castSender=it }
        }
        castWatch?.cancel()
        sender.dismissNotice()
        if(!sender.state.value.casting)sender.openPicker()
        castWatch=scope.launch {
            trustedSenders.load()
            var last=""
            var focusedReceiver:String?=null
            var keepClose=false
            sender.state.collect { s ->
                if(!foreground || feed!==active || current!==page)return@collect
                val picker=s.picker
                val rows=mutableListOf<Pair<String,()->Unit>>()
                val transport=mutableSetOf<Int>()
                val title=when {
                    s.casting -> {
                        if(card!=null) rows.add("Play on Receiver" to {
                            confirmCast(page,card,sender,null)
                        })
                        if(mobile) rows.add("This device" to { resetCast() })
                        transport.add(rows.size)
                        transport.add(rows.size+1)
                        rows.add("Play / Pause" to { sender.togglePause() })
                        rows.add("Stop Playback" to { sender.stop() })
                        rows.add("Disconnect" to { resetCast() })
                        s.target?.let { target ->
                            rows.add("Forget Receiver" to {
                                castWatch?.cancel()
                                castDialog=felzyMenu("Forget "+target.name+"?",listOf("Cancel","Forget"),
                                    "Disconnect and remove the pairing from this device. Pair again to cast next time.") { choice ->
                                    if(choice==1) {
                                        if(castSender===sender && sender.state.value.target?.id==target.id) {
                                            resetCast()
                                            scope.launch {
                                                try { receivers.forget(target.id) }
                                                catch(e:CancellationException) { throw e }
                                                catch(_:Exception) {
                                                    android.widget.Toast.makeText(host,"Could not remove pairing",android.widget.Toast.LENGTH_LONG).show()
                                                }
                                            }
                                        }
                                    }
                                }
                            })
                        }
                        "Cast · "+s.target?.name
                    }
                    picker?.pairing!=null -> "Confirm on "+picker.pairing!!.deviceName+" · "+picker.pairing!!.code
                    s.notice!=null -> s.notice!!.message
                    else -> {
                        if(mobile) rows.add("This device" to { resetCast() })
                        picker?.devices?.forEach { row ->
                            rows.add(row.device.name+" · "+row.device.platform to { sender.choose(row.device.id) })
                        }
                        val heading=if(rows.isEmpty()) "Searching for Felzy Receivers…" else "Cast to Device"
                        if(trustedSenders.peers.value.isNotEmpty()) {
                            rows.add("Forget Paired Senders" to {
                                castWatch?.cancel()
                                sender.closePicker()
                                castDialog=felzyMenu("Forget All Paired Senders?",listOf("Cancel","Forget"),
                                    "Other devices will need approval to cast here again.") { choice ->
                                    if(choice==1)scope.launch {
                                        accepting.value=false
                                        try {
                                            trustedSenders.load().forEach { trustedSenders.forget(it.device.id) }
                                        } finally { refreshCasting() }
                                    }
                                }
                            })
                        }
                        heading
                    }
                }
                val isPicker=!mobile && !s.casting && s.notice==null && picker?.pairing==null
                val ids=if(isPicker)
                    picker?.devices.orEmpty().map { it.device.id.toString() } else emptyList()
                val signature=title+rows.map { it.first }+picker?.devices?.map { it.device.id }
                if(last==signature && castDialog?.isShowing==true)return@collect
                // Discovery can reorder or remove a receiver while the remote is moving.
                // Keep focus on its identity or Close, never a different device at that index.
                val initial=when {
                    !isPicker -> { focusedReceiver=null; keepClose=false; 0 }
                    keepClose -> rows.size
                    focusedReceiver==null -> 0
                    else -> ids.indexOfFirst { it==focusedReceiver }.takeIf { it>=0 } ?: rows.size
                }
                last=signature
                castDialog?.dismiss()
                val leave={ castWatch?.cancel();sender.closePicker() }
                castDialog=felzyMenu(title,rows.map { it.first }+"Close",cancel=leave,initialRow=initial,keepOpen=transport,
                    rowFocused={ index ->
                        if(isPicker && ids.isNotEmpty()) {
                            focusedReceiver=ids.getOrNull(index)
                            keepClose=index==rows.size
                        }
                    }) { i ->
                    if(i==rows.size) leave() else {
                        if(s.casting && i !in transport)castWatch?.cancel()
                        rows[i].second()
                    }
                }
            }
        }
    }

    private var transfer: Job? = null
    private var transferScope = ""
    private var transferStatus = ""
    private fun localPositionKey(file: java.io.File) =
        "download-position-${file.parentFile!!.name}-${file.nameWithoutExtension}"

    private inner class LocalPlayback(file: java.io.File, val onReturn: (() -> Unit)?) {
        private val key = localPositionKey(file)
        var duration = 0
        var seconds = prefs.getInt(key, 0)
        var saved = seconds
            private set
        fun save(completed:Boolean=false) {
            if (saved == seconds && !completed) return
            val offset = if (seconds == 0) duration else seconds
            val remove=completed && duration>0 && JSONObject(prefs.getString("preferences","{}") ?: "{}").optBoolean("removeWatched")
            prefs.edit().putInt(key, seconds).putBoolean("completed-$key",remove)
                .putString("pending-$key", "$offset:${System.currentTimeMillis()}").apply()
            saved = seconds
        }
    }
    private var localPlayback: LocalPlayback? = null

    private fun playDownload(file: java.io.File, title: String, onReturn: (() -> Unit)? = null) {
        if (!playerIdle()) return
        val local = LocalPlayback(file, onReturn)
        localPlayback = local
        val offset = local.seconds * 1000L
        play(PlaySource(title, file.absolutePath, emptyList(), offset), offset > 0)
    }

    // Keep previously saved titles visible when the destination changes. Never
    // accept an arbitrary path from settings or expose another profile's folder.
    private fun downloadDirs(owner:String=layoutScope) = listOfNotNull(
        java.io.File(host.noBackupFilesDir,"originals/$owner"),
        host.getExternalFilesDir(null)?.let { java.io.File(it,"originals/$owner") }
    )
    private fun originalFile(id:String,owner:String=layoutScope) =
        downloadDirs(owner).map { java.io.File(it,"$id.media") }.firstOrNull { it.isFile }
    private fun savedVideos(owner:String=layoutScope) =
        downloadDirs(owner).flatMap { it.listFiles().orEmpty().asList() }.filter { file ->
            file.name.matches(Regex("[0-9a-f-]{36}[.]media")) && file.isFile &&
                java.io.File(file.parentFile,file.nameWithoutExtension+".title").isFile
        }.distinctBy { it.name }
    private fun localKey(id:String) = java.util.UUID.nameUUIDFromBytes(id.toByteArray()).toString()
    fun localState(): JSONObject {
        val entries=JSONArray()
        savedVideos().forEach { file ->
            val dir=file.parentFile
            val key=file.nameWithoutExtension
            val title=runCatching { java.io.File(dir,"$key.title").readText() }.getOrNull()
            if(title!=null) entries.put(JSONObject().put("key",key).put("title",title))
        }
        return JSONObject().put("entries",entries).put("busy",transfer?.isActive==true)
            .put("status",if(transferScope==layoutScope) transferStatus else "")
    }
    var revokeExternal:()->Unit = {}
    fun externalVideo(page:LivePage,index:Int,restart:Boolean,open:(PlaySource,String,Long?,(com.timstephens24.felzy.playback.players.ExternalPlaybackResult)->Unit)->Unit){
        val active=feed ?: return
        val card=page.card(index) ?: return
        if(page!==current || card.kind !in listOf("movie","episode"))return
        scope.launch {
            try {
                val choice=JSONObject(prefs.getString("preferences","{}") ?: "{}").optString("externalPlayer")
                val video=active.resolve(card.item)
                video.resumeMs = if (restart) 0L else checkpoint(card)
                if(active===feed && page===current && foreground) {
                    val key = resumeKey(card.item.id)
                    open(video, choice, card.item.durationMs) { result ->
                        if (active === feed && !result.error && key == resumeKey(card.item.id)) {
                            val position = if (result.completed) 0L else result.positionMs
                            if (position != null && position in 0..(card.item.durationMs ?: Long.MAX_VALUE))
                                prefs.edit().putLong(key,position).putLong("$key-time",System.currentTimeMillis()).apply()
                            val duration = card.item.durationMs ?: result.durationMs
                            val stoppedAt = if (result.completed) duration else result.positionMs
                            if (stoppedAt != null && stoppedAt in 1..(duration ?: Long.MAX_VALUE)) scope.launch {
                                if (active !== feed) return@launch
                                try {
                                    if (active.plex == null) active.externalStop(card.item, stoppedAt, duration)
                                    else com.timstephens24.felzy.playback.report.reportExternalPlayback(
                                        result, card.item, active.plex, com.timstephens24.felzy.servers.WatchStateNotifier(),
                                        com.timstephens24.felzy.servers.TrackerWatchMarks { item, _, watched ->
                                            if (active === feed) history(active, item, watched)
                                        }, scope, isLaunchCurrent = { active === feed && key == resumeKey(card.item.id) })
                                } catch (e: CancellationException) { throw e }
                                catch (_: Exception) { /* Keep the local checkpoint when reporting fails. */ }
                            }
                        }
                    }
                }
            }catch(e:CancellationException){throw e}
            catch(_:Exception){
                revokeExternal()
                if(foreground)android.widget.Toast.makeText(host,"External video player unavailable",android.widget.Toast.LENGTH_LONG).show()
            }
        }
    }

    fun localAction(page:LivePage, action:String, refresh:()->Unit) {
        val active=feed ?: return
        if(page!==current)return
        val arg=action.substringAfterLast(':')
        if(action=="local:cancel" && layoutScope==transferScope) { transfer?.cancel();return }
        if(action.startsWith("local:play:") || action.startsWith("local:delete:")) {
            if(!arg.matches(Regex("[0-9a-f-]{36}")))return
            val file=originalFile(arg) ?: return
            val label=java.io.File(file.parentFile,"$arg.title")
            if(action.startsWith("local:delete:")) {
                if(file.delete()) {
                    label.delete()
                    prefs.edit().remove(localPositionKey(file)).apply()
                }
                transferStatus=""
                refresh()
            } else if(file.isFile && label.isFile) {
                playDownload(file,label.readText())
            }
            return
        }
        if(!action.startsWith("local:save:") || transfer?.isActive==true)return
        val selected=page.cards.getOrNull(arg.toIntOrNull() ?: return) ?: return
        if(selected.kind !in listOf("movie","episode","show"))return
        val settings=JSONObject(prefs.getString("preferences","{}") ?: "{}")
        val storage=settings.optString("offlineStorage")
        transferScope=layoutScope
        transferStatus="Downloading"
        transfer=scope.launch {
            try {
                val cards=if(selected.kind=="show") {
                    val order=if(settings.optString("specialsOrder")=="Air date") SpecialsOrdering.AIR_DATE else SpecialsOrdering.SPECIALS_LAST
                    val episodes=active.seriesEpisodes(selected.mediaId).orEmpty().filter {
                        it.isEpisode && (settings.optBoolean("includeSpecials",true) || (it.parentIndex ?: 0)>0)
                    }.distinctBy { it.id }
                    sortEpisodesByWatchOrder(episodes,order).map { it.card("Downloads") }
                } else listOf(selected)
                check(cards.isNotEmpty())
                for((index,card) in cards.withIndex()) {
                    ensureActive()
                    check(active===feed && transferScope==layoutScope)
                    transferStatus="Downloading ${index+1} of ${cards.size}"
                    val key=localKey(card.mediaId)
                    val dir=originalFile(key)?.parentFile ?: downloadDirs().getOrNull(if(storage=="External app storage") 1 else 0)
                        ?: throw java.io.IOException("storage")
                    val target=java.io.File(dir,"$key.media")
                    val part=java.io.File(dir,"$key.part")
                    try {
                        if(!target.exists()) {
                            val wifiOnly=JSONObject(prefs.getString("preferences","{}") ?: "{}").optBoolean("wifiOnly")
                            val network=if(wifiOnly)connectivity.activeNetwork?.takeIf {
                                connectivity.getNetworkCapabilities(it)?.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI)==true
                            } ?: throw java.io.IOException("wifi") else null
                            val url=requireNotNull(active.resolve(card.item).url)
                            withContext(Dispatchers.IO) {
                                check(dir.mkdirs() || dir.isDirectory)
                                val endpoint=URI(url).toURL()
                                val connection=(network?.openConnection(endpoint) ?: endpoint.openConnection()) as javax.net.ssl.HttpsURLConnection
                                try {
                                    connection.instanceFollowRedirects=false
                                    connection.connectTimeout=15000
                                    connection.readTimeout=30000
                                    check(connection.responseCode==200)
                                    val bytes=connection.contentLengthLong
                                    check(bytes>0 && !connection.contentType.orEmpty().contains("text",true))
                                    val reserve=256L*1024*1024
                                    part.delete()
                                    if(dir.usableSpace-reserve<bytes)throw java.io.IOException("space")
                                    connection.inputStream.use { input ->
                                        part.outputStream().use { output ->
                                            val buffer=ByteArray(131072)
                                            var total=0L
                                            while(true) {
                                                currentCoroutineContext().ensureActive()
                                                val n=input.read(buffer)
                                                if(n<0)break
                                                if(total%(8*1024*1024)<n && dir.usableSpace<reserve)throw java.io.IOException("space")
                                                total+=n
                                                check(total<=bytes)
                                                output.write(buffer,0,n)
                                            }
                                            check(total==bytes)
                                        }
                                    }
                                } finally { connection.disconnect() }
                            }
                            ensureActive()
                            check(active===feed && transferScope==layoutScope)
                            java.io.File(dir,"$key.title").writeText(card.title)
                            check(part.renameTo(target))
                            prefs.edit().putString(offlineKey(active.account),transferScope).apply()
                        }
                        prefs.edit().putString("item-"+localPositionKey(target), card.mediaId).apply()
                    } finally { part.delete() }
                }
                transferStatus="Saved"
            } catch(e:CancellationException) { transferStatus="Canceled";throw e }
            catch(e:Exception) { transferStatus=if(e.message=="storage") "External storage unavailable" else if(e.message=="space") "Low Disk Space" else if(e.message=="wifi") "Wi-Fi Required" else "Download Failed" }
            finally { transfer=null;refresh() }
        }
        refresh()
    }

    private var serviceJob: Job? = null
    private var serviceOwner = ""
    private var services: com.timstephens24.felzy.trackers.ClientServices? = null
    @Volatile var serviceView: JSONObject? = null
        private set

    private fun serviceClient(owner: String): com.timstephens24.felzy.trackers.ClientServices {
        if (services == null || serviceOwner != owner) {
            val store = AndroidSecretStore(host)
            fun scoped(scope: String):com.timstephens24.felzy.secrets.SecretStore {
                val root="integrations.$scope."
                return object : com.timstephens24.felzy.secrets.SecretStore {
                    override suspend fun get(key: String) = store.get(root + key)
                    override suspend fun put(key: String, value: ByteArray) = store.put(root + key, value)
                    override suspend fun delete(key: String) = store.delete(root + key)
                    override suspend fun deleteAll(prefix: String) = store.deleteAll(root + prefix)
                }
            }
            val selected=feed?.account
            val provider=selected?.browser?.dialect?.productName ?: "Plex"
            val member=selected?.browser?.userId ?: profile.orEmpty()
            val group=vault.connectionGroup(provider,member,owner)
            val local=scoped(owner)
            val secrets=if(group==owner) local else {
                val previous=mutableSetOf(owner)
                for(name in vault.stored()){
                    val account=runCatching { vault.read(name) }.getOrNull() ?: continue
                    val id=offlineScope(account) ?: continue
                    val user=account.browser?.userId ?: host.getSharedPreferences("felzy-portrait",0).let {
                        if(it.getString("owner",null)==portraitOwner(account))it.getString("name",null) else null
                    } ?: continue
                    if(vault.connectionGroup(name,user,id)==group)previous.add(id)
                }
                com.timstephens24.felzy.trackers.ProfileConnections(local,scoped(group),previous.map(::scoped))
            }
            services = com.timstephens24.felzy.trackers.ClientServices(backend.http, appVersion, secrets)
            serviceOwner = owner
        }
        return services!!
    }

    private fun history(active: Feed, item: MediaItem, watched: Boolean, manual:Boolean=false, playback:String?=null, percent:Double=0.0) {
        if (!item.isMovie && !item.isEpisode) return
        val owner = layoutScope
        scope.launch {
            try {
                if (active !== feed || owner != layoutScope) return@launch
                val client = serviceClient(owner)
                if (!client.sharesHistory()) return@launch
                val key = (if (item.isEpisode) item.grandparentId else item.id) ?: return@launch
                if (!key.matches(Regex("[A-Za-z0-9_-]+"))) return@launch
                val event = JSONObject().put("watched", watched).put("manual",manual).put("server",currentServerKey)
                if(playback!=null) event.put("playback",playback).put("percent",percent.coerceIn(0.0,100.0))
                event.put("library",item.libraryId ?: active.stampLibrary(item).libraryId)
                if (item.isEpisode) {
                    event.put("season", item.parentIndex ?: return@launch)
                    event.put("episode", item.index ?: return@launch)
                }
                val plex = active.plex
                if (plex != null) {
                    val ids = plex.fetchExternalIds(key)
                    event.put("providers", JSONObject().put("Imdb", ids.imdb)
                        .put("Tmdb", ids.tmdb?.toString()).put("Tvdb", ids.tvdb?.toString()))
                } else {
                    val user = active.account.browser?.userId ?: return@launch
                    val row = directoryRequest(active.account, "/Users/$user/Items/$key?Fields=ProviderIds") as JSONObject
                    event.put("providers", row.optJSONObject("ProviderIds") ?: return@launch)
                }
                if (active === feed && owner == layoutScope) client.handle("history:$event") {}
            } catch (cancel: CancellationException) { throw cancel }
            catch (_: Exception) { /* History is independent of playback. */ }
        }
    }

    fun serviceAction(request: String, refresh: () -> Unit) {
        val owner = layoutScope
        val ticket = request.substringBefore(':')
        val command = request.substringAfter(':')
        val previous = serviceJob
        previous?.cancel()
        serviceJob = scope.launch {
            previous?.join()
            if (command == "cancel" || layoutScope != owner) return@launch
            fun publishService(view: JSONObject) {
                if (layoutScope != owner || !isActive) return
                if (command.startsWith("connect:seerr:")) {
                    val step = when {
                        view.has("seerrStep") -> view.optString("seerrStep").takeIf { it in setOf(
                            "startup","address","probe","auth","plexCode","plexApproval","plexExchange","save"
                        ) } ?: "failed"
                        view.has("qr") || view.has("code") -> "waiting"
                        view.optJSONObject("states")?.optString("seerr") == "connected" -> "connected"
                        else -> "unconfirmed"
                    }
                    android.util.Log.i("FelzyServices","Seerr sign-in $step")
                }
                if (command == "connect:mal") {
                    val step = when {
                        view.has("qr") -> "waiting"
                        view.optJSONObject("states")?.optString("mal") == "connected" -> "connected"
                        else -> "unconfirmed"
                    }
                    android.util.Log.i("FelzyServices","MyAnimeList approval $step")
                }
                serviceView = view.put("ticket",ticket)
                refresh()
            }
            try {
                serviceClient(owner).handle(command) { publishService(JSONObject(it.toString())) }
            } catch (cancel: CancellationException) {
                if (!isActive) throw cancel
                publishService(JSONObject().put("failed",true))
            } catch (failure: Exception) {
                if (command == "connect:mal") android.util.Log.i("FelzyServices","MyAnimeList failure "+failure.javaClass.simpleName)
                publishService(JSONObject().put("failed",true))
            }
        }
    }

    fun close() {
        releaseHome()
        revokeExternal()
        downloadNetwork?.let { connectivity.unregisterNetworkCallback(it) }
        approval?.dismiss()
        resetCast()
        stopLive()
        artwork.reset(null)
        scope.cancel()
        dialog?.dismiss()
        feed?.close?.invoke()
        backend.close()
    }

    @Volatile var accessPage:String? = null
        private set
    private var accessId=0
    private var choosingServer=false
    private var accessPick:((Int)->Unit)?=null
    private var secured=false
    private fun access(kind:String,title:String="",labels:List<String> = emptyList(),code:String="",selectServer:Boolean=false,pick:((Int)->Unit)?=null) {
        if(!secured && host.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE == 0) {
            host.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
            secured=true
        }
        choosingServer=selectServer
        accessPick=pick
        accessPage=JSONObject().put("kind",kind).put("title",title).put("items",JSONArray(labels))
            .put("detail",if(title.startsWith("Jellyfin Quick Connect")) "Approve this code on a signed-in Jellyfin device." else "")
            .put("code",code).put("id",++accessId).toString()
        repaint()
    }
    private fun hideAccess() {
        accessPage=null
        accessPick=null
        if(secured)host.window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
        secured=false
        repaint()
    }
    fun accessAction(id:Int,index:Int) {
        if(id!=accessId || accessPage==null)return
        val pick=accessPick
        if(index<0)operation?.cancel()
        if(index>=0 && choosingServer && pick!=null) {
            pick(index)
            return
        }
        hideAccess()
        if(index>=0)pick?.invoke(index)
    }
    fun firstService(index:Int) {
        when(index) {
            0 -> link()
            1 -> credentials(MediaBrowserDialect.JELLYFIN)
            2 -> credentials(MediaBrowserDialect.EMBY)
        }
    }
    private fun runTask(message: String, retry: (() -> Unit)? = null, panel:Boolean=false, inlineWait:Boolean=false, loginForm:Boolean=false, block: suspend () -> Unit) {
        operation?.cancel()
        operation = scope.launch {
            var busy:Dialog? = null
            val delayed = if(panel) {
                access("busy",message)
                null
            } else {
                dialog?.dismiss()
                if (inlineWait) null else launch {
                    // Keep the current shelf visible. Only slow requests need a cancel dialog.
                    if (!mobile) delay(1800)
                    busy = felzyMenu(if (mobile) message else "Still working",listOf("Cancel"),
                        cancel={operation?.cancel()}) { operation?.cancel() }.also { dialog=it }
                }
            }
            try {
                block()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val reason = when (e) {
                    is MediaServerAuthException -> "Access denied. Check your credentials or sign in again."
                    is ConnectFailure -> e.reason
                    is WrongServer -> "This server uses a different service. Check Jellyfin or Emby and the port."
                    is IllegalArgumentException -> "Check the server address, port and username."
                    is UnsupportedStream -> "This stream is unavailable. Choose a different version or check playback settings."
                    is com.timstephens24.felzy.backend.PlaybackException -> "No playable version found."
                    is Expired -> "The Plex code expired. Start linking again."
                    is NoServers -> "No available servers found for this user."
                    else -> "Could not connect. Check the server address, port and network."
                }
                if(panel) access(if(loginForm) "loginError" else "error",reason) { retry?.invoke() ?: runTask(message,panel=true,block=block) }
                else dialog=felzyMenu("Could Not Complete Request",listOf("Retry","Accounts","Cancel"),reason) { index ->
                    when(index) {
                        0 -> retry?.invoke() ?: runTask(message,block=block)
                        1 -> menu()
                    }
                }
            } finally {
                delayed?.cancel()
                busy?.dismiss()
                if(panel && isActive && accessPage!=null && accessPick==null)hideAccess()
            }
        }
    }

    // Only use the previous installation's preferences, never any other app's data.
    private fun restoreDeviceSettings(db: android.database.sqlite.SQLiteDatabase) {
        if (prefs.getBoolean("device-settings-v4", false)) return
        val keys = PreviousSettings.keys.toTypedArray()
        val rows = mutableMapOf<String, String>()
        db.rawQuery("SELECT setting_key,value_json FROM device_setting WHERE setting_key IN (" +
            keys.joinToString(",") { "?" } + ")", keys).use { cursor ->
            while (cursor.moveToNext()) rows[cursor.getString(0)] = cursor.getString(1)
        }
        val current = kotlinx.serialization.json.Json.parseToJsonElement(prefs.getString("preferences","{}") ?: "{}")
            as? kotlinx.serialization.json.JsonObject ?: return
        val data = JSONObject(PreviousSettings.merge(rows,current).toString())
        val edit = prefs.edit().putBoolean("device-settings-v4",true).putBoolean("device-settings-v3",true).putBoolean("device-settings-v2",true)
        if (data.length() > 0) edit.putString("preferences",data.toString())
        if (data.has("autoplay") && !prefs.contains("autoplay")) edit.putBoolean("autoplay",data.getBoolean("autoplay"))
        if (data.has("countdown") && !prefs.contains("countdown")) edit.putInt("countdown",data.getInt("countdown"))
        edit.apply()
    }

    private fun restoreLibrarySettings(db: android.database.sqlite.SQLiteDatabase, connection: String,
                                       user: String, account: Account, display: String) {
        if (user.isBlank() || display.isBlank()) return
        val active = db.rawQuery("SELECT value_json FROM device_setting WHERE setting_key='active_app_profile_id'",null)
            .use { if (it.moveToFirst()) kotlinx.serialization.json.Json.parseToJsonElement(it.getString(0)).jsonPrimitive.content else null }
        val scope = when {
            active == null || active == "null" -> null
            active == "plex-home-$connection-$user" && account.browser == null -> user
            active.startsWith("local-") -> {
                val matches = db.rawQuery("SELECT 1 FROM profile_connections WHERE profile_id=? AND connection_id=? AND user_identifier=?",
                    arrayOf(active,connection,user)).use { it.moveToFirst() }
                if (!matches) return
                active
            }
            else -> return
        }
        fun read(key: String): List<String> {
            val scoped = scope?.let {
                db.rawQuery("SELECT value_json FROM profile_setting WHERE profile_scope=? AND setting_key=?",arrayOf(it,key))
                    .use { c -> if(c.moveToFirst()) c.getString(0) else null }
            }
            val raw = scoped ?: db.rawQuery("SELECT value_json FROM device_setting WHERE setting_key=?",arrayOf(key))
                .use { if(it.moveToFirst()) it.getString(0) else null }
            return PreviousSettings.libraries(raw, account.browser?.serverMachineId ?: account.server)
        }
        val layoutId = java.util.UUID.nameUUIDFromBytes(homeKey(account,display).toByteArray()).toString()
        val hidden = read("hidden_libraries")
        val order = read("library_order")
        val edit = prefs.edit()
        if (hidden.isNotEmpty() && !prefs.contains("sidebar-$layoutId"))
            edit.putStringSet("sidebar-$layoutId",hidden.toSet())
        val key = libraryOrderKey(account)
        if (order.isNotEmpty() && !prefs.contains(key)) edit.putString(key,org.json.JSONArray(order).toString())
        edit.apply()
    }

    private fun libraryOrderKey(account: Account) = "library-order-" + account.server + "-" + portraitOwner(account)

    private fun applyLibraryOrder(active: Feed) {
        val raw = prefs.getString(libraryOrderKey(active.account),null) ?: return
        val order = runCatching { org.json.JSONArray(raw) }.getOrNull() ?: return
        val positions = (0 until order.length()).associateBy { order.optString(it) }
        active.libraries = active.libraries.sortedBy { positions[it.id] ?: Int.MAX_VALUE }
    }

    private fun previousProfiles():List<UpgradeProfile> {
        val file=host.getDatabasePath(com.timstephens24.felzy.data.DATABASE_FILE_NAME)
        if(!file.isFile)return emptyList()
        return android.database.sqlite.SQLiteDatabase.openDatabase(file.path,null,
            android.database.sqlite.SQLiteDatabase.OPEN_READONLY).use { db ->
            db.rawQuery("SELECT id,display_name,config_json FROM profiles WHERE kind='local' ORDER BY last_used_at DESC",null).use { rows ->
                buildList {
                    while(rows.moveToNext()) {
                        val config=JSONObject(rows.getString(2))
                        if(!config.isNull("pinHash") && config.optString("pinHash").isNotEmpty())
                            add(UpgradeProfile(rows.getString(0),rows.getString(1),config.getString("pinHash")))
                    }
                }
            }
        }
    }

    private fun unlockPrevious(profile:UpgradeProfile, failed:Boolean=false, after:LauncherLink?=null) {
        val input=field("Profile PIN",true)
        fun recover() {
            access("choices","Sign in again to access your server. Your old profile stays locked.",
                listOf("Sign In","Try PIN Again")) { if(it==0)menu() else unlockPrevious(profile, after=after) }
        }
        dialog=felzyMenu(profile.name,listOf("Unlock","Forgot PIN?","Cancel"),
            if(failed)"Incorrect PIN. Try again." else "Enter your previous Felzy profile PIN.",
            input=input,cancel={input.text.clear()}) { choice ->
            val ok=choice==0 && profile.unlocks(input.text.toString())
            input.text.clear()
            when {
                choice==1 -> recover()
                choice!=0 -> menu()
                !ok -> unlockPrevious(profile,true,after)
                else -> {
                    vault=AccountVault(host,profile.id)
                    pendingLink=after
                    restoreSession(profile)
                }
            }
        }.also { it.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE) }
    }

    private suspend fun previousAccounts(profile:UpgradeProfile?):List<Account> = withContext(Dispatchers.IO) {
        val path=host.getDatabasePath(com.timstephens24.felzy.data.DATABASE_FILE_NAME)
        if(!path.isFile)return@withContext emptyList()
        val old=AndroidSecretStore(host)
        val imported=linkedMapOf<String,Account>()
        val bindings=linkedMapOf<String,String>()
        val db=android.database.sqlite.SQLiteDatabase.openDatabase(path.path,null,
            android.database.sqlite.SQLiteDatabase.OPEN_READONLY or android.database.sqlite.SQLiteDatabase.NO_LOCALIZED_COLLATORS)
        db.use {
            if(profile!=null) {
                db.rawQuery("SELECT connection_id,user_identifier FROM profile_connections WHERE profile_id=? ORDER BY is_default DESC,last_used_at DESC",
                    arrayOf(profile.id)).use { rows ->
                    while(rows.moveToNext())bindings[rows.getString(0)]=rows.getString(1)
                }
            }
            val versioned=db.rawQuery("PRAGMA table_info(connections)",null).use { columns ->
                var found=false
                while(columns.moveToNext())if(columns.getString(1)=="secret_version")found=true
                found
            }
            val version=if(versioned)"secret_version" else "NULL"
            db.rawQuery("SELECT id,kind,config_json,$version FROM connections ORDER BY last_authenticated_at DESC,created_at DESC",null).use { rows ->
                while(rows.moveToNext()) {
                    try {
                        val id=rows.getString(0)
                        if(profile!=null && id !in bindings)continue
                        val kind=rows.getString(1)
                        val config=JSONObject(rows.getString(2))
                        val suffix=rows.getString(3)?.let { ".v$it" }.orEmpty()
                        val bytes=old.readForMigration("connection.$id$suffix.token") ?: continue
                        val token=try { bytes.decodeToString() } finally { bytes.fill(0) }
                        if(token.isBlank())continue
                        if(kind=="plex") {
                            val servers=config.optJSONArray("servers")
                            val selected=servers?.optJSONObject(0)
                            val user=config.optJSONObject("activeProfile")
                            if(user?.optBoolean("protected")==true)continue
                            val info=backend.plex.getUserInfo(token)
                            val uuid=info["uuid"]?.jsonPrimitive?.content ?: continue
                            val expected=user?.optString("uuid").orEmpty().ifBlank { id.removePrefix("plex.") }
                            if(expected!=uuid || (profile!=null && bindings[id]!=uuid))continue
                            val members=backend.plex.getHomeUsers(token).users
                            if(members.none { it.uuid==uuid && !it.protected })continue
                            val available=backend.plex.fetchServers(token)
                            val preferred=selected?.optString("clientIdentifier").orEmpty()
                            val server=(if(preferred.isEmpty())available.firstOrNull()
                                else available.firstOrNull { it.clientIdentifier==preferred }) ?: continue
                            val restored=Account(token,server.clientIdentifier,server.name)
                            imported[id]=restored
                            val name=(info["title"] ?: info["username"])?.jsonPrimitive?.content.orEmpty()
                            restoreLibrarySettings(db,id,uuid,restored,name)
                        } else if(kind=="jellyfin" || kind=="emby") {
                            val dialect=if(kind=="emby")MediaBrowserDialect.EMBY else MediaBrowserDialect.JELLYFIN
                            val json=kotlinx.serialization.json.Json.parseToJsonElement(config.put("accessToken",token).toString())
                            val browser=com.timstephens24.felzy.jellyfin.JellyfinConnection.fromConfigJson(id,json as kotlinx.serialization.json.JsonObject,0L,dialect=dialect)
                            if(profile!=null && bindings[id]!=browser.userId)continue
                            if(browser.userId.isBlank() || !mediaEndpoint(browser.baseUrl))continue
                            val candidate=Account(token,browser.id,browser.serverName,browser)
                            val identity=directoryRequest(candidate,"/Users/"+android.net.Uri.encode(browser.userId)) as JSONObject
                            if(identity.optString("Id")==browser.userId) {
                                imported[id]=candidate
                                restoreLibrarySettings(db,id,browser.userId,candidate,browser.userId)
                            }
                        }
                    } catch(e:CancellationException) { throw e }
                    catch(_:Exception) { /* Leave unreadable or expired credentials untouched. */ }
                }
            }
        }
        if(profile!=null) bindings.keys.mapNotNull { imported[it] } else imported.values.toList()
    }

    private var pendingLink: LauncherLink? = null

    private suspend fun profileMembers(account: Account): List<Member> = when (account.browser?.dialect?.productName ?: "Plex") {
        "Plex" -> backend.plex.getHomeUsers(account.token).users.map {
            Member(it.displayName ?: "Profile", it.uuid, it.protected, it.thumb)
        }
        "Jellyfin" -> {
            val rows = directoryRequest(account, "/plugins/profiles/list") as JSONArray
            List(rows.length()) { rows.getJSONObject(it) }.map {
                Member(it.optString("ProfileName", it.optString("profileName")),
                    it.optString("ProfileUserId", it.optString("profileUserId")),
                    it.optBoolean("RequiresPin", it.optBoolean("requiresPin", true)))
            }.filter { it.name.isNotBlank() && it.id.isNotBlank() }
        }
        else -> emptyList()
    }

    private fun authorizeMember(member: Member, change: (String?) -> Unit) {
        if (!member.locked) return change(null)
        val pin = field("Profile PIN", true)
        dialog?.dismiss()
        dialog = felzyMenu(member.name, listOf("Continue", "Cancel"), input = pin, cancel = { pin.text.clear() }) {
            val value = pin.text.toString()
            pin.text.clear()
            if (it == 0 && value.isNotBlank()) change(value)
        }
    }

    private suspend fun switchMember(active: Feed, member: Member, pin: String?, link: LauncherLink?) {
        if (active !== feed || !foreground) return
        val account = active.account
        val browser = account.browser
        if (browser == null) {
            val token = backend.plex.switchToUser(member.id, account.token, pin)
            if (active !== feed || !foreground) return
            if (link == null) return servers(token)
            val available = backend.plex.fetchServers(token)
            val server = available.singleOrNull { it.clientIdentifier == (link.server ?: account.server) }
                ?: available.singleOrNull()?.takeIf { link.server == null } ?: throw NoServers()
            if (active !== feed || !foreground) return
            connect(Account(token, server.clientIdentifier, server.name), server, authorizedLink = link)
        } else {
            val result = directoryRequest(account, "/plugins/profiles/switch",
                JSONObject().put("ProfileId", member.id).put("Pin", pin)) as JSONObject
            val token = result.optString("ActiveProfileToken", result.optString("activeProfileToken"))
            val id = result.optString("JellyfinUserId", result.optString("jellyfinUserId"))
            require(token.isNotBlank() && id.isNotBlank())
            if (active !== feed || !foreground) return
            val next = browser.copy(userId=id,userName=member.name,accessToken=token,isAdministrator=false,primaryImageTag=null)
            connect(Account("",next.serverMachineId,next.displayName,next), authorizedLink = link)
        }
    }

    fun launchTitle(link: LauncherLink, stop: () -> Unit) {
        val active = feed
        if (active == null) {
            if (vault.read() != null && accessPick == null) pendingLink = link
            return
        }
        if (accessPage != null) return
        val ask = JSONObject(prefs.getString("preferences","{}") ?: "{}").optBoolean("ask")
        val ref = link.request.profile
        if (ref == null && ask) {
            runTask("Choose profile…") {
                val choices = profileMembers(active.account)
                if (active !== feed || !foreground) return@runTask
                if (choices.isEmpty()) throw ConnectFailure("Choose a profile before opening this link.")
                dialog = felzyMenu("Choose profile", choices.map { it.name } + "Cancel") { index ->
                    val member = choices.getOrNull(index) ?: return@felzyMenu
                    if (active !== feed || !foreground) return@felzyMenu
                    authorizeMember(member) { pin ->
                        if (active === feed && foreground) {
                            stop()
                            runTask("Switching profile…", retry = { launchTitle(link, stop) }) {
                                switchMember(active, member, pin, link)
                            }
                        }
                    }
                }
            }
            return
        }
        if (ref == null && link.request is DeepLink.Open) return
        if (ref != null) {
            if (homeVisit) return
            runTask("Checking profile…") {
                val account = active.account
                val members = profileMembers(account)
                val key = if (account.browser != null) ref else com.timstephens24.felzy.profiles.profileUserScope(ref)
                val member = matchLinkProfile(members, key, { it.id }, { it.id }, { it.name })
                    ?: throw ConnectFailure("Profile not found or ambiguous.")
                if (active !== feed || !foreground) return@runTask
                if (!member.locked && account.browser == null &&
                    backend.plex.getUserInfo(account.token)["uuid"]?.jsonPrimitive?.content == member.id) {
                    if (active === feed && foreground) { stop(); dispatchLink(active, link) }
                } else authorizeMember(member) { pin ->
                    if (active === feed && foreground) {
                        stop()
                        runTask("Switching profile…", retry = { launchTitle(link, stop) }) {
                            switchMember(active, member, pin, link)
                        }
                    }
                }
            }
            return
        }
        stop()
        dispatchLink(active, link)
    }

    private suspend fun linkAccounts(active: Feed, link: LauncherLink, includePlex: Boolean): List<Account> =
        if (homeVisit || link.request.profile != null) listOf(active.account)
        else vault.linkedAccounts(active.account, backend, includePlex)

    // Never keep an auxiliary connection after lookup. Reopen only the winning server
    // through connect(), so playback and artwork use that account's normal permissions.
    private suspend fun <T> linkMatches(active: Feed, link: LauncherLink, query: suspend (Feed) -> List<T>) =
        coroutineScope {
            val accounts = if (link.server != null) listOf(active.account) else linkAccounts(active, link, true)
            accounts.map { account ->
                async {
                    try {
                        withTimeoutOrNull(12000) {
                            val client = if (account === active.account) active else backend.open(account)
                            try { query(client).map { account to it } }
                            finally { if (client !== active) client.close() }
                        }.orEmpty()
                    } catch (e: CancellationException) { throw e }
                    catch (_: Exception) { emptyList() }
                }
            }.awaitAll().flatten()
        }

    private fun dispatchLink(active: Feed, link: LauncherLink) {
        if (feed !== active) return
        if (link.server != null && active.account.server != link.server) {
            if (link.request.profile != null || homeVisit) return
            runTask("Opening server…") {
                val saved = linkAccounts(active, link, false)
                val match = saved.singleOrNull { it.server == link.server }
                if (match != null) connect(match, authorizedLink = link)
                else {
                    val plex = saved.singleOrNull { it.browser == null } ?: throw NoServers()
                    val server = backend.plex.fetchServers(plex.token).singleOrNull { it.clientIdentifier == link.server }
                        ?: throw NoServers()
                    if (feed === active) connect(Account(plex.token, server.clientIdentifier, server.name), server, authorizedLink = link)
                }
            }
            return
        }
        when (val request = link.request) {
            is DeepLink.Open -> navigate(0)
            is DeepLink.ExternalPlayerReturn -> Unit
            is DeepLink.Play -> when (val target = request.target) {
                is PlayTarget.Item -> lookup(target.itemId, link)
                is PlayTarget.Catalog -> runTask("Finding title…") {
                    val matches = linkMatches(active, link) { backend.catalog(it, target) }
                    val (account, match) = matches.filter { it.second.kind == target.kind }
                        .maxByOrNull { it.second.lastViewedAt ?: 0L } ?: throw ConnectFailure("Title unavailable.")
                    if (active !== feed || !foreground) return@runTask
                    if (account === active.account) lookup(match.id, link)
                    else {
                        val item = PlayTarget.Item(ServerId(account.server), match.id)
                        connect(account, authorizedLink = link.copy(request = request.copy(target = item)))
                    }
                }
            }
            is DeepLink.Live -> runTask("Tuning channel…") {
                val page = current ?: return@runTask
                val options = linkMatches(active, link) { client ->
                    val tv = client.liveTv ?: return@linkMatches emptyList()
                    val dvr = if (client.plex == null) null else tv.dvr?.fetchDvrs()?.singleOrNull()
                        ?: return@linkMatches emptyList()
                    tv.fetchChannels(dvr?.lineup).map { channel -> channel to dvr?.key }
                }
                val station = request.channelLink.selectChannel(options.map { it.second.first })
                    ?: throw ConnectFailure("Channel unavailable or ambiguous.")
                val (account, channel) = options.single { it.second.first === station }
                if (active !== feed || !foreground || current !== page) return@runTask
                if (account !== active.account) {
                    connect(account, authorizedLink = link.copy(request = request.copy(serverId = ServerId(account.server))))
                } else tune(active, page, station.key, channel.second, station.callSign ?: station.title ?: station.key, request.start)
            }
        }
    }

    fun restore(link: LauncherLink? = null) {
        if (importable) {
            val callback = object : android.net.ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: android.net.Network) {
                    scope.launch { scheduleDownloadSync() }
                }
            }
            connectivity.registerDefaultNetworkCallback(callback)
            downloadNetwork = callback
            scheduleDownloadSync()
        }
        if (importable && !prefs.getBoolean("device-settings-v4",false)) {
            val file=host.getDatabasePath(com.timstephens24.felzy.data.DATABASE_FILE_NAME)
            if(file.isFile) runCatching {
                android.database.sqlite.SQLiteDatabase.openDatabase(file.path,null,
                    android.database.sqlite.SQLiteDatabase.OPEN_READONLY).use { restoreDeviceSettings(it) }
            }
        }
        if(sharedHost)startReceiver()
        if(importable && vault.needsImport) {
            val locked=runCatching { previousProfiles() }.getOrElse { menu();return }
            if(locked.isNotEmpty()) {
                val requested = link?.request?.profile
                if (requested != null) {
                    val matched = matchLinkProfile(locked, requested, { it.id }, { null }, { it.name })
                    if (matched != null) {
                        val unlocked = when (val request = link.request) {
                            is DeepLink.Open -> request.copy(profile=null)
                            is DeepLink.Live -> request.copy(profile=null)
                            is DeepLink.Play -> request.copy(profile=null)
                            is DeepLink.ExternalPlayerReturn -> return
                        }
                        unlockPrevious(matched, after=link.copy(request=unlocked))
                        return
                    }
                }
                access("choices","Unlock Previous Profile",locked.map { it.name }+"Sign In Instead") { i ->
                    locked.getOrNull(i)?.let { unlockPrevious(it) } ?: menu()
                }
                return
            }
        }
        if (link != null && !vault.needsImport) launchTitle(link) {}
        restoreSession(null)
    }

    private fun restoreSession(profile:UpgradeProfile?) {
        if(importable && vault.needsImport) {
            runTask("Restoring Accounts…",panel=true) {
                val saved=previousAccounts(profile)
                if(saved.isNotEmpty() && vault.needsImport) {
                    vault.importAccounts(saved)
                    connect(saved.first())
                } else if(feed==null) {
                    publish(null)
                    if(profile!=null)menu()
                }
            }
            return
        }
        if (vault.hasSession) {
            if (mobile) {
                restoreMobile()
                return
            }
            runTask("Opening Felzy…",retry={ chooseSavedServer() },panel=true) {
                val account=vault.read() ?: return@runTask chooseSavedServer()
                try { connect(account) }
                catch(e:CancellationException) { throw e }
                catch(_:Exception) { chooseSavedServer() }
            }
        } else if(vault.stored().isNotEmpty()) {
            chooseSavedServer()
        }
    }

    // Never enumerate other profiles' directories on the offline entry path.
    private fun offlineKey(account:Account):String {
        val id=java.security.MessageDigest.getInstance("SHA-256")
            .digest(account.encode().toByteArray()).joinToString("") { "%02x".format(it) }
        return "offline-$id"
    }
    private fun portraitOwner(account: Account) = java.security.MessageDigest.getInstance("SHA-256")
        .digest(account.token.toByteArray()).joinToString("") { "%02x".format(it) }

    private fun offlineScope(account:Account):String? {
        val saved = prefs.getString(offlineKey(account), null)
        if (saved != null) return saved.takeIf { it.matches(Regex("[0-9a-f-]{36}")) }

        // Earlier builds wrote files in the Home scope without saving its offline lookup.
        // Reconstruct only the signed-in user's directory, never a guessed or blank profile.
        val name = account.browser?.userId ?: run {
            val cache = host.getSharedPreferences("felzy-portrait", 0)
            if (cache.getString("owner", null) != portraitOwner(account)) return null
            cache.getString("name", null) ?: return null
        }
        if (name.isBlank()) return null
        return java.util.UUID.nameUUIDFromBytes(homeKey(account, name).toByteArray()).toString()
    }
    private val connectivity by lazy { requireNotNull(host.getSystemService(android.net.ConnectivityManager::class.java)) }
    private var downloadNetwork: android.net.ConnectivityManager.NetworkCallback? = null
    private var syncingDownloads: Job? = null
    private var syncRequested = false

    private fun scheduleDownloadSync() {
        if (downloadNetwork == null || connectivity.activeNetwork == null) return
        if (syncingDownloads?.isActive == true) {
            syncRequested = true
            return
        }
        syncingDownloads = scope.launch {
            var retry = 15L
            do {
                syncRequested = false
                val pending = prefs.all.filterKeys { it.startsWith("pending-download-position-") }
                if (pending.isEmpty()) break
                var failed = false
                for (provider in vault.stored()) {
                    try {
                        val account = vault.read(provider) ?: continue
                        val owner = offlineScope(account) ?: continue
                        val prefix = "pending-download-position-$owner-"
                        val entries = pending.filterKeys { it.startsWith(prefix) }
                        if (entries.isEmpty()) continue
                        val client = backend.open(account)
                        try {
                            for ((key, value) in entries) {
                                if (value !is String || prefs.getString(key, null) != value) continue
                                val fileId = key.removePrefix(prefix)
                                val positionKey = key.removePrefix("pending-")
                                val itemKey = "item-" + positionKey
                                val id = prefs.getString(itemKey, null)
                                    ?: recoverDownloadId(client, owner, fileId)?.also { prefs.edit().putString(itemKey, it).apply() }
                                    ?: run {
                                        android.util.Log.w("FelzySync", "$provider pending item lookup")
                                        continue
                                    }
                                if (localKey(id) != fileId) continue
                                val item = client.lookup(id) ?: run { failed = true; continue }
                                val offset = value.substringBefore(':').toLong() * 1000L
                                val recorded = value.substringAfter(':').toLong()
                                if (prefs.getString(key, null) != value || vault.read(provider)?.encode() != account.encode()) continue
                                val remote = item.newerDownloadResume(recorded)
                                if (remote == null) {
                                    client.replayDownload(item, offset, recorded)
                                    android.util.Log.i("FelzySync", "$provider accepted ${offset / 1000}s")
                                } else android.util.Log.i("FelzySync", "$provider newer server playback")
                                if (prefs.getString(key, null) == value && vault.read(provider)?.encode() == account.encode()) {
                                    val edit = prefs.edit().remove(key).remove("completed-$positionKey")
                                    val file=originalFile(fileId,owner)
                                    if(remote==null && localPlayback==null && prefs.getBoolean("completed-$positionKey",false) &&
                                        JSONObject(prefs.getString("preferences","{}") ?: "{}").optBoolean("removeWatched") &&
                                        owner==layoutScope && file!=null && file.delete()) {
                                        java.io.File(file.parentFile,"$fileId.title").delete()
                                        edit.remove(positionKey).remove(itemKey)
                                    }
                                    if (remote != null && prefs.contains(positionKey)) edit.putInt(positionKey, remote)
                                    edit.apply()
                                }
                            }
                        } finally { client.close() }
                    } catch (e: CancellationException) { throw e }
                    catch (e: Exception) {
                        failed = true
                        android.util.Log.w("FelzySync", "$provider retry ${e.javaClass.simpleName}")
                    }
                }
                if (!syncRequested && failed && connectivity.activeNetwork != null) {
                    delay(retry * 1000)
                    retry = (retry * 2).coerceAtMost(300)
                    syncRequested = true
                }
            } while (syncRequested && connectivity.activeNetwork != null)
        }
    }

    // Older downloads have only a title and the deterministic key derived from the server ID.
    private suspend fun recoverDownloadId(client: Feed, owner: String, fileId: String): String? {
        fun match(items: List<MediaItem>) = items.firstOrNull { localKey(it.id) == fileId }?.id
        match(client.resume())?.let { return it }
        val title = java.io.File(originalFile(fileId,owner)?.parentFile ?: return null, "$fileId.title")
        if (!title.isFile) return null
        val name = title.readText()
        // Plex excludes some personal video libraries from global search.
        val plex = client.plex
        if (plex != null) {
            for (library in client.libraries.filter { it.kind != MediaKind.SHOW }) {
                val result = plex.getWithFailover("/library/sections/${library.id}/all",
                    mapOf("title" to name, "X-Plex-Container-Size" to 60))
                val rows = result.data.mediaContainer()?.get("Metadata") as? JsonArray ?: continue
                for (row in rows) {
                    val id = (row as? JsonObject)?.get("ratingKey")?.jsonPrimitive?.content ?: continue
                    if (localKey(id) == fileId) return id
                }
            }
        }
        val hits = client.search(name.substringBefore(" - ").take(60))
        match(hits)?.let { return it }
        for (show in hits.filter { it.isShow }.take(3)) {
            val children = client.children(show.id)
            match(children)?.let { return it }
            for (season in children.filter { it.isSeason }) {
                match(client.children(season.id))?.let { return it }
            }
        }
        return null
    }

    private fun offlineDownloads(): Boolean {
        val link = pendingLink
        pendingLink = null
        val item = (link?.request as? DeepLink.Play)?.target as? PlayTarget.Item
        if (item != null && !link.details && link.request.profile == null &&
            !JSONObject(prefs.getString("preferences","{}") ?: "{}").optBoolean("ask")) {
            val account = vault.read()?.takeIf { it.server == item.serverId.value }
            val owner = account?.let { offlineScope(it) }
            val file = owner?.let { originalFile(localKey(item.itemId), it) }
            if (file != null && foreground) {
                hideAccess()
                playDownload(file, "Downloaded video") { offlineDownloads() }
                return true
            }
        }
        val libraries = vault.stored().mapNotNull { provider ->
            val account = vault.read(provider) ?: return@mapNotNull null
            val scope = offlineScope(account) ?: return@mapNotNull null
            val videos = savedVideos(scope).sortedBy { it.name }
            if (videos.isEmpty()) null else provider to videos
        }
        if (libraries.isEmpty()) return false
        fun select(index: Int) {
            val (provider, videos) = libraries[index]
            val titles = videos.map { java.io.File(it.parentFile, it.nameWithoutExtension + ".title").readText() }
            val labels = videos.mapIndexed { i, file ->
                val seconds = prefs.getInt(localPositionKey(file), 0)
                if (seconds > 0) titles[i] + " · Resume %d:%02d".format(seconds / 60, seconds % 60) else titles[i]
            }
            access("choices", "$provider · Offline Downloads", labels + listOf("Retry Connection", "Change Server")) { i ->
                when (i) {
                    videos.size -> restoreMobile()
                    videos.size + 1 -> offlineDownloads()
                    in videos.indices -> playDownload(videos[i], titles[i]) { select(index) }
                }
            }
        }
        access("choices", "Offline Downloads", libraries.map { it.first } + "Retry Connection") { i ->
            if (i in libraries.indices) select(i) else restoreMobile()
        }
        return true
    }

    private fun restoreMobile() {
        runTask("Opening Felzy",panel=true) {
            val account=vault.read() ?: return@runTask menu()
            val network = host.getSystemService(android.net.ConnectivityManager::class.java)
            if (network.activeNetwork == null && offlineDownloads()) return@runTask
            try { connect(account) }
            catch(e:java.io.IOException) {
                if (!offlineDownloads()) chooseSavedServer()
            }
        }
    }

    fun menu() {
        pendingLink = null
        access("providers",labels=listOf("Plex","Jellyfin","Emby")) { firstService(it) }
    }

    private data class Member(val name:String,val id:String,val locked:Boolean,val thumb:String?=null)
    @Volatile private var serverChoices=listOf<Pair<String,()->Unit>>()
    var serverKeys=listOf<String>()
        private set
    val currentServerKey get()=feed?.account?.let { it.browser?.dialect?.productName ?: "Plex-"+it.server }
    val serverLabels get()=serverChoices.map { it.first }

    private fun prepareServers(active:Feed) {
        val saved=vault.stored().mapNotNull { vault.read(it) }
        val base=saved.map { item ->
            val name=item.browser?.dialect?.productName ?: "Plex"
            name+" · "+item.label to { runTask("Connecting…",panel=true) { connect(item) } }
        }
        serverKeys=saved.map { it.browser?.dialect?.productName ?: "Plex-"+it.server }
        serverChoices=base
        val plex=saved.firstOrNull { it.browser==null } ?: return
        scope.launch {
            val available=try { kotlinx.coroutines.withTimeoutOrNull(5000) { backend.plex.fetchServers(plex.token) } }
                catch(e:CancellationException) { throw e } catch(_:Exception) { null }
            if(active!==feed || available==null) return@launch
            val more=available.filter { it.clientIdentifier!=plex.server }.distinctBy { it.clientIdentifier }.map { server ->
                "Plex · "+server.name to { runTask("Connecting…",panel=true) {
                    connect(Account(plex.token,server.clientIdentifier,server.name),server)
                } }
            }
            serverKeys=serverKeys.take(base.size)+available.filter { it.clientIdentifier!=plex.server }.distinctBy { it.clientIdentifier }.map { "Plex-"+it.clientIdentifier }
            serverChoices=base+more
            if(more.isNotEmpty()) refreshProfile()
        }
    }
    private var members = listOf<Member>()
    fun explore(page: LivePage) {
        val active=feed?.takeIf { it.plex!=null } ?: return
        runTask("Loading Explore…",inlineWait=true) {
            val cards=backend.explore(active)
            if (active===feed && current===page) {
                parents.clear()
                display(4,"Explore",cards.map(::entry),cards)
            }
        }
    }
    private var titles = listOf<String>()

    private suspend fun directoryRequest(account:Account,path:String,body:JSONObject? = null,profile:Boolean=false,write:Boolean=false,method:String?=null,adminServer:Feed?=null):Any = withContext(Dispatchers.IO) {
        val b=account.browser
        require(path.startsWith("/") && (adminServer!=null || profile || path in setOf("/Sessions/Playing","/Sessions/Playing/Stopped") || path.startsWith("/Users/") || (method=="DELETE" && path.startsWith("/Videos/ActiveEncodings?DeviceId=")) || b==null || b.dialect.productName=="Jellyfin" ||
            (body==null && !write && method==null && (path.startsWith("/Artists/AlbumArtists?") || path.matches(Regex("/Playlists/[a-zA-Z0-9_-]+/Items[?].+"))))))
        val localPlex=if(adminServer!=null && b==null)requireNotNull(adminServer.plex) else null
        val url=URI((b?.baseUrl ?: localPlex?.baseUrl?.trimEnd('/') ?: if(profile) "https://clients.plex.tv" else "https://discover.provider.plex.tv")+path)
        require(b == null || mediaEndpoint(b.baseUrl))
        val c=url.toURL().openConnection() as java.net.HttpURLConnection
        try {
            c.instanceFollowRedirects=false
            c.connectTimeout=8000
            c.readTimeout=12000
            c.setRequestProperty("Accept","application/json")
            if(b==null) {
                c.setRequestProperty("X-Plex-Token",if(localPlex==null)account.token else requireNotNull(localPlex.config.token))
                c.setRequestProperty("X-Plex-Product",CLIENT_NAME)
                c.setRequestProperty("X-Plex-Platform","Android")
                c.setRequestProperty("X-Plex-Version",appVersion)
                c.setRequestProperty("X-Plex-Client-Identifier",vault.deviceId)
            } else c.setRequestProperty("Authorization", com.timstephens24.felzy.jellyfin.JellyfinAuthHeader.build(
                CLIENT_NAME, appVersion, "Android", b.deviceId, b.accessToken))
            if(method!=null) c.requestMethod=method
            if(write) c.requestMethod="PUT"
            if(body!=null) {
                c.doOutput=true
                c.setRequestProperty("Content-Type","application/json")
                c.outputStream.use { it.write(body.toString().toByteArray()) }
            }
            if(adminServer!=null && c.responseCode in listOf(401,403))throw SecurityException()
            check(c.responseCode in 200..299)
            if(method!=null || write || body!=null && profile) return@withContext JSONObject()
            if(path.startsWith("/plugins/profiles/image/")) {
                val type=c.contentType.substringBefore(';')
                require(type in setOf("image/png","image/jpeg","image/webp"))
                val bytes=java.io.ByteArrayOutputStream()
                c.inputStream.use { stream ->
                    val buffer=ByteArray(4096)
                    while(true) {
                        val n=stream.read(buffer)
                        if(n<0) break
                        require(bytes.size()+n<=256000)
                        bytes.write(buffer,0,n)
                    }
                }
                return@withContext "data:$type;base64,"+android.util.Base64.encodeToString(bytes.toByteArray(),android.util.Base64.NO_WRAP)
            }
            org.json.JSONTokener(c.inputStream.bufferedReader().use { it.readText() }).nextValue()
        } finally { c.disconnect() }
    }

    private suspend fun accountFields(account:Account,key:String):List<String> {
        val browser=account.browser
        val allowed=(if(browser==null) "defaultAudioLanguage autoSelectAudio defaultSubtitleLanguage autoSelectSubtitle watchedIndicator mediaReviewsVisibility defaultSubtitleAccessibility defaultSubtitleForced" else "AudioLanguagePreference PlayDefaultAudioTrack SubtitleLanguagePreference SubtitleMode RememberAudioSelections RememberSubtitleSelections EnableNextEpisodeAutoPlay DisplayMissingEpisodes HidePlayedInLatest DisplayCollectionsView enableRewatchingInNextUp").split(" ")
        val args=key.split(':')
        val field=args.getOrNull(1)
        val value=args.getOrNull(2).orEmpty()
        require(field==null || field in allowed && value.matches(Regex("[a-zA-Z]{0,14}|[0-3]")))
        val data=if(browser==null) {
            val path="/api/v2/user/profile"
            if(field!=null) {
                val extra=if(field=="autoSelectAudio" && value=="0") "&autoSelectSubtitle=0" else ""
                directoryRequest(account,"$path?$field=$value$extra",profile=true,write=true)
            }
            val result=directoryRequest(account,path,profile=true) as JSONObject
            result.optJSONObject("profile") ?: result
        } else {
            val path="/Users/"+android.net.Uri.encode(browser.userId)
            suspend fun read()=(directoryRequest(account,path,profile=true) as JSONObject).getJSONObject("Configuration")
            val next="enableRewatchingInNextUp"
            val current=feed?.takeIf { it.account===account }
            if(field==next) {
                requireNotNull(current?.rewatching(value.toBooleanStrict()))
            } else if(field!=null) {
                val config=read()
                require(config.has(field))
                config.put(field,value.toBooleanStrictOrNull() ?: value)
                directoryRequest(account,"$path/Configuration",config,profile=true)
            }
            val config=read()
            val enabled=try { current?.rewatching(null) }
                catch(e:CancellationException){throw e}
                catch(_:Exception){null}
            config.remove(next)
            if(enabled!=null)config.put(next,enabled)
            config
        }
        return allowed.filter { data.has(it) }.map {
            val raw=data.get(it)
            val v=when { data.isNull(it)->"";browser==null && raw is Boolean -> if(raw) "1" else "0";else->raw.toString() }
            "$it=$v"
        }
    }

    private var subtitleResults: Pair<String,List<PlexSubtitleSearchResult>>? = null
    fun directory(page:LivePage,key:String,refresh:()->Unit) {
        val active=feed ?: return
        val account=active.account
        val index=key.substringAfter(':').toIntOrNull() ?: -1
        if(key.startsWith("server:")) {
            serverChoices.getOrNull(index)?.second?.invoke()
            return
        }
        if(key.startsWith("addserver:")) {
            when(index) {
                0->link()
                1->credentials(MediaBrowserDialect.JELLYFIN)
                2->credentials(MediaBrowserDialect.EMBY)
            }
            return
        }
        if(key.startsWith("find:") || key.startsWith("discover:")) {
            val fromExplore=page.tab==4 && key.startsWith("discover:")
            val term=(if(fromExplore) page.cards.getOrNull(index)?.title else titles.getOrNull(index)) ?: return
            runTask("Searching…") {
                val cards=active.search(term).map { it.card("Search results") }
                if(active===feed && current===page) {
                    if (fromExplore) parents.add(page to selections)
                    display(2,"Search · $term",cards.map(::entry),cards)
                }
            }
            return
        }
        if(key.startsWith("member:")) {
            if(homeVisit)return
            val member=members.getOrNull(index) ?: return
            fun change(pin:String?) = runTask("Switching profile…",retry={ if(active===feed) directory(page,key,refresh) }) {
                if(active!==feed) return@runTask
                switchMember(active, member, pin, null)
            }
            authorizeMember(member, ::change)
            return
        }
        if(key.startsWith("tasks:")) {
            val controller=active.admin
            val server=currentServerKey ?: return
            scope.launch {
                val result=controller.run(key,server,account.label,account.browser?.userId,{feed===active && current===page}) { path,method ->
                    val data=directoryRequest(account,path,method=method,adminServer=active)
                    kotlinx.serialization.json.Json.parseToJsonElement(data.toString())
                }
                if(feed===active && current===page) {
                    page.directory=JSONObject(result.toString()).put("kind",key).put("serial",System.nanoTime().toString())
                    refresh()
                }
            }
            return
        }
        scope.launch {
            fun rows(a:JSONArray?)=List(a?.length() ?: 0) { a!!.getJSONObject(it) }
            val labels=try {
                when {
                    key.startsWith("guidefind:") -> guideWindow(active,key.substringAfterLast(':').toInt())
                    key=="recordings" || key.startsWith("cancelrule:") -> {
                        val ticket=if(key=="recordings")null else key.substringAfter(':')
                        val result=active.recordingMenu.run(requireNotNull(active.liveTv?.dvr),active.plex!=null,ticket) {
                            feed===active && current===page
                        }
                        if(result.first()=="removed")recording.clear()
                        result
                    }
                    key.startsWith("media:") -> {
                        val item=page.cards[key.substringAfterLast(':').toInt()].item
                        val op=key.split(':')[1]
                        val checkpointKey=resumeKey(item.id)
                        val client=active.plex
                        if(client!=null) when(op) {
                            "watch","unwatch" -> {
                                val guid=item.guid ?: active.lookup(item.id)?.guid.orEmpty()
                                require(guid.startsWith("plex://movie/") || guid.startsWith("plex://show/"))
                                val id=guid.substringAfterLast('/').also { require(it.matches(Regex("[a-zA-Z0-9]+"))) }
                                val verb=if(op=="watch") "addToWatchlist" else "removeFromWatchlist"
                                directoryRequest(account,"/actions/$verb?ratingKey=$id",write=true)
                            }
                            "seen" -> client.markWatched(item)
                            "unseen" -> client.markUnwatched(item)
                            else -> client.rate(item,op.toInt().also { require(it in 1..10) }.toDouble())
                        } else {
                            val user=requireNotNull(account.browser).userId
                            require(item.id.matches(Regex("[a-zA-Z0-9_-]+")) && op in listOf("seen","unseen","star","unstar","like","dislike","clear"))
                            val route=when(op) {
                                "star","unstar" -> "FavoriteItems/${item.id}"
                                "like","dislike" -> "Items/${item.id}/Rating?Likes="+(op=="like")
                                "clear" -> "Items/${item.id}/Rating"
                                else -> "PlayedItems/${item.id}"
                            }
                            directoryRequest(account,"/Users/$user/$route",method=if(op in listOf("seen","star","like","dislike")) "POST" else "DELETE")
                        }
                        // A recent local stop takes priority over the server for five minutes.
                        // A confirmed watched-state change must supersede that position.
                        if(op=="seen" || op=="unseen") {
                            history(active, item, op=="seen", manual=true)
                            prefs.edit().putLong(checkpointKey,0L)
                                .putLong("$checkpointKey-time",System.currentTimeMillis()).apply()
                        }
                        listOf("Saved")
                    }
                    key.startsWith("subfind:") || key.startsWith("subsave:") -> {
                        val client=requireNotNull(active.plex)
                        val id=page.cards[key.substringAfterLast(':').toInt()].mediaId
                        val parts=key.split(':')
                        val lang=parts[1]
                        require(id.toLongOrNull()!=null && lang.matches(Regex("[a-z]{2}")))
                        val token="$layoutScope:$id:$lang"
                        if(parts.first()=="subfind"){
                            val results=client.searchSubtitles(id,lang).filter { it.key.isNotBlank() }.take(50)
                            if(feed===active && page===current)subtitleResults=token to results
                            listOf("results")+results.map { it.displayTitle ?: it.title ?: it.providerTitle ?: lang }
                        }else{
                            val result=requireNotNull(subtitleResults?.takeIf { it.first==token }?.second?.get(parts[2].toInt()))
                            subtitleResults=null
                            check(client.downloadSubtitle(id,result.key,result.codec.orEmpty(),result.languageCode ?: lang,
                                result.hearingImpaired,result.forced,result.providerTitle.orEmpty()))
                            listOf("Saved")
                        }
                    }
                    key=="music" || key.startsWith("music:") -> {
                        val browser=account.browser
                        if(browser!=null && key.count { it==':' }==4){
                            val (_,section,request,id,offset)=key.split(':')
                            require(section in musicSections && id.matches(Regex("[a-zA-Z0-9_-]+")) && offset.matches(Regex("[0-9]{1,8}")))
                            val query=request.substringAfter('~',"")
                            require(query.matches(Regex("[a-zA-Z0-9_=,&-]+")))
                            val path=when(request.substringBefore('~')){
                                "artists" -> "/Artists/AlbumArtists?UserId=${browser.userId}&"
                                "playlist" -> "/Playlists/$id/Items?UserId=${browser.userId}&"
                                "items" -> "/Users/${browser.userId}/Items?"
                                else -> error("Invalid music route")
                            }
                            val data=directoryRequest(account,path+query+"&Fields=Overview&Limit=51&StartIndex=$offset") as JSONObject
                            rows(data.optJSONArray("Items")).mapNotNull { row ->
                                val item=row.optString("Id")
                                if(!item.matches(Regex("[a-zA-Z0-9_-]+")))return@mapNotNull null
                                row.put("musicArt",-musicHandle(item)).toString()
                            }
                        } else if(browser==null && key.count { it==':' }==4)active.musicPage(key)
                        else if(browser==null)active.recentSongs(key.substringAfter(":","").ifBlank { null }).map { it.first+"|"+it.second }
                        else {
                            val data=directoryRequest(account,"/Users/"+browser.userId+"/Items?Recursive=true&IncludeItemTypes=Audio&SortBy=DateCreated&SortOrder=Descending&Limit=100") as JSONObject
                            rows(data.optJSONArray("Items")).map { it.getString("Id")+"|"+it.getString("Name") }
                        }
                    }
                    key=="accountprefs" -> {
                        if(accountRead==null || android.os.SystemClock.elapsedRealtime()-readAt>60000) prefetchAccount(account)
                        accountRead!!.await().also { if(it.isEmpty()) accountRead=null }
                    }
                    key.startsWith("accountprefs:") -> {
                        accountRead=null
                        accountFields(account,key)
                    }
                    key=="servers" -> { prepareServers(active); serverLabels }
                    key=="profiles" -> {
                        members=emptyList()
                        members=profileMembers(account)
                        members.map { if (mobile && it.locked) it.name+" · PIN" else it.name }
                    }
                    account.browser!=null -> emptyList()
                    key=="watchlist" -> {
                        val data=directoryRequest(account,"/library/sections/watchlist/all?X-Plex-Container-Size=50") as JSONObject
                        titles=rows(data.getJSONObject("MediaContainer").optJSONArray("Metadata")).map { it.optString("title") }.filter { it.isNotBlank() }
                        titles
                    }
                    else -> emptyList()
                }
            } catch(e:CancellationException) { throw e }
            catch(_:MediaServerAuthException) { if(key=="recordings")listOf("denied") else emptyList() }
            catch(_:Exception) { emptyList<String>() }
            val icons=if(key=="profiles") members.map { m -> async {
                try {
                    if(!m.thumb.isNullOrEmpty()) publicImage(m.thumb)
                    else if(account.browser?.dialect==MediaBrowserDialect.JELLYFIN && m.id.matches(Regex("[a-zA-Z0-9_-]+")))
                        directoryRequest(account,"/plugins/profiles/image/"+m.id) as? String
                    else null
                } catch(e:CancellationException) { throw e } catch(_:Exception) { null }
            } }.awaitAll() else emptyList()
            if(feed===active && current===page) {
                page.directory=JSONObject().put("kind",key).put("icons",JSONArray(icons)).put("labels",JSONArray(labels)).put("serial",System.nanoTime().toString())
                refresh()
            }
        }
    }

    fun searchTitles() {
        if(feed==null) return
        val input = field("Movie, series or episode")
        val speech=android.content.Intent(android.speech.RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(android.speech.RecognizerIntent.EXTRA_LANGUAGE_MODEL,android.speech.RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        val choices=mutableListOf("Search")
        if(speech.resolveActivity(host.packageManager)!=null)choices.add("Voice Search")
        choices.add("Cancel")
        dialog?.dismiss()
        dialog=felzyMenu("Search $serviceName",choices,input=input) { choice ->
            when(choices[choice]) {
                "Search" -> results(input.text.toString().trim().take(120))
                "Voice Search" -> try { host.startActivityForResult(speech,7801) }
                    catch (_:android.content.ActivityNotFoundException) { searchTitles() }
                    catch (_:SecurityException) { searchTitles() }
            }
        }
    }

    val layoutScope get() = java.util.UUID.nameUUIDFromBytes(homeKey().toByteArray()).toString()

    fun lookup(id:String, link: LauncherLink? = null) {
        val active=feed ?: return
        if(!id.matches(Regex("[a-zA-Z0-9_-]+"))) return
        runTask("Opening title…") {
            val item = active.lookup(id)
            if (active !== feed) return@runTask
            if (link != null && !link.details && item != null) {
                var shuffle: List<MediaItem>? = null
                val video = when {
                    item.isMovie || item.isEpisode || item.kind == MediaKind.CLIP -> item
                    item.isShow || item.isSeason -> {
                        val random = (link.request as? DeepLink.Play)?.mode == PlayMode.SHUFFLE
                        val onDeck = if (!random && item.isShow) active.plex?.fetchItemWithOnDeck(id)?.onDeckEpisode else null
                        onDeck ?: run {
                            val episodes = (if (item.isSeason) active.children(id) else active.seriesEpisodes(id).orEmpty()).filter { it.isEpisode }
                            if (random) episodes.shuffled().also { shuffle = it }.firstOrNull()
                            else com.timstephens24.felzy.model.firstUnwatchedEpisode(episodes) ?: episodes.firstOrNull()
                        }
                    }
                    else -> null
                }
                if (active !== feed) return@runTask
                if (video != null) {
                    // A cold launcher start has no populated Home page to return to.
                    if (current?.cards?.isEmpty() == true) {
                        val cards = listOf(item.card("Saved Title"))
                        display(2, "Saved Title", cards.map(::entry), cards)
                    }
                    openVideo(active, video, shuffle == null, shuffle = shuffle)
                    return@runTask
                }
            }
            val cards=listOfNotNull(item?.card("Saved Title"))
            parents.clear()
            display(2,"Saved Title",cards.map(::entry),cards,lookup=homeVisit || link != null, linkedDetails=link != null)
        }
    }

    private suspend fun collectionItems(active: Feed, id: String, members: Boolean): List<MediaItem> {
        val items = linkedMapOf<String,MediaItem>()
        var offset = 0
        do {
            val page = active.collectionPage(id,members,offset)
            val before = items.size
            page.items.forEach { items[it.id] = it }
            if (before == items.size) break
            offset += page.items.size
        } while (offset < page.totalCount)
        return items.values.toList()
    }

    fun shelf(page:LivePage,mode:String) {
        val active=feed ?: return
        val section=page.section
        runTask("Loading…") {
            val cards=if(mode=="Collections" && section!=null) {
                collectionItems(active,section.id,false).map { it.card(mode) }
            } else if(active.plex!=null && section!=null) {
                active.plex.fetchLibraryHubs(section.id,section.title,16,true,section.kind,null)
                    .flatMap { it.items }.distinctBy { it.id }.map { it.card(mode) }
            } else if(section!=null && mode=="Recommended" && active.account.browser!=null) {
                val user=requireNotNull(active.account.browser).userId
                val picks=try {
                    val scope=if(active.account.browser?.dialect==MediaBrowserDialect.JELLYFIN) "" else "&Type=Movie,Series&ParentId="+section.id
                    val data=directoryRequest(active.account,"/Users/$user/Suggestions?Limit=100$scope") as JSONObject
                    val items=data.getJSONArray("Items")
                    (0 until items.length()).map { items.getJSONObject(it).getString("Id") }
                } catch(e:CancellationException) { throw e } catch(_:Exception) { emptyList() }
                val library=page.cards.filter { it.item.isShow || it.item.isMovie }.associateBy { it.item.id }
                val ranked=picks.mapNotNull { library[it] }
                val fallback=library.values.filter { !it.item.isWatched }.sortedByDescending { it.item.rating ?: 0.0 }
                (ranked+fallback).distinctBy { it.item.id }.take(40).map { it.item.card(mode) }
            } else {
                val user=requireNotNull(active.account.browser).userId
                val query=when(mode) {
                    "Favorites" -> "Items?Recursive=true&Filters=IsFavorite&IncludeItemTypes=Movie,Series,Episode"
                    "Watch History" -> "Items?Recursive=true&Filters=IsPlayed&SortBy=DatePlayed&SortOrder=Descending&IncludeItemTypes=Movie,Episode"
                    else -> "Suggestions?Type=Movie,Series&ParentId="+requireNotNull(section).id
                }
                val list=(directoryRequest(active.account,"/Users/$user/$query&Limit=24") as JSONObject).getJSONArray("Items")
                (0 until minOf(24,list.length())).chunked(4).flatMap { batch ->
                    kotlinx.coroutines.coroutineScope { batch.map { n -> async { active.lookup(list.getJSONObject(n).getString("Id"))?.card(mode) } }.mapNotNull { it.await() } }
                }
            }
            if(active===feed && current===page) {
                parents.add(page to selections)
                display(2,mode,cards.map(::entry),cards)
            }
        }
    }

    fun history() {
        val active=feed ?: return
        runTask("Loading history…") {
            val cards=active.recentlyViewed().map { it.card("Recently viewed") }
            if(active===feed) {
                parents.clear()
                display(2,"Watch history",cards.map(::entry),cards)
            }
        }
    }

    fun results(query:String) {
        val active=feed ?: return
        if (query.isNotEmpty()) runTask("Searching…") {
            val cards = active.search(query).filter {
                it.isMovie || it.isShow || it.isEpisode || it.isSeason || it.kind == MediaKind.CLIP
            }.map { it.card("Search results") }
            currentCoroutineContext().ensureActive()
            if (active === feed) {
                parents.clear()
                display(2, "Search · $query", cards.map(::entry), cards)
            }
        }
    }

    fun forgetServer(index:Int) {
        val provider=serverLabels.getOrNull(index)?.substringBefore(" · ") ?: return
        val active=feed ?: return
        if((active.account.browser?.dialect?.productName ?: "Plex")==provider) {
            signOut(provider)
        } else {
            vault.remove(provider,false)
            releaseHome()
            homePage=null
            navigate(0)
            prepareServers(active)
            refreshProfile()
        }
    }

    private fun chooseSavedServer() {
        pendingLink = null
        val saved=vault.stored().mapNotNull { vault.read(it) }
        if(saved.isEmpty())return
        val names=saved.map { (it.browser?.dialect?.productName ?: "Plex")+" · "+it.label }
        access("choices","Select Server",names+"Add Server",selectServer=true) { index ->
            val account=saved.getOrNull(index)
            if(account==null)hideAccess()
            else runTask("Opening Server…",retry={ chooseSavedServer() },panel=true) { connect(account) }
        }
    }

    fun signOut(provider:String?=null) {
        releaseHome()
        visitOrigin=null
        resetCast()
        runTask("Signing out…") {
            if(provider==null)vault.clear() else vault.remove(provider,true)
            serverChoices=emptyList()
            members=emptyList()
            titles=emptyList()
            feed?.close?.invoke()
            artwork.reset(null)
            parents.clear()
            homePage = null
            serviceJob?.cancel()
            serviceView=null
            services=null
            revokeExternal()
            feed = null
            selections = emptyList()
            current = null
            // The panel must take precedence before clearing Home or the welcome form flashes.
            if(provider!=null)chooseSavedServer()
            publish(null)
        }
    }

    private class Expired : Exception()
    private class NoServers : Exception()

    private fun link():Unit = runTask("Requesting Plex Code…",panel=true) {
        val pin = backend.plex.createPin(false)
        access("link",code=pin.code) { link() }
        val token = backend.plex.pollPinUntilClaimed(pin.id) ?: throw Expired()
        servers(token)
    }

    private fun servers(token: String):Unit = runTask("Finding Plex Servers…",panel=true) {
        val list = backend.plex.fetchServers(token)
        if (list.isEmpty()) throw NoServers()
        val pick:(Int)->Unit = { i ->
            val server = list[i]
            runTask("Opening Server…",panel=true) {
                connect(Account(token, server.clientIdentifier, server.name), server)
            }
        }
        access("servers",labels=list.map { it.name },pick=pick)
    }

    private fun field(label: String, secret: Boolean = false) = EditText(host).apply {
        hint = label
        isSingleLine = true
        isSaveEnabled = false
        inputType = InputType.TYPE_CLASS_TEXT or if (secret) InputType.TYPE_TEXT_VARIATION_PASSWORD
            else InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
    }

    fun signIn(id:Int,address:String,username:String,secret:String) {
        if(accessPage==null || accessId!=id) return
        val panel=JSONObject(accessPage!!)
        if(panel.optString("kind")!="credentials") return
        val dialect=if(panel.getString("title")=="Emby") MediaBrowserDialect.EMBY else MediaBrowserDialect.JELLYFIN
        hideAccess()
        runTask("Checking server…",{ credentials(dialect,address,username) },panel=true,loginForm=true) {
            if(dialect==MediaBrowserDialect.JELLYFIN && username.isEmpty() && secret.isEmpty()) {
                val account=backend.quick(address) { code ->
                    access("choices","Jellyfin Quick Connect",listOf("Cancel"),code=code) {
                        operation?.cancel()
                        credentials(dialect,address)
                    }
                }
                hideAccess()
                connect(account)
                return@runTask
            }
            if(dialect==MediaBrowserDialect.EMBY && address.isEmpty() && username.isNotBlank()) {
                val choices=backend.embyServers(username,secret)
                if(choices.isEmpty())throw ConnectFailure("No available Emby Connect servers. Use a private IP address on your local network or HTTPS for remote access.")
                access("choices","Emby Connect",choices.map { it.label }) { i ->
                    runTask("Opening Emby…",panel=true) { connect(backend.exchange(choices[i])) }
                }
                return@runTask
            }
            require(mediaEndpoint(address) && username.isNotBlank())
            connect(backend.login(dialect,address,username,secret))
        }
    }

    private fun credentials(dialect: MediaBrowserDialect, initial: String = "https://", username: String = "") {
        access("credentials",dialect.productName,labels=listOf(initial,username)) {}
    }

    private suspend fun connect(account: Account, server: com.timstephens24.felzy.plex.PlexServer? = null,
        origin:Account?=null,visitItem:String?=null,visitSection:String?=null,returning:Boolean=false,visitGuide:Boolean=false,authorizedLink:LauncherLink?=null) {
        val next = backend.open(account, server)
        try {
            currentCoroutineContext().ensureActive()
            if(origin==null&&!returning)vault.save(account)
            releaseHome()
            visitOrigin=origin
            serviceJob?.cancel()
            serviceView=null
            services=null
        } catch (e: Exception) {
            next.close()
            throw e
        }
        feed?.close?.invoke()
        artwork.reset(next)
        parents.clear()
        serverChoices=emptyList();members=emptyList();titles=emptyList()
        homePage = null
        applyLibraryOrder(next)
        revokeExternal()
        feed = next
        resetCast()
        profile = account.browser?.userName
        accountRead?.cancel()
        val cache=host.getSharedPreferences("felzy-portrait",0)
        val identity=portraitOwner(account)
        val cached=next.plex!=null && cache.getString("owner",null)==identity
        avatar=if(cached) cache.getString("image",null) else null
        if(cached) profile=cache.getString("name",null)
        if (next.plex != null) scope.launch {
            val old=profile
            val image = try { portrait(account) } catch (e: CancellationException) { throw e } catch (_: Exception) { null }
            if (feed === next && profile != null && (profile!=old || image!=null && image!=avatar)) {
                avatar = image ?: avatar
                cache.edit().putString("owner",identity).putString("name",profile).putString("image",avatar).apply()
                refreshProfile()
            }
        }
        prepareServers(next)
        prefetchAccount(account)
        if(origin!=null){
            display(2,account.label,emptyList(),openGuide=visitGuide)
            if(visitGuide)return
            if(visitItem!=null)lookup(visitItem)
            else openLibrary(next.libraries.indexOfFirst { it.id==visitSection }) ?: returnHome()
            return
        }
        val link = authorizedLink ?: pendingLink
        pendingLink = null
        if (link != null && (authorizedLink != null || link.request !is DeepLink.Open || link.request.profile != null)) {
            hideAccess()
            display(0, account.label, emptyList())
            if (authorizedLink != null) dispatchLink(next, link) else launchTitle(link) {}
            return
        }
        if (next.plex != null) access("busy","Loading Home…")
        display(0, account.label, emptyList())
        navigate(0)
    }

    private var supplement: Job? = null
    fun loadExtras(page: LivePage, index: Int, metadataOnly: Boolean, refresh: () -> Unit) {
        val active = feed ?: return
        val plex = active.plex
        val item = page.cards.getOrNull(index)?.item ?: return
        if (!playerIdle() || page !== current || (if (metadataOnly) page.metadata?.first else page.extras?.first) == index) return
        supplement?.cancel()
        supplement = scope.launch {
            if (page.metadata?.first != index) {
                val full = try { active.lookup(item.id) }
                catch (e: CancellationException) { throw e }
                catch (_: Exception) { null }
                if (full != null && page === current && active === feed) {
                    page.metadata = index to full.card(page.cards[index].section)
                    refresh()
                }
            }
            if (metadataOnly || plex == null) return@launch
            val clips = try {
                plex.fetchExtras(item.id).take(12).map { it.card("Trailers & Extras") }
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) { return@launch }
            currentCoroutineContext().ensureActive()
            if (page === current && active === feed) {
                page.extras = index to clips
                refresh()
            }
        }
    }

    fun openCard(page: LivePage, index: Int, resume: Boolean, audio: Int, subs: Int, version:String?=null) {
        if (page !== current) return
        val item = page.metadata?.takeIf { it.first==index }?.second?.item ?: page.card(index)?.item ?: return
        val sender=castSender
        if (mobile && sender!=null && sender.state.value.casting && (item.isMovie || item.isEpisode)) {
            val card=page.card(index) ?: return
            confirmCast(page,card,sender,if(resume) checkpoint(card) else 0L)
            return
        }
        if (item.isShow || item.isSeason || item.kind == MediaKind.COLLECTION) children(item)
        else if (index >= page.labels.size || item.isMovie || item.isEpisode || item.kind == MediaKind.CLIP)
            feed?.let { openVideo(it, item, resume, audio, subs,version=version) }
        else select(page, index)
    }

    fun select(page: LivePage, index: Int) {
        if (page !== current) return
        if (page.section != null && index >= selections.size) {
            page.cards.getOrNull(index)?.let { entry(it).second() }
        } else selections.getOrNull(index)?.invoke()
    }

    private fun display(tab: Int, heading: String, entries: List<Pair<String, () -> Unit>>, cards: List<LiveCard> = emptyList(), section: MediaLibrary? = null, query: String? = null, seasons:List<Pair<String,String>> = emptyList(), seasonIndex:Int=0, seasonWatched:List<Boolean> = emptyList(), filling:Boolean=false, home:HomeSources?=null, lookup:Boolean=false, linkedDetails:Boolean=false, openGuide:Boolean=false) {
        selections = entries.map { it.second }
        current = LivePage(tab, heading, entries.map { it.first }, cards, parents.isNotEmpty()).also { it.section = section; it.query = query; it.seasons=seasons; it.seasonIndex=seasonIndex; it.seasonWatched=seasonWatched
            it.combined=home
            if(openGuide)it.homeGuide=java.util.UUID.randomUUID().toString()
            it.linkedDetails=linkedDetails
            if(lookup)it.homeLookup=java.util.UUID.randomUUID().toString()
            if (filling) {
                it.filling = true
                it.extrasStart = Int.MAX_VALUE / 2
            }
        }
        artwork.page(current)
        publish(current)
    }

    private fun entry(card:LiveCard):Pair<String,()->Unit> = card.title to {
        val item=card.item
        when {
            item.isShow || item.isSeason || item.kind==MediaKind.COLLECTION -> children(item)
            item.isMovie || item.isEpisode || item.kind==MediaKind.CLIP -> feed?.let { openVideo(it,item,false) }
        }
    }

    fun selectSeason(page:LivePage,index:Int) {
        val active=feed ?: return
        val season=page.seasons.getOrNull(index) ?: return
        runTask("Loading episodes…") {
            val cards=active.children(season.first).filter { it.isEpisode }.map { it.card(season.second) }
            val rows=cards + page.cards.filter { cards.isNotEmpty() && (it.item.isShow || it.section=="Trailers & Extras") }
            if(current===page && feed===active) display(2,page.heading,rows.map(::entry),rows,seasons=page.seasons,seasonIndex=index,seasonWatched=page.seasonWatched)
        }
    }

    fun openParent(page:LivePage,index:Int,season:Boolean) {
        val active=feed ?: return
        val episode=page.cards.getOrNull(index)?.item ?: return
        if(current!==page || !episode.isEpisode) return
        runTask("Opening show…") {
            val full=if(episode.grandparentId.isNullOrBlank() || (season && episode.parentId.isNullOrBlank()))
                requireNotNull(active.lookup(episode.id)) else episode
            val show=requireNotNull(active.lookup(requireNotNull(full.grandparentId)))
            require(show.isShow)
            loadChildren(active,page,show,if(season) requireNotNull(full.parentId) else null)
        }
    }

    private fun children(item: MediaItem) {
        val active = feed ?: return
        val page = current ?: return
        runTask("Loading titles…") { loadChildren(active,page,item,null) }
    }

    private suspend fun loadChildren(active:Feed,page:LivePage,item:MediaItem,target:String?) {
            val members = if (item.kind == MediaKind.COLLECTION)
                collectionItems(active,item.id,true)
            else active.children(item.id)
            val episodesBySeason=members.filter { it.isSeason }
            val first=episodesBySeason.indexOfFirst { it.index!=0 }.coerceAtLeast(0)
            val initial=when {
                target!=null -> episodesBySeason.indexOfFirst { it.id==target }.also { require(it>=0) }
                JSONObject(prefs.getString("preferences","{}") ?: "{}").optString("showStart")=="Show Overview" -> first
                else -> episodesBySeason.indexOfFirst { it.index!=0 && !it.isWatched }.takeIf { it>=0 } ?: first
            }
            val seasons=if(item.isShow) episodesBySeason.map { it.id to (it.title ?: it.displayTitle) } else emptyList()
            val cards=if(seasons.isEmpty()) members.map { it.card(item.title ?: item.displayTitle) }
                else active.children(seasons[initial].first).filter { it.isEpisode }.map { it.card(seasons[initial].second) }
            val related=if(seasons.isEmpty() || cards.isEmpty()) emptyList() else try {
                withTimeoutOrNull(3000L) {
                    active.related(item.id).flatMap { it.items }.filter { it.isShow && it.id!=item.id }
                        .distinctBy { it.id }.take(10).map { it.card("Related Shows") }
                }.orEmpty()
            } catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (_: Exception) { emptyList() }
            val trailers=if(seasons.isEmpty() || cards.isEmpty() || active.plex==null) emptyList() else try {
                withTimeoutOrNull(2500L) { active.plex.fetchExtras(item.id).take(12).map { it.card("Trailers & Extras") } }.orEmpty()
            } catch(e:CancellationException) { throw e } catch(_:Exception) { emptyList() }
            if(current!==page || feed!==active) return
            parents.add(page to selections)
            val rows=cards+trailers+related
            display(2,item.displayTitle,rows.map(::entry),rows,seasons=seasons,seasonIndex=initial,seasonWatched=episodesBySeason.map { it.isWatched })
    }

    fun parent() {
        val (page,entries) = parents.removeLastOrNull() ?: return
        selections = entries
        current = page
        artwork.page(page)
        publish(page)
    }

    private var watchedRefresh: Job? = null
    fun refreshWatched(page: LivePage) {
        if (!playerIdle()) { pendingWatched = page; return }
        val active = feed ?: return
        if (current !== page || page.tab != 0) return
        if("all" in layout.homeConfig()){homePage=null;navigate(0);return}
        val directory = page.directory
        watchedRefresh?.cancel()
        pendingWatched = page
        watchedRefresh = scope.launch {
            try {
                stopping?.join()
                if (feed !== active || current !== page || !playerIdle() || operation?.isActive == true) return@launch
                val result = active.loadHome(JSONObject(prefs.getString("preferences","{}") ?: "{}").optBoolean("globalHubs",true))
                currentCoroutineContext().ensureActive()
                if (feed !== active || current !== page || page.directory !== directory ||
                    viewing != null || operation?.isActive == true || result.cards.isEmpty()) return@launch
                combinedPage(active,result.cards)
                homePage = if (result.reusable) current?.let { it to selections } else null
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // Keep the current shelves when the server is unavailable.
            } finally {
                if (isActive && pendingWatched === page) pendingWatched = null
            }
        }
    }

    fun refreshLibraries(refresh: () -> Unit) {
        val active = feed ?: return
        pendingLibraries = refresh
        if (!playerIdle()) return
        libraryRefresh?.cancel()
        libraryRefresh = scope.launch {
            try {
                val libraries = active.reloadLibraries()
                currentCoroutineContext().ensureActive()
                if (active === feed) {
                    active.libraries = libraries
                    applyLibraryOrder(active)
                    refresh()
                }
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) {
                if (foreground && active === feed) android.widget.Toast.makeText(host,"Unable to Refresh Libraries",android.widget.Toast.LENGTH_SHORT).show()
            } finally {
                if (isActive) pendingLibraries = null
            }
        }
    }

    fun refreshHomeSources() {
        homePage=null
        navigate(0)
    }

    fun returnHome() {
        visitOrigin?.let { origin ->
            runTask("Returning Home…"){connect(origin,returning=true)}
            return
        }
        val home = homePage ?: return navigate(0)
        parents.clear()
        selections = home.second
        current = home.first
        artwork.page(current)
        publish(current)
    }

    fun navigate(tab: Int) {
        if(tab==0&&homeVisit){returnHome();return}
        if (tab != 3) parents.clear()
        val active = feed ?: return
        when (tab) {
            0 -> runTask("Loading Home…",panel=accessPage!=null) {
                stopping?.join()
                val config=layout.homeConfig()
                val combinedMode="all" in config
                val result = try {
                    if(combinedMode && "include:"+homeProfile !in config) HomeResult(emptyList(),false)
                    else active.loadHome(JSONObject(prefs.getString("preferences","{}") ?: "{}").optBoolean("globalHubs",true),combinedMode)
                } catch(e:CancellationException){throw e} catch(e:Exception){
                    if(!combinedMode)throw e
                    HomeResult(emptyList(),false)
                }
                currentCoroutineContext().ensureActive()
                if (active !== feed) return@runTask
                val cards = result.cards
                if (cards.isEmpty() && homePage != null && !combinedMode) {
                    returnHome()
                } else {
                    combinedPage(active,cards)
                    homePage = if (result.reusable) current?.let { it to selections } else null
                    if (!combinedMode && !mobile && active.plex != null && cards.isEmpty()) {
                        // A cold server can time out on both routes. Let the user browse while we retry once.
                        val emptyPage = current
                        val initial = operation
                        scope.launch {
                            delay(1200)
                            if (operation !== initial || feed !== active || current !== emptyPage) return@launch
                            val retry = active.loadHome(JSONObject(prefs.getString("preferences","{}") ?: "{}").optBoolean("globalHubs",true))
                            if (operation !== initial || feed !== active || current !== emptyPage ||
                                retry.cards.isEmpty() || !playerIdle()) return@launch
                            combinedPage(active,retry.cards)
                            homePage = if (retry.reusable) current?.let { it to selections } else null
                        }
                    }
                }
            }
            1 -> runTask("Loading Continue Watching…") {
                val cards = active.resume().map { it.card("Continue Watching") }
                display(1, "Continue Watching", cards.map(::entry), cards)
            }
            2 -> display(2, "Libraries", active.libraries.map { library ->
                library.title to { library(active, library, 0) }
            })
            3 -> menu()
        }
    }

    fun refine(page: LivePage, spec: String) {
        val active = feed ?: return
        if (current !== page || !Regex("[0-2]:[0-3]:[A-Z0]").matches(spec)) return
        library(active, page.section ?: return, 0, spec)
    }

    private fun library(active: Feed, library: MediaLibrary, offset: Int, spec: String = "0:0:0",
                        opening: Boolean = false, inlineWait: Boolean = false): Unit = runTask("Loading library…", inlineWait = inlineWait) {
        val (filter, sort, letter) = spec.split(':')
        val order = when (sort) {
            "1" -> LibrarySort("titleSort",LibrarySortDirection.ASCENDING)
            "2" -> LibrarySort("titleSort")
            "3" -> LibrarySort("year")
            else -> null
        }
        val filters = if (filter == "0") emptyList() else listOf(LibraryFilter("unwatched",listOf("1"),
            if (filter == "1") LibraryFilterOperator.IS else LibraryFilterOperator.IS_NOT))
        val prefix = letter.takeUnless { it == "0" }
        val clauses = if (prefix != null && active.plex != null)
            filters + LibraryFilter("title",listOf(prefix),LibraryFilterOperator.BEGINS_WITH)
        else filters
        val progressive = inlineWait && opening && offset == 0
        val window = LibraryWindow(offset, progressive)
        val cards = mutableListOf<LiveCard>()
        suspend fun readBatch() = withContext(Dispatchers.Default) {
            val batch = active.page(library, LibraryQuery(offset = window.offset, limit = window.limit, sort = order,
                filters = clauses, nameStartsWith = if (active.plex == null) prefix else null))
            if (window.accept(batch)) batch.items.mapTo(cards) { it.card(library.title) }
        }
        val started = android.os.SystemClock.elapsedRealtime()
        do { readBatch() } while (!progressive && window.more)
        currentCoroutineContext().ensureActive()
        if (active !== feed) return@runTask
        if (opening) parents.clear()
        val first = cards.toList()
        display(2, library.title, first.map(::entry), first, library, "$spec:$offset", filling=window.more)
        if (progressive) android.util.Log.i("FelzyLibrary","initial count=${first.size} ms=${android.os.SystemClock.elapsedRealtime()-started}")
        if (!window.more) return@runTask
        val target = current ?: return@runTask
        scope.launch {
            fun retained() = feed === active && (current === target || parents.any { it.first === target })
            try {
                while (window.more && retained()) readBatch()
                if (!retained()) return@launch
                target.completeLibrary(cards)
                android.util.Log.i("FelzyLibrary","complete count=${cards.size} ms=${android.os.SystemClock.elapsedRealtime()-started}")
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                if (!retained()) return@launch
                target.completeLibrary(cards)
                if (foreground && current === target) android.widget.Toast.makeText(host,
                    "Some titles could not load. Refresh to retry.",android.widget.Toast.LENGTH_SHORT).show()
            }
            // Refresh the model in place so focus, details, and poster handles stay valid.
            if (current === target) refreshProfile()
        }
    }
}

// React exports the layout as a constant. Keep the native host in sync until process restart.
private var touchLayout: Boolean? = null
@Synchronized
fun useTouchLayout(context: android.content.Context): Boolean {
    touchLayout?.let { return it }
    val pm=context.packageManager
    val prefs=context.getSharedPreferences("lab-player",0)
    val forced=runCatching { JSONObject(prefs.getString("preferences","{}") ?: "{}").optBoolean("forceTv") }.getOrDefault(false)
    val touch=!forced && pm.hasSystemFeature("android.hardware.touchscreen") &&
        !pm.hasSystemFeature("android.software.leanback") && !pm.hasSystemFeature("android.hardware.type.television")
    touchLayout=touch
    return touch
}
