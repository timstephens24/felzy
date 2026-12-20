package com.timstephens24.felzy.trackers

import com.timstephens24.felzy.ServiceConnection
import com.timstephens24.felzy.model.ExternalIds
import com.timstephens24.felzy.model.MediaKind
import com.timstephens24.felzy.trackers.ratings.TitleIds
import com.timstephens24.felzy.trackers.ratings.TrackerRatings
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import com.timstephens24.felzy.data.tracker.TrackerAccount
import com.timstephens24.felzy.data.tracker.TrackerAccountIndex
import com.timstephens24.felzy.secrets.SecretStore
import com.timstephens24.felzy.seerr.SeerrAccounts
import com.timstephens24.felzy.seerr.SeerrRequestPayload
import com.timstephens24.felzy.seerr.SeerrMediaStatus
import com.timstephens24.felzy.seerr.SeerrReachableInstance
import com.timstephens24.felzy.seerr.SeerrSessionStore
import com.timstephens24.felzy.trackers.relay.OAuthRelayClient
import io.ktor.client.HttpClient
import io.ktor.http.Url
import kotlinx.coroutines.coroutineScope
import kotlin.time.Clock
import kotlin.time.TimeSource
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.serialization.json.*

internal fun seerrEndpoint(fields: JsonObject): String {
    val url = fields.getValue("server").jsonPrimitive.content.trim().trimEnd('/')
    require(url.startsWith("https://") ||
        (url.startsWith("http://") && fields["confirmHttp"] == JsonPrimitive(true)))
    require(url.none { it.isWhitespace() || it.isISOControl() || it in "\\?#" })
    val authority = url.substringAfter("://").substringBefore('/')
    require(authority.isNotBlank() && '@' !in authority && !authority.endsWith(':'))
    // Ktor treats an explicit zero as the default port. Reject it before parsing.
    val hostPort = authority.substringAfterLast(']')
    if (':' in hostPort) require(hostPort.substringAfterLast(':').toIntOrNull() in 1..65535)
    val parsed = Url(url)
    require(parsed.host.isNotBlank() && parsed.port in 1..65535 && parsed.user == null &&
        parsed.password == null && parsed.parameters.isEmpty() && parsed.fragment.isEmpty())
    return url
}

/**
 * Connections follow the local profile across its saved servers. History consent,
 * manual sync and library filters still belong to the specific media account.
 * Import a credential once without deleting or modifying its former storage.
 */
internal class ProfileConnections(
    private val local: SecretStore,
    private val shared: SecretStore,
    private val previous: List<SecretStore>,
) : SecretStore {
    private fun connection(key: String) = key.startsWith("blockedServers.") || key.startsWith("tracker.") || key.startsWith("seerr_session.")
    private fun migrated(key: String) = "imported.$key"

    override suspend fun get(key: String): ByteArray? {
        if (!connection(key)) return local.get(key)
        shared.get(key)?.let { return it }
        if (shared.get(migrated(key)) != null) return null
        for (source in previous) {
            val bytes = source.get(key) ?: continue
            put(key, bytes)
            return bytes
        }
        return null
    }

    override suspend fun put(key: String, value: ByteArray) {
        if (!connection(key)) return local.put(key, value)
        shared.put(key, value)
        shared.put(migrated(key), byteArrayOf(1))
    }

    override suspend fun delete(key: String) {
        if (!connection(key)) return local.delete(key)
        shared.put(migrated(key), byteArrayOf(1))
        shared.delete(key)
    }

    override suspend fun deleteAll(prefix: String) {
        local.deleteAll(prefix)
        shared.deleteAll(prefix)
        previous.forEach { it.deleteAll(prefix) }
    }
}

