package com.timstephens24.felzy.lab

import com.timstephens24.felzy.model.MediaBrowserDialect
import com.timstephens24.felzy.backend.*
import com.timstephens24.felzy.model.MediaDisplayCriteria
import com.timstephens24.felzy.model.MediaSourceInfo
import com.timstephens24.felzy.model.MediaItem
import com.timstephens24.felzy.model.MediaKind
import com.timstephens24.felzy.model.MediaPart
import com.timstephens24.felzy.model.MediaVersion
import com.timstephens24.felzy.model.BackendKind
import com.timstephens24.felzy.model.LibraryQuery
import com.timstephens24.felzy.plex.tv.jsonResponse
import com.timstephens24.felzy.playback.resolve.FakeHttp
import kotlinx.coroutines.test.runTest
import kotlin.test.*

class ProviderBackendTest {
    @Test fun combinedShelfUpgradeMatchesOnlyIncludedAccountPrefixes() {
        val aliases=mapOf("Jellyfin · Reader · Zeus" to "Jellyfin · Zeus")
        val title="Jellyfin · Reader · Zeus · Recently Added TV"
        val expected="Jellyfin · Zeus · Recently Added TV"
        assertEquals(expected,homeShelfTitle(title,aliases))
        assertEquals(expected,homeShelfTitle(expected,aliases))
        assertEquals(title,homeShelfTitle(title,emptyMap()))
        for(other in listOf("Emby · Reader · Zeus", "Jellyfin · Child · Zeus", "Jellyfin · Reader · Zeus II")){
            val row=other+" · Continue Watching"
            assertEquals(row,homeShelfTitle(row,aliases))
        }
    }

    @Test fun launcherLinksKeepServerAndActionSeparate() {
        val play = LauncherLink(com.timstephens24.felzy.links.DeepLink.Play(com.timstephens24.felzy.links.PlayTarget.Item(com.timstephens24.felzy.model.ServerId("plex-1"), "123")))
        assertEquals(play, LauncherLink.parse("felzy://play?server=plex-1&id=123"))
        assertEquals(play.copy(details=true), LauncherLink.parse("felzy://details?id=123&server=plex-1"))
        assertEquals(play, LauncherLink.parse("felzy://play?content_id=felzy_plex-1_123"))
        for (url in listOf("https://play?server=x&id=123", "felzy://details?id=123", "felzy://play?server=x&id=",
            "felzy://play?server=x&id=1&id=2", "felzy://play?server=x&id=..%2Fsecret",
            "felzy://play?server=x&id=1&profile=owner&pin=1234", "felzy://play/path?server=x&id=1")) {
            assertNull(LauncherLink.parse(url), url)
        }
    }

    @Test fun launcherCatalogDetailsAndBetaFiveRoutes() {
        for (type in listOf("movie", "show")) for (id in listOf("tmdb=18823", "imdb=tt1234567", "tvdb=43", "plex=abcd123")) {
            val query = "type=$type&$id&profile=Tim%20Test&mode=shuffle"
            val play = requireNotNull(LauncherLink.parse("felzy://play?$query"))
            assertEquals("Tim Test", play.request.profile)
            assertEquals(play.copy(details = true), LauncherLink.parse("felzy://details?$query"))
            assertEquals(com.timstephens24.felzy.links.PlayMode.SHUFFLE,
                (play.request as com.timstephens24.felzy.links.DeepLink.Play).mode)
        }
        for (route in listOf("open", "open?profile=Tim", "live?channel=ABC&server=host&start=live",
            "live?channel=7&start=beginning", "external-player/success/123?position=20", "external-player/cancel/123",
            "external-player/error/123", "play?server=x&id=1&profile=owner&mode=next")) {
            val url = "felzy://$route"
            assertEquals(requireNotNull(com.timstephens24.felzy.links.DeepLink.parse(url)), requireNotNull(LauncherLink.parse(url)).request)
        }
        for (route in listOf("play?type=movie&tmdb=no", "details?type=show&imdb=invalid", "play?type=movie&tmdb=2&id=3&server=x",
            "open?profile=", "live?channel=7&start=bad", "external-player/success", "open?profile=a&profile=b",
            "play?server=x&id=1&mode=bad", "details?server=x&id=1&content_id=felzy_x_1"))
            assertNull(LauncherLink.parse("felzy://$route"))
    }

    @Test fun launcherProfileSelectionDoesNotGuess() {
        data class User(val id: String, val name: String, val locked: Boolean)
        val users = listOf(User("one", "Tim", true), User("two", "Tim", false))
        fun select(ref: String) = com.timstephens24.felzy.links.matchLinkProfile(users, ref, { it.id }, { it.id }, { it.name })
        assertNull(select("TIM"))
        assertNull(select("missing"))
        assertEquals(users.first(), select("ONE"))
        assertEquals(true, select("one")?.locked)
    }

    @Test fun launcherReturnsRequireTheExactPlayerSession() {
        val service = com.timstephens24.felzy.playback.players.ExternalPlayerService
        val links = service.returnLinks("unique-session")
        fun result(url:String) = service.pendingResult(url, "unique-session", 90000L, false)
        assertNull(result(links.success + "-other"))
        assertNull(result(links.success + "/extra"))
        assertNull(result("felzy://play?server=one&id=2"))
        assertEquals(12000L, result(links.cancel + "?position=12&duration=90")?.positionMs)
        assertEquals(false, result(links.success)?.completed)
        assertEquals(true, result(links.error)?.error)
    }

    @Test fun subtitleColorMigrationOnlyAcceptsRgb() {
        fun color(hex:String) = PreviousSettings.convert(mapOf("subtitle_text_color" to "\"$hex\""))["text"]?.toString()
        assertEquals("\"Medium Grey\"",color("#808080"))
        assertEquals("\"#ABCDEF\"",color("#abcdef"))
        assertNull(color("#12345678"))
    }

