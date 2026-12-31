package com.timstephens24.felzy.lab

import android.app.Activity
import android.view.KeyEvent
import com.timstephens24.felzy.rnlab.touchClient

class ClientHost(private val host: Activity) {
    private val canSwitchIcon by lazy {
        !host.packageManager.hasSystemFeature("amazon.hardware.fire_tv") &&
            !host.packageManager.hasSystemFeature("android.hardware.type.automotive")
    }
    private fun icon(framed:Boolean)=android.content.ComponentName(host.packageName,
        "com.timstephens24.felzy.rnlab." + if(framed) "appicon.framed" else "FelzyHome")
    private fun framedIcon()=host.packageManager.getComponentEnabledSetting(icon(true)) ==
        android.content.pm.PackageManager.COMPONENT_ENABLED_STATE_ENABLED
    private fun setIcon(framed:Boolean) {
        if(!canSwitchIcon)return
        val pm=host.packageManager
        // Enable the destination first so a launcher remains available on older Android versions.
        try {
            for(alternate in listOf(framed,!framed)){
                val state=when {
                    !framed -> android.content.pm.PackageManager.COMPONENT_ENABLED_STATE_DEFAULT
                    alternate -> android.content.pm.PackageManager.COMPONENT_ENABLED_STATE_ENABLED
                    else -> android.content.pm.PackageManager.COMPONENT_ENABLED_STATE_DISABLED
                }
                pm.setComponentEnabledSetting(icon(alternate),state,android.content.pm.PackageManager.DONT_KILL_APP)
            }
        } catch (_:RuntimeException) {
            android.widget.Toast.makeText(host,"Could not switch app icon",android.widget.Toast.LENGTH_SHORT).show()
        }
    }

    private var sampleTime=0L
    private var sampleCpu=0L
    private var systemLines=emptyList<String>()

    // The JS frame is refreshed more often than these counters need to be read.
    private fun systemStats():List<String> {
        val now=android.os.SystemClock.elapsedRealtime()
        if(now-sampleTime<2000L)return systemLines
        val cpu=android.os.Process.getElapsedCpuTime()
        val runtime=Runtime.getRuntime()
        val heap=(runtime.totalMemory()-runtime.freeMemory()) shr 20
        systemLines=buildList {
            add("Device · "+android.os.Build.MODEL+" · API "+android.os.Build.VERSION.SDK_INT)
            if(sampleTime!=0L)add("App CPU · "+(100*(cpu-sampleCpu)/(now-sampleTime))+"%")
            add("App Heap · "+heap+"/"+(runtime.maxMemory() shr 20)+" MiB")
            val memory=android.app.ActivityManager.MemoryInfo()
            host.getSystemService(android.app.ActivityManager::class.java)?.let {
                it.getMemoryInfo(memory)
                add("System RAM · "+(memory.availMem shr 20)+"/"+(memory.totalMem shr 20)+" MiB")
            }
        }
        sampleTime=now
        sampleCpu=cpu
        return systemLines
    }

    private var live: LivePage? = null
    private var initialized = false
    private companion object {
        val nextRevision = java.util.concurrent.atomic.AtomicInteger()
    }
    private var revision = 0
    private var guideRevision = 0
    private val settingsStore by lazy { host.getSharedPreferences("lab-player",0) }
    private fun preferences() = org.json.JSONObject(settingsStore.getString("preferences","{}") ?: "{}")
        .put("autoplay",settingsStore.getBoolean("autoplay",true))
    private var homeJson: String? = null

    @Synchronized fun homeLogo(version: Int, index: Int): Int {
        if (version != revision) return 0
        return providers?.logo(live ?: return 0,index) ?: 0
    }

    private var artworkPreferences: String? = null
    private var episodeMode = "Series"
    @Synchronized fun homeArt(version: Int, index: Int, wide: Boolean, preview: Boolean): Int {
        if (version != revision) return 0
        val page = live ?: return 0
        if (index < 0 && index != Int.MIN_VALUE) return providers?.musicArt(-index,wide) ?: 0
        if (preview) return providers?.preview(page,index) ?: 0
        val raw = settingsStore.getString("preferences","{}") ?: "{}"
        if (raw != artworkPreferences) {
            val prefs = org.json.JSONObject(raw)
            val fallback = if (host.touchClient()) "Season" else "Series"
            episodeMode = prefs.optString("episodePoster",fallback).takeIf { it == "Season" || it == "Series" } ?: fallback
            artworkPreferences = raw
        }
        val mode = if (page.card(index)?.kind == "season") "Season" else episodeMode
        return providers?.image(page,index,wide,mode) ?: 0
    }