/** One instance per authenticated host profile. No database migration or playback dependency. */
internal class ClientServices(
    private val http: HttpClient,
    private val version: String,
    private val secrets: SecretStore,
    config: TrackerConfig = BuildTrackerConfig.config,
    clock: Clock = Clock.System,
    timeSource: TimeSource = TimeSource.Monotonic,
) {
    private val profile = "current"
    private val tokens = TrackerTokenStore(secrets)
    private val providers = trackerProviders(http, config, version)
    private val relay = config.relayBaseUrl.takeIf { it.isNotBlank() }?.let { OAuthRelayClient(http, it) }
    private var seerrState = ServiceConnection.DISCONNECTED

    // Reconstruct from verified, protected sessions on cold start. No second persistent copy.
    private val index = object : TrackerAccountIndex {
        val rows = MutableStateFlow(emptyList<TrackerAccount>())
        override fun observeAccounts(profileId: String) = rows
        override suspend fun accounts(profileId: String) = rows.value
        override suspend fun account(profileId: String, service: TrackerService) = rows.value.find { it.service == service }
        override suspend fun connect(profileId: String, service: TrackerService, username: String?, connectedAt: Long, keepQueuedWrites: Boolean): TrackerAccount {
            val row = TrackerAccount(service, username, connectedAt)
            rows.value = rows.value.filterNot { it.service == service } + row
            return row
        }
        override suspend fun disconnect(profileId: String, service: TrackerService, connectedAt: Long?): Boolean {
            val row = account(profileId, service) ?: return false
            if (connectedAt != null && row.connectedAt != connectedAt) return false
            rows.value -= row
            return true
        }
    }
    private val accounts = TrackerAccounts(index, tokens, providers, relay, clock, timeSource) {}
    // Hosts already supply provider IDs. Reuse the catalog path, tracker cache and score precedence.
    private val ratings = TrackerRatings(accounts::ratingsSources, null, TimeSource.Monotonic)
    private var loaded = false

    // Keep background cookie updates inside the host request, including the last protected write.
    private suspend fun seerr(command: String, emit: (JsonObject) -> Unit, stage: (String) -> Unit = {}) {
        val existing = SeerrSessionStore(secrets).load(profile)
        if (command == "list" && existing == null) return
        var current: SeerrAccounts? = null
        try {
            coroutineScope {
                val account = SeerrAccounts(http, secrets, this, { null }, { "en" })
                current = account
                account.onActiveProfileChanged(profile)
                if (command.startsWith("seerr:")) {
                    val api = checkNotNull(account.client.value)
                    val args = command.split(':', limit = 4)
                    val id = args[2].toInt().also { require(it > 0) }
                    if (args[1] == "request") {
                        val type = args[3].also { require(it == "movie" || it == "tv") }
                        val result = api.createRequest(SeerrRequestPayload(type, id))
                        emit(buildJsonObject { put("requested", result.status.name.lowercase()) })
                    } else {
                        require(args[1] in setOf("browse","movies","series","upcomingMovies","upcomingSeries"))
                        val query = args[3].trim()
                        val result = when (args[1]) {
                            "movies" -> api.getPopularMovies(id)
                            "series" -> api.getPopularTv(id)
                            "upcomingMovies" -> api.getUpcomingMovies(id)
                            "upcomingSeries" -> api.getUpcomingTv(id)
                            else -> if (query.isEmpty()) api.getTrending(id) else api.search(query, id)
                        }
                        val product = checkNotNull(account.session.value).product
                        emit(buildJsonObject {
                            put("more", result.hasMore)
                            putJsonArray("titles") {
                                for (item in result.items) {
                                    if (item.mediaType !in listOf("tv", "movie") || item.displayTitle.isBlank()) continue
                                    val state = SeerrMediaStatus.resolve(item.mediaInfo?.statusCode, product)
                                    addJsonObject {
                                        put("title", item.displayTitle)
                                        put("summary", item.overview.orEmpty())
                                        put("poster", item.posterPath.orEmpty())
                                        put("year", item.year)
                                        put("id", item.id)
                                        put("type", item.mediaType)
                                        put("status", state.name.lowercase())
                                    }
                                }
                            }
                        })
                    }
                    return@coroutineScope
                }
                when (command) {
                    "list" -> account.refreshUser()
                    "disconnect:seerr" -> account.disconnect()
                    else -> {
                        val fields = Json.parseToJsonElement(command.removePrefix("connect:seerr:")).jsonObject
                        fun field(key: String) = fields.getValue(key).jsonPrimitive.content
                        stage("address")
                        val url = seerrEndpoint(fields)
                        stage("probe")
                        val instance = SeerrReachableInstance(url, account.auth.probe(url))
                        stage("auth")
                        val signedIn = when (val method = field("method")) {
                            "plex" -> {
                                stage("plexCode")
                                // A fresh grant for this instance keeps the host media account private.
                                val plex = com.timstephens24.felzy.plex.tv.PlexAuthService(
                                    http, kotlin.uuid.Uuid.random().toString(), version, "", "Felzy", product = "Felzy Seerr",
                                )
                                val pin = plex.createPin(false)
                                emit(buildJsonObject {
                                    put("id", "plex")
                                    put("url", "plex.tv/link")
                                    put("qr", plex.linkUrl(pin.code))
                                    put("code", pin.code)
                                })
                                stage("plexApproval")
                                val grant=checkNotNull(plex.pollPinUntilClaimed(pin.id))
                                stage("plexExchange")
                                account.auth.signInWithPlex(url, grant)
                            }
                            "quick" -> {
                                val grant = account.auth.initiateQuickConnect(url)
                                emit(buildJsonObject { put("id", "seerr"); put("code", grant.code) })
                                checkNotNull(account.auth.signInWithQuickConnect(url, grant.secret))
                            }
                            "local" -> account.auth.signInWithLocal(url, field("user"), field("password"))
                            "jellyfin", "emby" -> account.auth.signInWithJellyfin(url, field("user"), field("password"), method == "emby")
                            else -> error("Unknown method")
                        }
                        stage("save")
                        account.adoptSession(instance.complete(signedIn))
                    }
                }
                seerrState = account.connection.value
            }
        } finally {
            current?.close()
        }
    }

    private val operations = Mutex()
    private suspend fun live(service: TrackerService): Boolean {
        val account = index.account(profile, service) ?: return false
        return secrets.get("live." + service.id)?.decodeToString() == account.connectedAt.toString()
    }

    private fun historyKey(service: TrackerService) = "history." + service.id

    // An explicit opt-in belongs to this connection, never its replacement.
    private val manualKey = "manual.trakt"
    private suspend fun enabled(service: TrackerService, manual: Boolean = false): Boolean {
        val account = index.account(profile, service) ?: return false
        return secrets.get(if (manual && service == TrackerService.TRAKT) manualKey else historyKey(service))?.decodeToString() == account.connectedAt.toString()
    }

    suspend fun sharesHistory(): Boolean = secrets.get(manualKey) != null || TrackerService.entries.any { secrets.get(historyKey(it)) != null }

    private suspend fun blocked(service: TrackerService) =
        secrets.get("blockedServers." + service.id)?.decodeToString()?.split(',')?.filter { it.isNotBlank() }.orEmpty()

    private fun filterKey(service: TrackerService) = "libraries." + service.id
    private suspend fun filterFor(service: TrackerService): JsonObject? =
        secrets.get(filterKey(service))?.let { Json.parseToJsonElement(it.decodeToString()).jsonObject }

    private suspend fun record(data: JsonObject) {
        fun number(key: String) = data[key]?.jsonPrimitive?.intOrNull
        val episode = number("episode")
        val season = number("season")
        if ((episode == null) != (season == null)) return
        if (episode != null && (episode <= 0 || season == null || season < 0)) return
        val providers = data["providers"]?.jsonObject
        val ids = ExternalIds.fromJellyfinProviderIds(providers)
            .fillFrom(ExternalIds.fromGuids(data["guids"]?.jsonArray))
        fun animeId(key: String) = providers?.entries?.firstOrNull { it.key.equals(key, true) }
            ?.value?.jsonPrimitive?.intOrNull?.takeIf { it > 0 }
        val anime = AnimeIds(mal = animeId("MyAnimeList") ?: animeId("Mal"), anilist = animeId("AniList"))
        val context = TrackerContext(
            if (episode == null) TrackerMediaKind.MOVIE else TrackerMediaKind.EPISODE,
            ids, anime.takeUnless { it.isEmpty }, season, episode, animeProgress = episode,
        )
        val watched = data.getValue("watched").jsonPrimitive.boolean
        for (binding in accounts.bindings(profile).first()) {
            val tracker = binding.tracker
            if (!enabled(binding.service, data["manual"]?.jsonPrimitive?.booleanOrNull == true)) continue
            val excluded = blocked(binding.service)
            if (excluded.isNotEmpty() && (data["server"]?.jsonPrimitive?.contentOrNull ?: continue) in excluded) continue
            val filter = filterFor(binding.service)
            if (filter != null) {
                // Never share an unclassified item under a restricted policy.
                val library = data["library"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() } ?: continue
                val selected = filter.getValue("ids").jsonArray.any { it.jsonPrimitive.content == library }
                if (selected != (filter.getValue("mode").jsonPrimitive.content == "only")) continue
            }
            if (tracker.needsAnimeIds && (anime.isEmpty || (season ?: 1) != 1)) continue
            if (!tracker.needsAnimeIds && !ids.hasCatalogIds) continue
            try {
                withTimeoutOrNull(12_000) {
                    val state = data["playback"]?.jsonPrimitive?.contentOrNull
                    if (state != null && tracker is RealtimeScrobble && live(binding.service)) {
                        val progress = data["percent"]?.jsonPrimitive?.doubleOrNull ?: return@withTimeoutOrNull
                        if (progress in 0.0..100.0) tracker.scrobble(context, ScrobbleState.valueOf(state), progress)
                    } else if (state == null || (state == "STOP" && watched)) {
                        if (watched) tracker.markWatched(context) else tracker.markUnwatched(context)
                    }
                }
            } catch (cancel: CancellationException) { throw cancel }
            catch (_: Exception) { /* A provider failure must not block the next account. */ }
        }
    }

    suspend fun handle(command: String, emit: (JsonObject) -> Unit) = operations.withLock {
        execute(command, emit)
    }

    private suspend fun execute(command: String, emit: (JsonObject) -> Unit) {
        if (!loaded) {
            index.rows.value = accounts.services.mapNotNull { service ->
                tokens.load(profile, service)?.let { TrackerAccount(service, it.session.username, it.connectedAt) }
            }
            loaded = true
        }
        val action = command.substringBefore(':')
        if (command == "presence") {
            emit(buildJsonObject { put("hasSeerr", SeerrSessionStore(secrets).load(profile) != null) })
            return
        }
        if (action == "ratings") {
            val data = Json.parseToJsonElement(command.substringAfter(':')).jsonObject
            val kind = when (data["kind"]?.jsonPrimitive?.content) {
                "movie" -> MediaKind.MOVIE
                "show" -> MediaKind.SHOW
                else -> null
            }
            val providers = data["providers"]?.jsonObject
            fun id(name: String) = providers?.entries?.firstOrNull { it.key.equals(name, true) }
                ?.value?.jsonPrimitive?.intOrNull?.takeIf { it > 0 }
            val ids = TitleIds.of(ExternalIds.fromJellyfinProviderIds(providers),
                AnimeIds(mal = id("MyAnimeList") ?: id("Mal"), anilist = id("AniList"), simkl = id("Simkl")))
            var scores = buildJsonObject {}
            if (kind != null && ids.hasAny) withTimeoutOrNull(6000L) {
                ratings.forCatalogTitle(profile, kind, ids, null).collect { rows ->
                    scores = buildJsonObject {
                        for (row in rows) if (row.value in 0.0..10.0) put(row.source, row.value)
                    }
                }
            }
            emit(buildJsonObject { put("ratings", scores) })
            return
        }
        if (action == "history") {
            record(Json.parseToJsonElement(command.substringAfter(':')).jsonObject)
            emit(buildJsonObject { put("finished", true) })
            return
        }
        if (action == "seerr") return seerr(command, emit)
        if (action == "list" || command == "disconnect:seerr" || command.startsWith("connect:seerr:")) {
            var step="startup"
            try {
                seerr(command, emit) { step=it }
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (failure: Exception) {
                if (!command.startsWith("connect:seerr:")) throw failure
                val status=(failure as? com.timstephens24.felzy.seerr.SeerrException.Url)?.statusCode
                // Neither the command nor exception messages are safe to pass to the UI.
                emit(buildJsonObject {
                    put("failed",true)
                    put("seerrStep",step)
                    if(status!=null)put("status",status)
                })
                return
            }
        } else {
            val service = accounts.services.single { it.id == command.substringAfter(':').substringBefore(':') }
            when (action) {
                "connect" -> checkNotNull(accounts.signIn(profile, service) { prompt ->
                    emit(buildJsonObject {
                        put("id", service.id)
                        when (prompt) {
                            is SignInPrompt.DeviceCode -> {
                                put("code", prompt.grant.userCode)
                                put("url", prompt.grant.verificationUrl)
                                put("qr", prompt.grant.verificationUrlComplete ?: prompt.grant.verificationUrl)
                            }
                            is SignInPrompt.Link -> put("qr", prompt.start.url)
                        }
                    })
                })
                "servers" -> {
                    checkNotNull(index.account(profile, service))
                    val ids = command.substringAfter(':').substringAfter(':').split(',').filter { it.isNotEmpty() }.distinct()
                    require(ids.size <= 100 && ids.all { it.matches(Regex("[A-Za-z0-9_-]{1,160}")) })
                    secrets.put("blockedServers." + service.id, ids.joinToString(",").encodeToByteArray())
                }
                "libraries" -> {
                    checkNotNull(index.account(profile, service))
                    val parts = command.split(':', limit = 4)
                    require(parts.size == 4 && parts[2] in setOf("all", "only", "except"))
                    val ids = parts[3].split(',').filter { it.isNotEmpty() }.distinct()
                    require(ids.size <= 100 && ids.all { it.matches(Regex("[A-Za-z0-9_-]{1,128}")) })
                    if (parts[2] == "all") secrets.delete(filterKey(service))
                    else {
                        val value = buildJsonObject {
                            put("mode", parts[2])
                            put("ids", JsonArray(ids.map { JsonPrimitive(it) }))
                        }
                        secrets.put(filterKey(service), value.toString().encodeToByteArray())
                    }
                }
                "manualOn", "manualOff" -> {
                    require(service == TrackerService.TRAKT)
                    if (action == "manualOff") secrets.delete(manualKey)
                    else {
                        val row = checkNotNull(index.account(profile, service))
                        secrets.put(manualKey, row.connectedAt.toString().encodeToByteArray())
                    }
                }
                "enable", "progressOn" -> {
                    val row = checkNotNull(index.account(profile, service))
                    if (action == "progressOn") secrets.put("live." + service.id, row.connectedAt.toString().encodeToByteArray())
                    secrets.put(historyKey(service), row.connectedAt.toString().encodeToByteArray())
                }
                "disable" -> {
                    secrets.delete(historyKey(service))
                    secrets.delete("live." + service.id)
                }
                "disconnect" -> {
                    if (service == TrackerService.TRAKT) secrets.delete(manualKey)
                    secrets.delete(historyKey(service))
                    secrets.delete("live." + service.id)
                    accounts.disconnect(profile, service)
                }
                else -> error("Unknown service action")
            }
        }
        // Trigger the existing serialized token refresh only when the user opens Services.
        val unavailable = mutableListOf<String>()
        if (action == "list") for (binding in accounts.bindings(profile).first()) {
            try {
                binding.credentials.accessToken()
            } catch (failure: TrackerException) {
                if (failure !is TrackerException.Auth || !failure.permanent) unavailable += binding.service.id
            }
        }
        val states = accounts.connections(profile).first()
        val syncing = states.keys.filter { enabled(it) }
        emit(buildJsonObject {
            put("states", buildJsonObject {
                states.forEach { (key, state) -> put(key.id, state.id) }
                put("seerr", seerrState.id)
            })
            put("displayNames", buildJsonObject {
                fun display(id: String, name: String?) {
                    name?.trim()?.takeIf { it.isNotEmpty() && '@' !in it && it.none(Char::isISOControl) }
                        ?.let { put(id, it.take(64)) }
                }
                for (service in states.keys) display(service.id, index.account(profile, service)?.username)
                display("seerr", SeerrSessionStore(secrets).load(profile)?.displayName)
            })
            put("blocked", buildJsonObject {
                for (service in states.keys) put(service.id, JsonArray(blocked(service).map { JsonPrimitive(it) }))
            })
            put("libraries", buildJsonObject {
                for (service in states.keys) filterFor(service)?.let { put(service.id, it) }
            })
            put("traktManual", enabled(TrackerService.TRAKT, manual = true))
            put("live", JsonArray(syncing.filter { live(it) }.map { JsonPrimitive(it.id) }))
            put("syncing", JsonArray(syncing.map { JsonPrimitive(it.id) }))
            put("unavailable", JsonArray(unavailable.map { JsonPrimitive(it) }))
        })
    }
}