    @Test fun plexScheduleVerifiesRemovalAndDoesNotDeleteTheRule() = runTest {
        val menu=RecordingMenu()
        val dvr=com.timstephens24.felzy.livetv.FakeLiveTv()
        var active=true
        dvr.rules={ _,_-> listOf(com.timstephens24.felzy.livetv.MediaSubscription(key="8",title="Show")) }
        dvr.scheduled={ if(active)listOf(com.timstephens24.felzy.livetv.MediaGrabOperation(id="7")) else emptyList() }
        dvr.cancel={ assertEquals("7",it) }
        suspend fun run(ticket:String?=null)=menu.run(dvr,true,ticket){true}
        suspend fun ticket()=(kotlinx.serialization.json.Json.parseToJsonElement(run()[1]) as kotlinx.serialization.json.JsonObject)
            .getValue("ticket").toString().trim('"')
        assertFails { run(ticket()) }
        dvr.cancel={ active=false }
        assertEquals(listOf("removed"),run(ticket()))
        assertEquals(2,run().size)
        dvr.scheduled={ error("offline") }
        assertFails { run() }
    }

    @Test fun adminActionsRequireCurrentPermissionAndSingleUseTicket() = runTest {
        for(server in listOf("Plex-test","Jellyfin","Emby")) {
            val admin=ServerAdmin()
            val plex=server.startsWith("Plex")
            var allowed=false
            var online=true
            val writes=mutableListOf<String>()
            var menu=server
            suspend fun run(suffix:String="")=admin.run("tasks:$menu$suffix",server,"Example","abc",{true}) { path,method ->
                check(online)
                val data=when(path) {
                    "/butler" -> """{"ButlerTasks":{"ButlerTask":[{"name":"BackupDatabase"},{"name":"AutomaticUpdates"}]}}"""
                    "/library" -> if(allowed)"""{"MediaContainer":{"Directory":[]}}""" else throw SecurityException()
                    "/library/sections" -> """{"MediaContainer":{"Directory":[{"key":"1","title":"Films"}]}}"""
                    "/Users/abc" -> """{"Id":"abc","Policy":{"IsAdministrator":$allowed}}"""
                    "/ScheduledTasks" -> """[{"Id":"z","Name":"Scan","State":"Idle"},{"Id":"../bad","Name":"Bad"}]"""
                    else -> { writes.add("$method $path"); "{}" }
                }
                kotlinx.serialization.json.Json.parseToJsonElement(data)
            }
            assertTrue("denied" in run())
            allowed=true
            suspend fun ticket():String {
                val rows=run()["tasks"] as kotlinx.serialization.json.JsonArray
                return (rows.single() as kotlinx.serialization.json.JsonObject).getValue("ticket").toString().trim('"')
            }
            val verb=if(plex)"scan" else "start"
            val stale=":$verb:${ticket()}"
            allowed=false
            assertTrue("denied" in run(stale))
            allowed=true
            assertTrue("failed" in run(stale))
            val valid=":$verb:${ticket()}"
            assertTrue("tasks" in run(valid))
            assertTrue("failed" in run(valid))
            assertTrue("failed" in run(":bad:${ticket()}"))
            online=false
            assertTrue("failed" in run())
            if(plex) {
                online=true
                menu="Butler-test"
                val revoked=":start:${ticket()}"
                allowed=false
                assertTrue("denied" in run(revoked))
                allowed=true
                for(action in listOf("start","stop"))assertTrue("tasks" in run(":$action:${ticket()}"))
                assertEquals(listOf("GET /library/sections/1/refresh","POST /butler/BackupDatabase","DELETE /butler/BackupDatabase"),writes)
            } else assertEquals(listOf("POST /ScheduledTasks/Running/z"),writes)
        }
    }

    @Test fun homeSourceIdsSeparateProvidersMembersAndLocalVaults() {
        fun account(dialect:MediaBrowserDialect,user:String)=Account("","srv","Same",
            com.timstephens24.felzy.jellyfin.JellyfinConnection(id="connection",baseUrl="https://server.invalid",
                serverName="Same",serverMachineId="srv",userId=user,userName="Same",accessToken="sample",
                deviceId="test",dialect=dialect,createdAt=0))
        val jelly=account(MediaBrowserDialect.JELLYFIN,"parent")
        val emby=account(MediaBrowserDialect.EMBY,"parent")
        val child=account(MediaBrowserDialect.JELLYFIN,"child")
        val plex=Account("parent","srv","Same")
        val ids=listOf(jelly,emby,child,plex,Account("child","srv","Same"),Account("parent","other","Same"))
            .map { it.homeIdentity("first") }+jelly.homeIdentity("second")
        assertEquals(7,ids.toSet().size)
        assertEquals(jelly.homeIdentity("first"),Account.decode(jelly.encode()).homeIdentity("first"))
        assertTrue(ids.none { "parent" in it||"sample" in it })
    }