    // Credentials, media paths and selection callbacks stay in Providers.
    private fun track(action: String, position: Int): Int {
        val parts = action.split(':')
        return if (parts.size in 4..5) parts[position].toIntOrNull()?.coerceAtLeast(-1) ?: -1 else -1
    }

    @Volatile var openingLibrary = false
        private set
    private var libraryRequest: kotlinx.coroutines.Job? = null

    private fun finishLibrary() {
        libraryRequest = null
        openingLibrary = false
        repaint()
    }

    private fun home(page: LivePage, action: String): String {
        val source = providers ?: return ""
        val libraryList = page.tab == 2 && page.cards.isEmpty() && page.heading == "Libraries"
        val view = if (page.tab == 4) "explore" else if (page.tab == 0) "home" else if (libraryList) "libraries" else "collection"
        val index = action.substringAfterLast(':').toIntOrNull()
        if (action.startsWith("library:") && index != null && !host.touchClient()) {
            // Lock before crossing the UI thread boundary, including during artwork repaints.
            openingLibrary = true
            host.runOnUiThread {
                val request = if (live === page) source.openLibrary(index, inlineWait = true) else null
                libraryRequest = request
                if (request == null) finishLibrary()
                else request.invokeOnCompletion { host.runOnUiThread { finishLibrary() } }
            }
            return "library-loading"
        }
        if (action.isNotEmpty() && !action.startsWith("paint:")) host.runOnUiThread {
            if (live !== page) return@runOnUiThread
            when {
                (action.startsWith("extras:") || action.startsWith("metadata:")) && index != null ->
                    source.loadExtras(page,index,action.startsWith("metadata:")) {
                    synchronized(this@ClientHost) { homeJson = null }
                    repaint()
                }
                action.startsWith("service:") -> source.serviceAction(action.removePrefix("service:")) {
                    synchronized(this@ClientHost) { homeJson = null }
                    repaint()
                }
                action.startsWith("songStart:") -> source.song(action.substringAfter(':'),resume=false)
                action.startsWith("song:") -> source.song(action.substringAfter(':'))
                (action.startsWith("external:") || action.startsWith("externalStart:")) && index!=null ->
                    source.externalVideo(page,index,action.startsWith("externalStart:")) { video,choice,duration,returned ->
                    source.revokeExternal={ ExternalVideo.clear() }
                    ExternalVideo.open(host,video,choice,duration,returned)
                }
                action=="castPicker" -> source.castVideo(page)
                action.startsWith("cast:") && index!=null -> source.castVideo(page,index)
                action.startsWith("local:") -> source.localAction(page,action) {
                    synchronized(this@ClientHost) { homeJson=null }
                    repaint()
                }
                action == "refreshHomeSources" && page===live -> source.refreshHomeSources()
                action.startsWith("visit:") -> source.visitHome(page,action)
                action == "syncWatched" -> source.refreshWatched(page)
                action == "refreshLibraries" -> source.refreshLibraries {
                    synchronized(this@ClientHost) { homeJson = null }
                    repaint()
                }
                action == "frameReport" -> Diagnostics.show(host)
                action=="appIcon:0" || action=="appIcon:1" -> {
                    setIcon(action=="appIcon:1")
                    synchronized(this@ClientHost) { homeJson=null }
                    repaint()
                }
                action == "clearImages" -> source.clearImages()
                action.startsWith("preferences:") -> {
                    val data=org.json.JSONObject(action.removePrefix("preferences:"))
                    settingsStore.edit().putString("preferences",data.toString()).remove("captions")
                        .putBoolean("autoplay",data.optBoolean("autoplay",true))
                        .putInt("countdown",data.optInt("countdown",8)).apply()
                    source.refreshCasting()
                    synchronized(this@ClientHost) { homeJson = null }
                }
                action.startsWith("layout:") -> {
                    if(page===live)source.saveLayout(action.removePrefix("layout:"))
                    synchronized(this@ClientHost) { homeJson = null }
                }
                action.startsWith("sidebar:") -> {
                    source.saveSidebar(action.removePrefix("sidebar:"))
                    synchronized(this@ClientHost) { homeJson = null }
                }
                (action.startsWith("live:") || action.startsWith("record:") || action.startsWith("recordseries:")) && index != null ->
                    source.broadcast(page,index,!action.startsWith("live:"),action.startsWith("recordseries:"))
                action.startsWith("query:") -> source.refine(page,action.removePrefix("query:"))
                action == "exit" -> {
                    if (!host.moveTaskToBack(true)) host.startActivity(android.content.Intent(android.content.Intent.ACTION_MAIN)
                        .addCategory(android.content.Intent.CATEGORY_HOME).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK))
                }
                action.startsWith("guide:") -> source.guide(page,(index ?: 0).coerceIn(0,336)) {
                    // The JS bridge reuses identical JSON. Even unchanged listings
                    // must complete a refresh without invalidating poster handles.
                    synchronized(this@ClientHost) {
                        guideRevision++
                        homeJson = null
                    }
                    repaint()
                }
                action.startsWith("library:") && index != null -> source.openLibrary(index)
                action == "playlists" -> source.playlists(page) {
                    synchronized(this@ClientHost) { homeJson=null }
                    repaint()
                }
                action.startsWith("playlist:") && index!=null -> source.selectPlaylist(page,index)
                action=="explore" -> source.explore(page)
                action.startsWith("guidefind:") || action=="recordings" || action.startsWith("cancelrule:") || action.startsWith("media:") || action=="servers" || action.startsWith("server:") || action.startsWith("addserver:") ||
                action=="music" || action.startsWith("music:") || action.startsWith("subfind:") || action.startsWith("subsave:") || action.startsWith("tasks:") || action.startsWith("accountprefs") || action=="profiles" || action=="watchlist" || action.startsWith("discover:") ||
                    action.startsWith("find:") || action.startsWith("member:") -> source.directory(page,action) {
                    synchronized(this@ClientHost) { homeJson = null }
                    repaint()
                }
                action == "signoutall" -> source.signOut()
                action.startsWith("forgetserver:") && index!=null -> source.forgetServer(index)
                action == "account" -> source.menu()
                action.startsWith("lookup:") -> source.lookup(action.drop(7))
                (action.startsWith("goShow:") || action.startsWith("goSeason:")) && index!=null ->
                    source.openParent(page,index,action.startsWith("goSeason:"))
                action.startsWith("season:") && index!=null -> source.selectSeason(page,index)
                action == "collections" -> source.shelf(page,"Collections")
                action == "recommended" -> source.shelf(page,"Recommended")
                action == "favorites" -> source.shelf(page,"Favorites")
                action == "history" -> if(source.serviceName=="Plex") source.history() else source.shelf(page,"Watch History")
                action.startsWith("term:") -> source.results(action.drop(5))
                action == "search" -> source.searchTitles()
                (action.startsWith("play:") || action.startsWith("resume:")) && index != null ->
                    source.openCard(page, index, action.startsWith("resume:"),track(action,1),track(action,2),
                        action.split(':').takeIf { it.size==5 }?.get(3)?.let(android.net.Uri::decode))
                action == "home" -> source.returnHome()
                action == "libraries" -> source.navigate(2)
                action == "back" && page.nested -> source.parent()
                action == "back" && view == "home" -> source.menu()
                action == "back" -> source.returnHome()
                action.startsWith("item:") && index != null -> source.select(page,index)
            }
        }
        // Artwork refreshes do not need another copy of the whole library.
        if (homeJson != null && action == "paint:$revision") return "paint"
        return homeJson ?: run {
            val highest=source.preferQuality()
            val profileScope=source.layoutScope
            val groups = linkedMapOf<String,org.json.JSONArray>()
            for ((i,title) in page.labels.withIndex()) {
                val card = page.cards.getOrNull(i)
                val name = card?.section?.ifBlank { page.heading } ?: if (libraryList) "Libraries" else "Browse"
                val item = org.json.JSONObject().put("action","item:$i").put("title",title)
                if (card != null) {
                    item.put("homeSection",card.homeSection)
                    if (page.tab==4 && card.mediaId.startsWith("discover-")) item.put("action","discover:$i")
                    val info = (page.metadata?.takeIf { it.first == i }?.second ?: card).forDisplay(highest)
                    (info.ratingIds ?: card.ratingIds)?.let { item.put("ratingIds",org.json.JSONObject(it)) }
                    val checkpoint=source.checkpoint(card,profileScope)
                    if (info.multipleVersions) item.put("versions",org.json.JSONArray(info.versions))
                    item.put("sortName",card.sortName).put("facets",org.json.JSONObject(info.facets)).put("kind",card.kind).put("resumable",checkpoint>0).put("resume",checkpoint/1000.0).put("progress",if(card.runtime>0)(checkpoint/10/card.runtime).toInt().coerceIn(0,100) else card.percent).put("art",i)
                        .put("year",info.year ?: card.year).put("mediaId",card.mediaId).put("watched",card.watched).put("unwatchedCount",card.unwatchedCount).put("runtime",info.runtime.takeIf { it>0 } ?: card.runtime)
                        .put("edition",card.edition).put("certificate",info.certificate ?: card.certificate).put("codec",info.codec)
                        .put("audioTracks",org.json.JSONArray(info.audioTracks))
                        .put("subtitleTracks",org.json.JSONArray(info.subtitleTracks))
                        .put("serverAudio",info.serverAudio).put("serverSubtitle",info.serverSubtitle).put("serverSidecar",info.serverSidecar)
                        .put("audio",info.audio).put("profile",info.profile)
                        .put("genres",org.json.JSONArray(info.genres)).put("resolution",info.resolution).put("bytes",info.bytes).put("channels",info.channels)
                        .put("ratings",org.json.JSONObject(info.ratings)).put("caption",card.subtitle)
                        .put("detail",listOf(card.subtitle,card.facts).filter(String::isNotBlank).joinToString("  ·  "))
                        .put("summary",info.summary.ifBlank { card.summary }.take(500))
                }
                groups.getOrPut(name) { org.json.JSONArray() }.put(item)
            }
            val rows = org.json.JSONArray()
            for ((name,items) in groups) rows.put(org.json.JSONObject().put("title",name).put("items",items))
            val name = source.serviceName
            val nav = org.json.JSONArray()
            for ((title,key) in listOf("Home" to "home","Libraries" to "libraries","Account" to "account"))
                nav.put(org.json.JSONObject().put("title",title).put("action",key))
            val clips = org.json.JSONArray()
            page.extras?.second?.forEachIndexed { i, card ->
                val handle = page.extrasStart + i
                clips.put(org.json.JSONObject().put("title",card.title).put("art",handle)
                    .put("action","play:$handle").put("version",revision))
            }
            org.json.JSONObject().put("extras",clips).put("owner",page.extras?.first).put("scope","$name/$view/${page.heading}/${page.query}/${page.seasons.getOrNull(page.seasonIndex)?.first}")
                .put("homeServers",page.homeServers).put("homeOwner",page.homeOwner)
                .put("homeProfile",source.homeProfile).put("homeVisit",source.homeVisit).put("homeLookup",page.homeLookup).put("homeGuide",page.homeGuide).put("linkedDetails",page.linkedDetails)
                .put("libraryIndex",source.libraryIndex(page))
                .put("seasons",org.json.JSONArray(page.seasons.map { it.second })).put("seasonWatched",org.json.JSONArray(page.seasonWatched)).put("seasonIndex",page.seasonIndex).put("seriesTitle",page.heading).put("shelfTitle",page.heading)
                .put("children",page.nested && page.query==null && !page.heading.startsWith("Search · ")).put("serverKeys",org.json.JSONArray(source.serverKeys)).put("currentServerKey",source.currentServerKey).put("serverLabels",org.json.JSONArray(source.serverLabels)).put("providerTools",true).put("hidden",org.json.JSONArray(source.hidden)).put("searchTerm",page.heading.removePrefix("Search · ").takeIf { page.heading.startsWith("Search · ") }).put("filling",page.filling).put("query",page.query).put("preferences",preferences()).put("servicesAvailable",true).put("serviceView",source.serviceView).put("layoutScope",source.layoutScope).put("layout",source.layout).put("directory",page.directory).put("profileName",source.profile).put("avatar",source.avatar).put("guideRevision",guideRevision).put("guide",page.guide?.let { org.json.JSONArray(it) }).put("view",view)
                .put("vc1Hardware",com.timstephens24.felzy.mpv.Vc1Decoder.available)
                .put("fireCube3",android.os.Build.MODEL == "AFTGAZL" && android.os.Build.DEVICE == "gazelle")
                .put("canSwitchIcon",canSwitchIcon).put("framedIcon",canSwitchIcon && framedIcon())
                .put("hasLiveTV",source.hasLiveTV).put("canCast",true).put("localCopies",source.localState()).put("musicSections",org.json.JSONArray(source.musicSections)).put("sectionKeys",org.json.JSONArray(source.sectionKeys)).put("libraries",org.json.JSONArray(source.libraries)).put("rows",rows).put("name",name).put("nav",nav).put("version",revision).put("appVersion",host.packageManager.getPackageInfo(host.packageName,0).versionName)
                .put("empty",when { page.tab==4 -> "No Explore titles available. Select Explore to retry."; page.tab==0 -> "No titles loaded. Select Home to retry or open a library."; page.heading=="Favorites" -> "No favorites"; page.heading.equals("Watch history",true) -> "No recent plays"; else -> "No titles available" })
                .toString().also { homeJson = it }
        }
    }
    @Volatile private var providers: Providers? = null
    private var initialLink: LauncherLink? = null

    fun launchTitle(link: LauncherLink) {
        val request = link.request
        if (request is com.timstephens24.felzy.links.DeepLink.ExternalPlayerReturn) {
            ExternalVideo.consume(request.url)
            return
        }
        val source = providers
        if (source == null) initialLink = link
        else source.launchTitle(link, ::endPlayer)
    }
    fun signIn(id:Int,address:String,user:String,password:String) {
        host.runOnUiThread { providers?.signIn(id,address.trim(),user.trim(),password) }
    }
    fun voice(value:String?) {
        if(value.isNullOrBlank()) providers?.searchTitles() else providers?.results(value.trim().take(120))
    }
    fun bitmap(id: Int) = providers?.bitmap(id)

    private fun repaint() {
        dirty.set(true)
        redraw?.invoke()
    }
    private var closed = false
    private val dirty = java.util.concurrent.atomic.AtomicBoolean()
    var playbackChanged: ((Boolean) -> Unit)? = null
    var redraw: (() -> Unit)? = null

    fun takeUpdate() = dirty.getAndSet(false)

    private fun update(page: LivePage?) {
        synchronized(this) {
            if (closed) return
            revision = nextRevision.incrementAndGet()
            homeJson = null
            live = page
            dirty.set(true)
        }
        clip.set(host,0,0)
        redraw?.invoke()
    }
    private val clip = Clip()
    private var playingSource: PlaySource? = null
    private var playerTitle: String? = null
    private var playingId = 0
    private fun PlaySource.isLiveStream() = url?.contains(".m3u8") == true && !canTranscode
    fun hasRecordedVideo() = playingSource?.let { !it.music && !it.isLiveStream() } == true
    fun hasPlayback() = playerTitle != null
    fun autoPip() = !listening && hasPlayback() && preferences().optBoolean("autoPip",false)
    private var listening=false
    fun backgroundAudio(active:Boolean) {
        if(listening==active)return
        listening=active
        clip.backgroundAudio(active)
        if(!active)host.stopService(android.content.Intent(host,com.timstephens24.felzy.rnlab.ListeningService::class.java))
    }
    fun foreground(value: Boolean) {
        if(value)backgroundAudio(false)
        providers?.foreground(value)
        if (!value && !listening) endPlayer()
    }

    @Synchronized private fun tick(id: Int) {
        if (id != playingId || playerTitle == null) return
        if (clip.ready()) {
            if (sleepDeadline > 0 && android.os.SystemClock.elapsedRealtime() >= sleepDeadline) {
                sleepDeadline = 0L
                if (!clip.paused()) clip.control(host,"pause")
            }
            if (providers?.progress(clip.position(), clip.duration(), clip.paused(), clip.ended()) == true && !clip.ended()) {
                finishPlayer(clip.ended())
                return
            }
        }
        repaint()
    }

    private var sleepDeadline = 0L
    @Synchronized private fun startPlayer(input: PlaySource, resume: Boolean) {
        val minutes = preferences().optInt("sleep").coerceIn(0,120)
        sleepDeadline = if (minutes > 0) android.os.SystemClock.elapsedRealtime() + minutes * 60000L else 0L
        if (closed || host.isFinishing || host.isDestroyed || playerTitle != null) return
        playingSource = input
        playerTitle = input.title
        providers?.playback(true)
        clip.trimArtwork = Runnable { providers?.trimPlaybackArtwork() }
        playbackChanged?.invoke(true)
        val id = ++playingId
        clip.start(host,0,input,resume,{ host.runOnUiThread { tick(id) } },::endPlayer)
        repaint()
    }

    @Synchronized fun endPlayer() = finishPlayer(false)

    private fun finishPlayer(ended: Boolean) {
        if (playerTitle == null) return
        backgroundAudio(false)
        playingSource = null
        playerTitle = null
        playbackChanged?.invoke(false)
        ++playingId
        clip.set(host,0,0)
        host.runOnUiThread {
            providers?.stopped(ended)
            if (playerTitle == null) providers?.playback(false)
            synchronized(this@ClientHost) {
                homeJson = null
                revision = nextRevision.incrementAndGet()
            }
            repaint()
        }
    }

    @Synchronized fun media(event: KeyEvent): Boolean {
        if (playerTitle == null) return false
        val action = when (event.keyCode) {
            KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> "toggle"
            KeyEvent.KEYCODE_MEDIA_PLAY -> "play"
            KeyEvent.KEYCODE_MEDIA_PAUSE -> "pause"
            KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> "forward"
            KeyEvent.KEYCODE_MEDIA_REWIND -> "rewind"
            KeyEvent.KEYCODE_MEDIA_STOP -> "back"
            else -> return false
        }
        if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) {
            if (clip.isFull()) clip.full(host,false)
            if (action == "back") endPlayer() else clip.control(host,action)
        }
        return true
    }

    private fun playerInput(action:String) {
        when {
            action=="stop" || action=="back" -> endPlayer()
            action.startsWith("seek:") -> clip.seek(action.substringAfter(':').toInt())
            else -> clip.control(host,action)
        }
    }

    fun close() {
        backgroundAudio(false)
        synchronized(this) { closed = true }
        providers?.close()
        clip.set(host,0,0)
    }
    fun resize() = host.window.decorView.post { clip.resize(host) }

    @Synchronized
    fun scene(input: String, width: Int, height: Int, px: Float, py: Float): String {
        val action=input
        if (openingLibrary) {
            if (action == "back") host.runOnUiThread { libraryRequest?.cancel() }
            return "library-loading"
        }
        if (!initialized) {
            initialized = true
            host.runOnUiThread {
                if (!closed) providers = Providers(host, ::repaint, ::startPlayer, ::update, { playerTitle == null }, ::playerInput).also {
                    it.refreshProfile = {
                        synchronized(this@ClientHost) { homeJson=null }
                        repaint()
                    }
                    it.restore(initialLink)
                    initialLink = null
                }
            }
        }
        if (playerTitle != null) {
            val source = playingSource ?: return ""
            when {
                action=="back" || action=="next" || action.startsWith("queue:") -> {
                    finishPlayer(source.music && clip.ended())
                    if(action!="back") {
                        val chosen=action.substringAfter(':',"").toIntOrNull() ?: (source.queueIndex+1)
                        host.runOnUiThread { providers?.startNext(source,chosen) }
                    }
                    return scene("",width,height,0f,0f)
                }
                action.startsWith("dvOverlay:") -> clip.playerOverlay(action=="dvOverlay:on")
                action.startsWith("diagnostics:") -> clip.diagnosticsEnabled(action=="diagnostics:on")
                action.startsWith("preview:") -> source.previewKey=action.substringAfter(':')
                action.startsWith("sleep:") -> {
                    val minutes=action.substringAfter(':').toInt().coerceIn(0,120)
                    sleepDeadline=if(minutes==0)0L else android.os.SystemClock.elapsedRealtime()+minutes*60000L
                }
                action.startsWith("quality:") && source.canTranscode -> {
                    val seconds=clip.position()
                    finishPlayer(false)
                    host.runOnUiThread { providers?.changeQuality(source,action.substringAfter(':'),seconds) }
                    return scene("",width,height,0f,0f)
                }
                action.startsWith("jump:") -> clip.seek(action.substringAfter(':').toDouble().toInt().coerceIn(0,clip.duration()))
                action.startsWith("videoDim:") -> {
                    val d=action.substringAfter(':').toDoubleOrNull()
                    if(d!=null && d in 0.0..0.85 && preferences().optBoolean("rememberBrightness")){
                        settingsStore.edit().putString("preferences",preferences().put("videoDim",d).toString()).apply()
                        homeJson=null
                    }
                }
                action.startsWith("remember:") -> {
                    val p=preferences().put("playerChanges",action.substringAfter(':'))
                    settingsStore.edit().putString("preferences",p.toString()).apply()
                    homeJson=null
                }
                action.startsWith("osd:") || action=="toggle" || action=="pause" || action=="play" -> clip.control(host,action)
            }
            val data=org.json.JSONObject(clip.catalog()).put("supportsDiagnostics",true).put("dvLevels",clip.dvLevelsSession())
            clip.diagnostics()?.let { json ->
                val stats=org.json.JSONObject(json)
                stats.put("system",org.json.JSONArray(systemStats()))
                stats.put("buffer",clip.cacheStats())
                clip.dropStats().takeIf { it.isNotEmpty() }?.let { data.put("dropSummary",it.substringAfter(" · ")) }
                data.put("diagnostics",stats)
            }
            data.put("awaitContext",!data.has("gpu")).put("previewKey",source.previewKey).put("picture",providers?.still(source) ?: 0)
            if(source.previewKey.startsWith("chapters:")) {
                source.previewKey.substringAfter(':').toIntOrNull()?.let { selected ->
                    val handles=org.json.JSONObject()
                    for(i in maxOf(0,selected-4)..minOf(source.chapters.lastIndex,selected+4))
                        handles.put(i.toString(),providers?.chapterStill(source,i) ?: 0)
                    data.put("chapterPictures",handles)
                }
            }
            if (source.chapters.isNotEmpty()) data.put("chapters",org.json.JSONArray().apply { source.chapters.forEach { put(org.json.JSONObject().put("title",it.first).put("time",it.second)) } })
            if (source.canTranscode) data.put("qualities",org.json.JSONArray(listOf("Original","2 Mbps","3 Mbps","4 Mbps","8 Mbps","10 Mbps","12 Mbps","20 Mbps")))
            data.put("quality",source.quality).put("markers",org.json.JSONArray(source.markers))
            return "@"+data.put("id",playingId).put("music",source.music).put("title",playerTitle).put("series",source.series).put("episodeLabel",source.episodeLabel).put("playerLogo",providers?.playbackLogo(source) ?: 0).put("summary",providers?.synopsis(source))
                .put("library",source.library).put("provider",source.provider).put("preferences",preferences())
                .put("queue",org.json.JSONArray(source.queue)).put("queueIndex",source.queueIndex).put("ready",clip.ready()).put("ended",clip.ended())
                .put("roomPosition",clip.roomPosition()).put("position",clip.position()).put("duration",clip.duration()).put("paused",clip.paused())
                .put("live",source.isLiveStream()).put("buffering",clip.buffering())
                .put("info",org.json.JSONArray().apply {
                    put(source.castService ?: providers?.serviceName);put(source.quality);put(clip.outputStatus());put(clip.cacheStats());put(clip.dropStats())
                    data.optJSONArray("details")?.let { details -> for(i in 0 until details.length())put(details.getString(i)) }
                }).toString()
        }
        providers?.accessPage?.let { panel ->
            if(action.startsWith("access:")){
                val parts=action.split(':')
                host.runOnUiThread { providers?.accessAction(parts[1].toInt(),parts[2].toInt()) }
            }
            return "!"+panel
        }
        live?.let { page ->
            // A season change can replace episode indices with trailer indices before JS repaints.
            if (action.startsWith("page:")) {
                val payload = action.removePrefix("page:")
                if (payload.substringBefore(':').toIntOrNull() != revision) return home(page,"")
                val request=payload.substringAfter(':',"")
                if (request.startsWith("media:")) {
                    val target=request.removePrefix("media:")
                    val id=android.net.Uri.decode(target.substringBefore(':'))
                    val command=target.substringAfter(':',"")
                    val index=command.substringAfterLast(':').toIntOrNull() ?: return home(page,"")
                    if (id.isBlank() || page.cards.getOrNull(index)?.mediaId != id) {
                        android.util.Log.w("FelzyBeta","Rejected stale media selection")
                        return home(page,"")
                    }
                    return home(page,command)
                }
                return home(page,request)
            }
            return home(page,action)
        }
        if(action.startsWith("service:"))host.runOnUiThread { providers?.firstService(action.substringAfter(':').toInt()) }
        if(action=="back")host.runOnUiThread { host.moveTaskToBack(true) }
        return "welcome"
    }
}
