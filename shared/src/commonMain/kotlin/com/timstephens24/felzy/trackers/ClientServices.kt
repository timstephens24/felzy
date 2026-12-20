package com.timstephens24.felzy.trackers

import com.timstephens24.felzy.ServiceConnection
import com.timstephens24.felzy.data.tracker.TrackerAccount
import com.timstephens24.felzy.data.tracker.TrackerAccountIndex
import com.timstephens24.felzy.secrets.SecretStore
import com.timstephens24.felzy.seerr.SeerrAccounts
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

/** One instance per authenticated host profile. No database migration or playback dependency. */
internal class ClientServices(
    private val http: HttpClient,
    version: String,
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
    private var loaded = false

    // Keep background cookie updates inside the host request, including the last protected write.
    private suspend fun seerr(command: String, emit: (JsonObject) -> Unit) {
        val existing = SeerrSessionStore(secrets).load(profile)
        if (command == "list" && existing == null) return
        var current: SeerrAccounts? = null
        try {
            coroutineScope {
                val account = SeerrAccounts(http, secrets, this, { null }, { "en" })
                current = account
                account.onActiveProfileChanged(profile)
                when (command) {
                    "list" -> account.refreshUser()
                    "disconnect:seerr" -> account.disconnect()
                    else -> {
                        val fields = Json.parseToJsonElement(command.removePrefix("connect:seerr:")).jsonObject
                        fun field(key: String) = fields.getValue(key).jsonPrimitive.content
                        val url = field("server").trim().trimEnd('/')
                        val parsed = Url(url)
                        require(url.startsWith("https://") && parsed.host.isNotEmpty() && parsed.user == null &&
                            parsed.password == null && parsed.parameters.isEmpty() && parsed.fragment.isEmpty())
                        val instance = SeerrReachableInstance(url, account.auth.probe(url))
                        val signedIn = when (val method = field("method")) {
                            "quick" -> {
                                val grant = account.auth.initiateQuickConnect(url)
                                emit(buildJsonObject { put("id", "seerr"); put("code", grant.code) })
                                checkNotNull(account.auth.signInWithQuickConnect(url, grant.secret))
                            }
                            "local" -> account.auth.signInWithLocal(url, field("user"), field("password"))
                            "jellyfin", "emby" -> account.auth.signInWithJellyfin(url, field("user"), field("password"), method == "emby")
                            else -> error("Unknown method")
                        }
                        account.adoptSession(instance.complete(signedIn))
                    }
                }
                seerrState = account.connection.value
            }
        } finally {
            current?.close()
        }
    }

    suspend fun handle(command: String, emit: (JsonObject) -> Unit) {
        if (!loaded) {
            index.rows.value = accounts.services.mapNotNull { service ->
                tokens.load(profile, service)?.let { TrackerAccount(service, it.session.username, it.connectedAt) }
            }
            loaded = true
        }
        val action = command.substringBefore(':')
        if (action == "list" || command == "disconnect:seerr" || command.startsWith("connect:seerr:")) {
            seerr(command, emit)
        } else {
            val service = accounts.services.single { it.id == command.substringAfter(':') }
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
                "disconnect" -> accounts.disconnect(profile, service)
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
        emit(buildJsonObject {
            put("states", buildJsonObject {
                states.forEach { (key, state) -> put(key.id, state.id) }
                put("seerr", seerrState.id)
            })
            put("unavailable", JsonArray(unavailable.map { JsonPrimitive(it) }))
        })
    }
}