    @Test fun mixedHomeKeepsSameLocalIdOnItsOwnFeed() = runTest {
        val http=FakeHttp(this,handler={ request ->
            val host=request.url.host
            val path=request.url.encodedPath
            val label=host.substringBefore('.')
            val body=when {
                path=="/api/v2/resources" ->
                    """[{"name":"Plex","provides":"server","clientIdentifier":"srv","accessToken":"server-token",
                       "connections":[{"protocol":"https","address":"plex.invalid","port":443,"uri":"https://plex.invalid","local":true,"relay":false,"IPv6":false}]}]"""
                host=="plex.invalid" -> {
                    assertFalse(request.headers["Authorization"].orEmpty().contains("browser-token"))
                    when(path){
                        "/library/sections" -> """{"MediaContainer":{"Directory":[{"key":"1","title":"Movies","type":"movie"}]}}"""
                        "/hubs/promoted","/hubs" -> """{"MediaContainer":{"Hub":[{"title":"Featured","Metadata":[{"ratingKey":"7","type":"movie","title":"Featured"}]}]}}"""
                        "/library/recentlyAdded","/hubs/continueWatching/items","/library/metadata/123" ->
                            """{"MediaContainer":{"Metadata":[{"ratingKey":"123","title":"plex","type":"movie","librarySectionID":1,"Guid":[{"id":"imdb://tt123"}]}]}}"""
                        else -> """{"MediaContainer":{}}"""
                    }
                }
                else -> {
                    assertTrue(label in setOf("jellyfin","emby"),"$host $path")
                    assertNull(request.headers["X-Plex-Token"])
                    val item="""{"Id":"123","Name":"$label","Type":"Movie","ProviderIds":{"Imdb":"tt123"}}"""
                    when {
                        path.endsWith("/Views") -> """{"Items":[{"Id":"1","Name":"Movies","Type":"CollectionFolder","CollectionType":"movies"}]}"""
                        path.endsWith("/Items/Latest") -> "[$item]"
                        path.endsWith("/Items/123") -> item
                        else -> """{"Items":[$item],"TotalRecordCount":1}"""
                    }
                }
            }
            jsonResponse(body)
        })
        val backend=ProviderBackend("device",this,"test","1.2.3",http.client)
        val feeds=mutableListOf<Feed>()
        try {
            feeds.add(backend.open(Account("account-token","srv","Plex")))
            for(dialect in listOf(MediaBrowserDialect.JELLYFIN,MediaBrowserDialect.EMBY)){
                val name=dialect.productName.lowercase()
                val browser=com.timstephens24.felzy.jellyfin.JellyfinConnection(id=name,baseUrl="https://$name.invalid",
                    serverName="Same",serverMachineId="srv",userId="parent",userName="Reader",
                    accessToken="browser-token-$name",deviceId="device",dialect=dialect,createdAt=0)
                feeds.add(backend.open(Account("","srv","Same",browser)))
            }
            val labels=listOf("plex","jellyfin","emby")
            for((i,feed) in feeds.withIndex()){
                val home=feed.loadHome(combined=true)
                val card=home.cards.first { it.section.startsWith("Recently Added") }
                assertEquals("123",card.mediaId)
                assertEquals(labels[i],card.title)
                assertTrue(card.ratingIds.orEmpty().contains("tt123"),labels[i])
                assertEquals(labels[i],feed.lookup("123")?.title)
            }
        }finally{
            feeds.forEach { it.close() }
            backend.close()
        }
    }

    @Test fun laterMigrationRespectsExplicitChoices() {
        val old = mapOf("specials_ordering" to "\"airDate\"", "hdr_sdr_conversion" to "\"player\"",
            "video_player_navigation_enabled" to "false")
        val merged = PreviousSettings.merge(old, kotlinx.serialization.json.buildJsonObject {
            put("hdrConversion", kotlinx.serialization.json.JsonPrimitive("Device"))
        })
        assertEquals("\"Air date\"",merged["specialsOrder"].toString())
        assertEquals("\"Device\"",merged["hdrConversion"].toString())
        assertEquals("false",merged["playerNavigation"].toString())
    }

    @Test fun importKeepsDeviceChoicesWithoutActivatingDeletion() {
        val old = mapOf("allow_casting" to "false", "auto_pip" to "true",
            "gesture_volume_swipe" to "false", "download_on_wifi_only" to "true",
            "auto_remove_watched_downloads" to "true", "match_content_frame_rate" to "false")
        val converted = PreviousSettings.convert(old)
        assertEquals("false", converted["allowCasting"].toString())
        assertEquals("true", converted["autoPip"].toString())
        assertEquals("false", converted["swipeVolume"].toString())
        assertEquals("true", converted["wifiOnly"].toString())
        assertEquals("false", converted["matchRate"].toString())
        assertEquals(null, converted["removeWatched"])
    }

    @Test fun upgradeKeepsExistingValuesAndExcludesSecrets() {
        val old = mapOf("grid_spacing" to "\"tight\"", "require_profile_selection_on_open" to "true",
            "theme_mode" to "\"plum\"", "volume" to "65.0", "video_zoom_scope" to "\"library\"",
            "audio_channel_limit" to "\"surround51\"", "visual_effects" to "\"reduced\"",
            "sub_ass_override" to "\"force\"", "dv_conversion_mode" to "\"dv81\"",
            "auto_skip_intro" to "true", "pinHash" to "\"secret\"", "mpv_config_text" to "\"private\"")
        val current = kotlinx.serialization.json.Json.parseToJsonElement("""{"ask":false,"volume":0}""") as kotlinx.serialization.json.JsonObject
        val merged = PreviousSettings.merge(old,current)
        assertEquals("false",merged["ask"].toString())
        assertEquals("0",merged["volume"].toString())
        assertEquals("\"Compact\"",merged["spacing"].toString())
        assertEquals("\"Plum\"",merged["theme"].toString())
        assertEquals("\"5.1\"",merged["channels"].toString())
        assertEquals("\"Per Library\"",merged["zoomScope"].toString())
        assertEquals("false",merged["effects"].toString())
        assertEquals("true",merged["skipIntro"].toString())
        assertEquals("\"Force\"",merged["ass"].toString())
        assertEquals("\"Profile 8.1\"",merged["dvProcessing"].toString())
        assertFalse(merged.toString().contains("secret") || merged.toString().contains("private"))
        assertEquals(merged,PreviousSettings.merge(old,merged))
    }

    @Test fun upgradePreservesOnlySupportedRelayAddresses() {
        val key = "watch_party_relay_url"
        assertTrue(key in PreviousSettings.keys)
        fun rows(url:String) = mapOf(key to kotlinx.serialization.json.JsonPrimitive(url).toString())
        for (bad in listOf("http://relay.example", "https://user@relay.example", "https://relay.example/?key=x",
            "https://relay.example:65536", "https://relay.example/#secret", "https://relay.example/" + "x".repeat(240)))
            assertFalse("relayUrl" in PreviousSettings.convert(rows(bad)))
        val saved = rows("https://relay.example:9443/party")
        assertEquals(saved[key],PreviousSettings.convert(saved)["relayUrl"].toString())
        val current = kotlinx.serialization.json.Json.parseToJsonElement("""{"relayUrl":""}""") as kotlinx.serialization.json.JsonObject
        assertEquals(current,PreviousSettings.merge(saved,current))
    }

    @Test fun previousPlaybackAndPalettePreserveExplicitChoices() {
        val old = mapOf("skip_intro_mode" to "\"off\"", "skip_credits_mode" to "\"auto\"",
            "remember_brightness_level" to "true", "remembered_brightness_level" to "0.5",
            "deinterlace_mode" to "\"film\"", "max_volume" to "175", "audio_normalization" to "true",
            "theme_mode" to "\"custom\"", "custom_theme_palette" to
                """{"bg":"#FF112233","surface":"123456","outline":"999999","text":"FFFFFF","textMuted":"888888","accent":"FFBB33"}""")
        val data=PreviousSettings.convert(old)
        assertEquals("\"Off\"",data["skipIntroMode"].toString())
        assertEquals("true",data["skipCredits"].toString())
        assertEquals("0.5",data["videoDim"].toString())
        assertEquals("175",data["maxVolume"].toString())
        assertEquals("true",data["loudness"].toString())
        assertEquals("\"Film\"",data["deinterlaceMode"].toString())
        assertEquals("\"#112233\"",data["customBackground"].toString())
        assertEquals("\"Custom\"",data["theme"].toString())
        val current=kotlinx.serialization.json.Json.parseToJsonElement("""{"skipIntro":true}""") as kotlinx.serialization.json.JsonObject
        assertFalse("skipIntroMode" in PreviousSettings.merge(old,current))
        assertFalse("customAccent" in PreviousSettings.convert(old + ("custom_theme_palette" to "{}")))
    }

    @Test fun upgradeRequiresTheOriginalProfilePin() {
        val profile=UpgradeProfile("local-test","Fixture",com.timstephens24.felzy.profiles.computePinHash("2468"))
        assertFalse(profile.unlocks(""))
        assertFalse(profile.unlocks("1111"))
        assertTrue(profile.unlocks("2468"))
    }

    @Test fun localMediaEndpoints() {
        for (url in listOf("http://192.168.1.2:8096","http://10.1.2.3:9010/sub","http://media.local","https://media.example.org"))
            assertTrue(mediaEndpoint(url))
        for (url in listOf("http://10.example.org","http://172.32.0.1","http://media.local:65536","http://user@media.local"))
            assertFalse(mediaEndpoint(url))
    }

    @Test fun discoverCardsKeepCloudKeysSeparateFromPlaybackIds() {
        val raw=kotlinx.serialization.json.Json.parseToJsonElement("""{"type":"movie","ratingKey":"456","guid":"plex://movie/abc","title":"Example","year":2025}""") as kotlinx.serialization.json.JsonObject
        val card=requireNotNull(exploreItem(raw))
        assertEquals("discover-movie-abc",card.id)
        assertEquals("plex://movie/abc",card.guid)
        assertEquals(2025,card.year)
        assertNull(exploreItem(kotlinx.serialization.json.JsonObject(raw-"title")))
        assertNull(exploreItem(kotlinx.serialization.json.JsonObject(raw-"type")))
    }

    @Test fun guideRecordingHonorsPolicyAndIndependentTimers() {
        val show = com.timstephens24.felzy.livetv.LiveTvProgram(title="Show",guid="abc",beginsAt=10,endsAt=20,isSeries=true)
        for (series in listOf(false,true)) {
            assertTrue(show.canSchedule(true,series,15))
            assertFalse(show.canSchedule(false,series,15))
            assertFalse(show.canSchedule(true,series,20))
            assertFalse(show.copy(guid=null).canSchedule(true,series,15))
            assertEquals(series,show.copy(subscriptionId="timer").canSchedule(true,series,15))
            assertEquals(!series,show.copy(seriesTimerId="rule").canSchedule(true,series,15))
        }
        assertFalse(show.copy(isSeries=false).canSchedule(true,true,15))
    }

    @Test fun previousPreferencesRespectTypesAndScope() {
        val saved = PreviousSettings.convert(mapOf(
            "match_content_resolution" to "false", "audio_passthrough" to "false",
            "audio_passthrough_formats" to """["dts","ac3"]""", "library_density" to "3",
            "episode_poster_mode" to "\"EPISODE_THUMBNAIL\"", "subtitle_sync_offset" to "-250",
            "active_app_profile_id" to "\"private\"", "seek_time_small" to "bad",
        ))
        assertEquals("false", saved["matchResolution"].toString())
        assertEquals("true", saved["displayDefaults"].toString())
        assertEquals("true", saved["dts"].toString())
        assertEquals("false", saved["truehd"].toString())
        for ((raw, expected) in mapOf("episodeThumbnail" to "Thumbnail", "seriesPoster" to "Series", "seasonPoster" to "Season")) {
            val converted = PreviousSettings.convert(mapOf("episode_poster_mode" to "\"$raw\""))
            assertEquals("\"$expected\"", converted["episodePoster"].toString())
        }
        assertEquals("3", saved["density"].toString())
        assertEquals("\"Thumbnail\"", saved["episodePoster"].toString())
        assertEquals("-0.25", saved["subtitleDelay"].toString())
        assertFalse("active_app_profile_id" in saved || "seek" in saved)
        assertEquals(listOf("2","1"), PreviousSettings.libraries("""["ab:1","a:2","a:1","a:2"]""","a"))
        assertTrue(PreviousSettings.libraries("bad","a").isEmpty())
    }

    @Test fun compatiblePlaybackUsesTheRequestedCopyAndStreamSession() {
        val base="https://example.test"
        val info=kotlinx.serialization.json.Json.parseToJsonElement("""
            {"PlaySessionId":"default","MediaSources":[
                {"Id":"one","TranscodingUrl":"/first"},
                {"Id":"two","TranscodingUrl":"/second?PlaySessionId=actual"},
                {"Id":"bad","TranscodingUrl":"//other.test/movie"}]}
        """) as kotlinx.serialization.json.JsonObject
        fun resolve(id:String)=compatibleStreamUrl(info,id,base) { base+it }
        assertEquals("$base/second?PlaySessionId=actual" to "actual",resolve("two"))
        assertEquals("$base/first" to "default",resolve("one"))
        assertFailsWith<UnsupportedStream> { resolve("missing") }
        assertFailsWith<UnsupportedStream> { resolve("bad") }
        assertFailsWith<UnsupportedStream> { compatibleStreamUrl(info,"one",base) { "https://other.test/first" } }
    }

    @Test fun offlineConflictUsesNewerPlaybackEvenAfterARewindOrCompletion() {
        val item = MediaItem("42", BackendKind.PLEX, MediaKind.MOVIE, lastViewedAt = 200L, viewOffsetMs = 12345L)
        assertEquals(12, item.newerDownloadResume(199999L))
        assertEquals(0, item.copy(viewOffsetMs = null).newerDownloadResume(199999L))
        assertNull(item.newerDownloadResume(200500L))
        assertNull(item.newerDownloadResume(201000L))
        assertNull(item.copy(lastViewedAt = null).newerDownloadResume(199999L))
    }

    @Test fun libraryWindowUsesAQuickFirstBatchAndRespectsServerCaps() {
        val window = LibraryWindow(0, true)
        fun batch(start: Int, size: Int) = com.timstephens24.felzy.model.LibraryPage(
            List(size) { MediaItem((start+it).toString(), BackendKind.PLEX, MediaKind.MOVIE) }, 532, start)
        assertEquals(120, window.limit)
        assertTrue(window.accept(batch(0, 90)))
        assertEquals(90, window.offset)
        assertEquals(500, window.limit)
        assertTrue(window.accept(batch(90,442)))
        assertFalse(window.more)
        assertEquals(532,window.offset)
        val repeated = LibraryWindow(0, true)
        assertTrue(repeated.accept(batch(0,120)))
        assertFalse(repeated.accept(batch(0,120)))
        assertFalse(repeated.more)
        assertEquals(500, LibraryWindow(0,false).limit)
    }

    @Test fun episodeCardUsesSeriesArtAndActualProgress() {
        val item = com.timstephens24.felzy.model.MediaItem(
            id = "ep", backend = com.timstephens24.felzy.model.BackendKind.PLEX,
            kind = com.timstephens24.felzy.model.MediaKind.EPISODE, title = "Orbit",
            grandparentTitle = "Stars", index = 3, parentIndex = 2, year = 2025,
            thumbPath = "/still", grandparentThumbPath = "/poster", grandparentArtPath = "/art",
            durationMs = 1200000, viewOffsetMs = 300000)
        val card = item.card("Next")
        assertEquals("Stars", card.title)
        assertTrue(card.subtitle.contains("S2 E3"))
        assertTrue(card.facts.contains("20 min"))
        assertEquals(25, card.percent)
        assertEquals("/poster", card.poster)
        assertEquals("/art", card.backdrop)
    }

    @Test fun tvOriginalRanksPixelsThenBitrateAndKeepsTiesStable() {
        val a=MediaVersion("a",3840,2160,bitrate=23730)
        val b=a.copy(id="b",bitrate=61458)
        val c=a.copy(width=1920,height=1080,bitrate=90000)
        val missing=b.copy(bitrate=95000,parts=listOf(MediaPart("missing",exists=false)))
        val card=MediaItem("movie",BackendKind.PLEX,MediaKind.MOVIE,mediaVersions=listOf(a,b)).card("Home")
        assertEquals(23730,card.forDisplay(false).facets["bitrate"])
        assertEquals(61458,card.forDisplay(true).facets["bitrate"])
        assertEquals(card.versions,card.forDisplay(true).versions)
        assertEquals(1,bestTvVersion(listOf(a,b,c,missing)))
        assertEquals(0,bestTvVersion(listOf(b,a)))
        assertEquals(0,bestTvVersion(listOf(b,b)))
        assertEquals(0,bestTvVersion(emptyList()))
    }

    @Test fun directPlayRestrictsOriginsAndKeepsResumeAndSidecars() {
        val base = "https://media.example.org"
        val movie = MediaItem("42", BackendKind.PLEX, MediaKind.MOVIE, viewOffsetMs = 54000)
        val result = PlaybackInitializationResult(emptyList(), "$base/file", subtitleSidecars =
            listOf("$base/sub.srt", "$base.other.example.org/sub").map {
                PlaybackSubtitleSidecar(null, SubtitleSidecar(it))
            })
        val source = directSource(base, movie, result)
        assertEquals(54000L, source.resumeMs)
        assertNull(source.doviProfile)
        val info = MediaSourceInfo("$base/file", emptyList(), emptyList(), emptyList(),
            displayCriteria = MediaDisplayCriteria(doviProfile = 7))
        assertEquals(7, directSource(base, movie, result.copy(mediaInfo = info)).doviProfile)
        val versions = listOf(MediaVersion("4k", width = 3840, height = 2160),
            MediaVersion("hd", width = 1920, height = 1080))
        val tracks=info.copy(
            audioTracks=listOf(9,17).map { com.timstephens24.felzy.model.MediaAudioTrack(it,index=it,selected=it==17) },
            subtitleTracks=listOf(32,47,93).map { com.timstephens24.felzy.model.MediaSubtitleTrack(it,index=it,
                selected=it==93,forced=false,key=if(it==47) "/library/streams/47" else null) })
        val resolved=directSource(base,movie,result.copy(mediaInfo=tracks))
        assertEquals(2,resolved.audioTrack)
        assertEquals(2,resolved.subtitleTrack)
        assertEquals(0,directSource(base,movie,result.copy(mediaInfo=tracks.copy(defaultSubtitleStreamIndex=-1))).subtitleTrack)
        val external=result.copy(mediaInfo=tracks.copy(defaultSubtitleStreamIndex=47),
            subtitleSidecars=listOf(PlaybackSubtitleSidecar(47,SubtitleSidecar("$base/sub.srt"))))
        assertEquals(-1,directSource(base,movie,external).subtitleTrack)
        val selected = result.copy(availableVersions = versions, selectedMediaIndex = 1)
        val hd = directSource(base, movie, selected)
        assertEquals(1920, hd.outputWidth)
        assertEquals(1080, hd.outputHeight)
        assertNull(hd.outputFps)
        val cropped = info.copy(displayCriteria = MediaDisplayCriteria(width = 1920, height = 800, fps = 23.976))
        val stream = directSource(base, movie, selected.copy(mediaInfo = cropped))
        assertEquals(800, stream.outputHeight)
        assertEquals(23.976, stream.outputFps)
        assertEquals("$base/sub.srt", source.subtitles.single().url)
        assertFailsWith<UnsupportedStream> { directSource(base, movie, result.copy(isTranscoding = true)) }
        for (url in listOf("file:///local", "http://media.example.org/part", "$base.evil.test/file", null)) {
            assertFailsWith<UnsupportedStream> { directSource(base, movie, result.copy(videoUrl = url)) }
        }
    }

    @Test fun nextEpisodeFollowsTheSeriesQueueAcrossSeasons() {
        val current = MediaItem("a", BackendKind.PLEX, MediaKind.EPISODE, grandparentId = "s", parentIndex = 1)
        val next = current.copy(id = "b", parentIndex = 2)
        val queue = listOf(current, current.copy(id = "other", grandparentId = "x"), next)
        assertEquals(next, followingEpisode(queue, current))
        assertNull(followingEpisode(queue, next))
        assertNull(followingEpisode(queue, current.copy(id = "missing")))
    }

    @Test fun plexLinkAndRestore() = runTest {
        val http = FakeHttp(this, handler = { request ->
            if (request.url.encodedPath == "/library/sections") assertEquals("1.2.3", request.headers["X-Plex-Version"])
            val body = when (request.url.encodedPath) {
                "/hubs", "/hubs/promoted" -> {
                    kotlinx.coroutines.delay(15000)
                    """{"MediaContainer":{}}"""
                }
                "/library/recentlyAdded" -> """{"MediaContainer":{"Metadata":[{"ratingKey":"42","type":"movie","title":"Orbit"}]}}"""
                "/hubs/continueWatching/items" -> """{"MediaContainer":{"Metadata":[{"ratingKey":"12","type":"episode","title":"Pilot"}]}}"""
                "/library/search" -> {
                    assertEquals("Orbit", request.url.parameters["query"])
                    assertEquals("movies,tv,otherVideos", request.url.parameters["searchTypes"])
                    """{"MediaContainer":{"SearchResult":[
                        {"Metadata":{"ratingKey":"42","type":"movie","title":"Orbit"}},
                        {"Metadata":{"ratingKey":"10","type":"show","title":"Orbit"}},
                        {"Metadata":{"ratingKey":"12","type":"episode","title":"In Orbit","parentIndex":1,"index":1}},
                        {},{"Metadata":{"ratingKey":"13","type":"track","title":"Orbit"}}]}}"""
                }
                "/api/v2/pins" -> """{"id":11,"code":"ABCD"}"""
                "/api/v2/pins/11" -> """{"authToken":"test-account"}"""
                "/api/v2/resources" -> """[{"name":"Home","provides":"server","clientIdentifier":"srv",
                    "accessToken":"test-server","owned":true,"connections":[{"protocol":"https","address":"example.org",
                    "port":443,"uri":"https://example.org","local":false,"relay":false,"IPv6":false}]}]"""
                "/library/sections/1/all" -> """{"MediaContainer":{"totalSize":3,"Metadata":[
                    {"ratingKey":"43","type":"movie","title":"First","lastViewedAt":100},
                    {"ratingKey":"44","type":"movie","title":"Second","lastViewedAt":200},
                    {"ratingKey":"45","type":"movie","title":"Third"}]}}"""
                "/library/metadata/10/children" -> """{"MediaContainer":{"Metadata":[
                    {"ratingKey":"11","type":"season","title":"Season 1","parentRatingKey":"10","index":1}]}}"""
                "/library/metadata/11/children", "/library/metadata/10/grandchildren" ->
                    """{"MediaContainer":{"totalSize":2,"Metadata":[
                    {"ratingKey":"12","type":"episode","title":"Part 1","grandparentRatingKey":"10","parentRatingKey":"11","parentIndex":1,"index":1},
                    {"ratingKey":"13","type":"episode","title":"Part 2","grandparentRatingKey":"10","parentRatingKey":"11","parentIndex":1,"index":2}]}}"""
                "/library/metadata/42" -> """{"MediaContainer":{"Metadata":[{"ratingKey":"42","type":"movie","title":"Orbit",
                    "Media":[{"id":11,"container":"mkv","Part":[{"id":7,"key":"/library/parts/7/file.mkv"}]}]}]}}"""
                "/library/sections" -> """{"MediaContainer":{"Directory":[{"key":"1","title":"Films","type":"movie"}]}}"""
                else -> """{"MediaContainer":{}}"""
            }
            jsonResponse(body)
        })
        val backend = ProviderBackend("test-device", this, "test", "1.2.3", http.client)
        try {
            val pin = backend.plex.createPin(false)
            assertEquals("ABCD", pin.code)
            val token = assertNotNull(backend.plex.checkPin(pin.id))
            val saved = Account(token, "srv", "Home").encode()
            val feed = backend.open(Account.decode(saved))
            try {
                assertEquals("Films", feed.libraries.single().title)
                val fallback = feed.plexHomeFallback().single()
                assertEquals(listOf("43", "44", "45"), fallback.items.map { it.id })
                assertEquals("addedAt:desc", http.requests.last { it.url.encodedPath == "/library/sections/1/all" }.url.parameters["sort"])
                val merged=feed.loadHome(combined=true)
                assertEquals(listOf("Continue Watching","Recently Added"),merged.cards.map { it.section })
                val home = kotlinx.coroutines.withTimeout(6000L) { feed.loadHome() }
                assertEquals(listOf("Continue Watching", "Recently Added"), home.cards.map { it.section })
                assertFalse(home.reusable)
                assertEquals(listOf("42", "10", "12"), feed.search("Orbit").map { it.id })
                assertTrue(feed.image("/library/metadata/1/thumb", 240, 360).isNotEmpty())
                assertEquals("/photo/:/transcode", http.requests.last().url.encodedPath)
                assertEquals("Felzy Beta", http.requests.last().headers["X-Plex-Product"])
                assertEquals("240", http.requests.last().url.parameters["width"])
                val video = feed.resolve(MediaItem("42", BackendKind.PLEX, MediaKind.MOVIE))
                assertTrue(video.url!!.startsWith("https://example.org/library/parts/7/file.mkv"))
                assertEquals(listOf("44","43"), feed.recentlyViewed().map { it.id })
                val request = http.requests.last { it.url.encodedPath == "/library/sections/1/all" }
                assertEquals("lastViewedAt:desc", request.url.parameters["sort"])
                val season = feed.children("10").single()
                assertTrue(season.isSeason)
                val episodes = feed.children(season.id)
                assertEquals("13", feed.nextEpisode(episodes.first())?.id)
                assertNull(feed.nextEpisode(episodes.last()))
                val movie = MediaItem("42", BackendKind.PLEX, MediaKind.MOVIE)
                val withoutClient = Viewing(movie, null, this)
                withoutClient.sample(100, 100, false)
                assertFalse(withoutClient.stop())
                assertTrue(http.requests.none { it.url.encodedPath.contains("timeline") ||
                    it.url.encodedPath.contains("scrobble") })
                val normal = Viewing(movie, feed.plex, this)
                normal.sample(20, 100, false)
                testScheduler.runCurrent()
                normal.sample(40, 100, true)
                testScheduler.runCurrent()
                assertTrue(normal.stop())
                assertFalse(normal.stop())
                val timeline = http.requests.filter { it.url.encodedPath == "/:/timeline" }
                assertEquals(listOf("playing","paused","stopped"), timeline.map { it.url.parameters["state"] })
                assertEquals("40000", timeline.last().url.parameters["time"])
                feed.replayDownload(movie, 48000L, 1700000000000L)
                val replay = http.requests.last().url.parameters
                assertEquals("stopped", replay["state"])
                assertEquals("1", replay["offline"])
                assertEquals("1700000000", replay["updated"])
                assertEquals("48000", replay["time"])
                val end = Viewing(movie, feed.plex, this)
                end.sample(99,100,false)
                testScheduler.runCurrent()
                assertTrue(end.stop())
                assertEquals(1, http.requests.count { it.url.encodedPath == "/:/scrobble" })
            } finally { feed.close() }
        } finally { backend.close() }
    }

    @Test fun embyConnectAllowsOnlyPrivateIpHttpAfterServerCheck() = runTest {
        val http = FakeHttp(this, handler = { request ->
            if (request.url.host == "192.168.1.42") {
                assertEquals("http", request.url.protocol.name)
                assertEquals(null, request.headers["X-Connect-UserToken"])
                return@FakeHttp when (request.url.encodedPath) {
                    "/System/Info/Public" -> jsonResponse("""{"Id":"server","ServerName":"Home","Version":"4.9.0.0","ProductName":"Emby Server"}""")
                    "/Connect/Exchange" -> {
                        assertEquals("fake-grant", request.headers["X-Emby-Token"])
                        jsonResponse("""{"LocalUserId":"member","AccessToken":"session"}""")
                    }
                    "/Users/member" -> jsonResponse("""{"Name":"Reader"}""")
                    else -> error("Unexpected local endpoint")
                }
            }
            assertEquals("https", request.url.protocol.name)
            assertEquals("connect.emby.media", request.url.host)
            when (request.url.encodedPath) {
                "/service/user/authenticate" -> jsonResponse("""{"AccessToken":"fake-token","User":{"Id":"reader"}}""")
                "/service/servers" -> jsonResponse("""[{"Name":"Home","SystemId":"server","AccessKey":"fake-grant","LocalAddress":"http://192.168.1.42:8096","Url":"https://media.example.org"},{"Url":"http://example.org","LocalAddress":"http://203.0.113.1:8096"}]""")
                else -> error("Unexpected endpoint")
            }
        })
        val backend = ProviderBackend("test-device", this, "test", "1.2.3", http.client)
        try {
            val choices = backend.embyServers("someone", "fake-password")
            assertEquals(listOf("https://media.example.org","http://192.168.1.42:8096"), choices.map { it.address })
            val invalid = ProviderBackend.ConnectServer("Home", "http://media.local:8096", "server", "reader", "fake-grant")
            assertFailsWith<IllegalArgumentException> { backend.exchange(invalid) }
            assertEquals(2, http.requests.size)
            backend.exchange(choices.last())
        } finally { backend.close() }
    }

    @Test fun mediaBrowserLoginAndRestore() = runTest {
        for (dialect in listOf(MediaBrowserDialect.JELLYFIN, MediaBrowserDialect.EMBY)) {
            var manage=false
            var cancelled=false
            val deletes=mutableListOf<String>()
            val http = FakeHttp(this, handler = { request ->
                if (request.url.encodedPath.endsWith("/Users/AuthenticateByName")) {
                    assertTrue(request.headers["Authorization"].orEmpty().contains("Client=\"Felzy%20Beta\""))
                    assertTrue(request.headers["Authorization"].orEmpty().contains("Version=\"1.2.3\""))
                }
                val body = when {
                    request.url.encodedPath.endsWith("/System/Info/Public") ->
                        """{"Id":"srv","ServerName":"Home","Version":"10.10.0"}"""
                    request.url.encodedPath.endsWith("/Users/AuthenticateByName") ->
                        """{"AccessToken":"test-token","User":{"Id":"user","Name":"Test"}}"""
                    request.url.encodedPath.endsWith("/Items") && request.url.parameters["SortBy"] == "DateCreated" -> {
                        assertEquals("Movie", request.url.parameters["IncludeItemTypes"])
                        assertEquals("Descending", request.url.parameters["SortOrder"])
                        """{"Items":[{"Name":"Film","Id":"film","Type":"Movie"}]}"""
                    }
                    request.url.encodedPath.endsWith("/Items/Latest") ->
                        if (dialect == MediaBrowserDialect.JELLYFIN && request.url.parameters["IncludeItemTypes"] == "Movie") "[]"
                        else if (request.url.parameters["IncludeItemTypes"] == "Movie")
                            """[{"Name":"Film","Id":"film","Type":"Movie"}]"""
                        else """[{"Name":"Pilot","Id":"pilot","Type":"Episode","SeriesName":"Series"}]"""
                    request.url.encodedPath.endsWith("/Items/movie/PlaybackInfo") ->
                        """{"PlaySessionId":"session","MediaSources":[{"Id":"m1","Container":"mp4","SupportsDirectPlay":true,"MediaStreams":[]}]}"""
                    request.url.encodedPath.endsWith("/Items/movie") ->
                        """{"Id":"movie","Name":"Orbit","Type":"Movie","MediaSources":[{"Id":"m1","Container":"mp4","MediaStreams":[]}]}"""
                    request.url.encodedPath.endsWith("/Users/user") -> """{"Id":"user","Policy":{"EnableLiveTvManagement":$manage}}"""
                    request.method.value=="DELETE" -> {
                        deletes+=request.url.encodedPath
                        cancelled=true
                        "{}"
                    }
                    request.url.encodedPath.endsWith("/LiveTv/Timers",true) ->
                        if(cancelled) """{"Items":[]}""" else """{"Items":[{"Id":"one","Name":"Pilot","SeriesTimerId":"series","Status":"New"}]}"""
                    request.url.encodedPath.endsWith("/LiveTv/SeriesTimers",true) ->
                        """{"Items":[{"Id":"series","Name":"Show"}]}"""
                    request.url.encodedPath.endsWith("/LiveTv/Channels",ignoreCase=true) ->
                        """{"Items":[{"Id":"ch1","Name":"News","Number":"1"}],"TotalRecordCount":1}"""
                    request.url.encodedPath.endsWith("/Views") ->
                        """{"Items":[{"Id":"lib","Name":"Movies","Type":"CollectionFolder","CollectionType":"movies"},{"Id":"tv","Name":"Live TV","Type":"UserView","CollectionType":"livetv"}]}"""
                    else -> """{"Items":[{"Id":"movie","Name":"Orbit","Type":"Movie"}],"TotalRecordCount":1}"""
                }
                jsonResponse(body)
            })
            val backend = ProviderBackend("test-device", this, "test", "1.2.3", http.client)
            try {
                val account = backend.login(dialect,"https://example.org","Test","dummy-password")
                val saved = account.encode()
                assertFalse(saved.contains("dummy-password"))
                val restored = Account.decode(saved)
                assertEquals(dialect, restored.browser?.dialect)
                val feed = backend.open(restored)
                try {
                    val library = feed.libraries.single()
                    assertEquals("Movies", library.title)
                    assertEquals("ch1", assertNotNull(feed.liveTv).fetchChannels(null).single().key)
                    val recorder=assertNotNull(feed.liveTv?.dvr)
                    suspend fun schedule(ticket:String?=null)=feed.recordingMenu.run(recorder,false,ticket){true}
                    assertEquals(listOf("denied"),schedule())
                    manage=true
                    suspend fun ticket():String {
                        val rows=schedule()
                        assertEquals(3,rows.size)
                        assertTrue(rows[1].contains("Pilot") && rows[2].contains("Show"))
                        return (kotlinx.serialization.json.Json.parseToJsonElement(rows[1]) as kotlinx.serialization.json.JsonObject)
                            .getValue("ticket").toString().trim('"')
                    }
                    val revoked=ticket()
                    manage=false
                    assertEquals(listOf("denied"),schedule(revoked))
                    assertTrue(deletes.isEmpty())
                    manage=true
                    val valid=ticket()
                    assertEquals(listOf("removed"),schedule(valid))
                    assertFails { schedule(valid) }
                    assertTrue(deletes.single().endsWith("/LiveTv/Timers/one",true))
                    val home = feed.home()
                    assertEquals(listOf("Recently Added Movies", "Recently Added TV"), home.map { it.title })
                    assertEquals(listOf("film", "pilot"), home.flatMap { it.items }.map { it.id })
                    assertTrue(feed.image("/Items/movie/Images/Primary", 240, 360).isNotEmpty())
                    assertEquals("240", http.requests.last().url.parameters["maxWidth"])
                    assertFailsWith<IllegalArgumentException> { feed.image("https://other.example.org/art", 240, 360) }
                    val item = feed.page(library, LibraryQuery()).items.single()
                    assertEquals("Orbit", item.title)
                    feed.replayDownload(item, 93000L, 1700000000000L)
                    val reports = http.requests.takeLast(2)
                    assertTrue(reports.first().url.encodedPath.endsWith("/Sessions/Playing"))
                    assertTrue(reports.last().url.encodedPath.endsWith("/Sessions/Playing/Stopped"))
                    val stream = assertNotNull(feed.resolve(item).url)
                    assertTrue(stream.startsWith("https://example.org/"))
                    assertTrue(stream.contains("/Videos/movie/stream"))
                    assertTrue(http.requests.any { it.url.encodedPath.endsWith("/Items/movie/PlaybackInfo") })
                } finally { feed.close() }
            } finally { backend.close() }
        }
    }
}
