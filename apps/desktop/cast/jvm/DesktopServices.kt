package com.timstephens24.felzy.services

import com.timstephens24.felzy.presentation.player.*
import com.timstephens24.felzy.net.FelzyHttpClient
import com.timstephens24.felzy.secrets.SecretStore
import com.timstephens24.felzy.trackers.ClientServices
import com.timstephens24.felzy.trackers.ProfileConnections
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import java.util.Base64

// The private pipes terminate in Electron's main process. Only "view" goes to the renderer.
private class PipeSecrets(private val records: MutableMap<String, JsonElement>,private val connection:Boolean=false) : SecretStore {
    override suspend fun get(key: String) = records[key]?.let { Base64.getDecoder().decode(it.jsonPrimitive.content) }
    override suspend fun put(key: String, value: ByteArray) {
        records[key] = JsonPrimitive(Base64.getEncoder().encodeToString(value))
        save()
    }
    override suspend fun delete(key: String) { records.remove(key); save() }
    override suspend fun deleteAll(prefix: String) { records.keys.removeIf { it.startsWith(prefix) }; save() }
    private fun save() {
        println(buildJsonObject { put("save", JsonObject(records));put("connection",connection) })
        check(readln() == "saved")
    }
}

// Separate worker: never load account records or send artwork, paths or server IDs.
object PresenceMessages {
    @JvmStatic fun main(args: Array<String>) {
        val app = BuildDiscordConfig.config.applicationId ?: return
        val pid = ProcessHandle.current().parent().orElseThrow().pid()
        println(DiscordRpc.handshake(app))
        var previous: DiscordActivity? = null
        var nonce = 0
        while (true) {
            val sample = Json.parseToJsonElement(readlnOrNull() ?: return).jsonObject
            fun number(name: String) = sample[name]?.jsonPrimitive?.doubleOrNull ?: 0.0
            val playing = sample["playing"]?.jsonPrimitive?.booleanOrNull == true
            val activity = DiscordActivity.of(NowPlaying(
                title = sample["title"]?.jsonPrimitive?.content.orEmpty(), subtitle = null, artworkUrl = null,
                durationSeconds = number("duration"), positionSeconds = number("position"), rate = number("rate"),
                status = if (playing) NowPlayingStatus.PLAYING else NowPlayingStatus.PAUSED,
                canSeek = false, canSkipNext = false, canSkipPrevious = false, live = false
            ), System.currentTimeMillis())
            if (activity != null && previous?.sameAs(activity) == true || previous == null && activity == null) continue
            println(DiscordRpc.setActivity(activity, pid, (++nonce).toString()))
            previous = activity
        }
    }
}

fun main() = runBlocking {
    val input = Json.parseToJsonElement(readln()).jsonObject
    val version = input.getValue("version").jsonPrimitive.content
    val http = FelzyHttpClient.create(version) { followRedirects = false }
    try {
        val secrets = PipeSecrets(input.getValue("records").jsonObject.toMutableMap())
        val shared=input["shared"] as? JsonObject
        val store=if(shared==null) secrets else ProfileConnections(secrets,PipeSecrets(shared.toMutableMap(),true),
            listOf(secrets)+input["previous"]?.jsonArray.orEmpty().map { PipeSecrets(it.jsonObject.toMutableMap()) })
        val client = ClientServices(http, version, store)
        while (true) {
            val command = readlnOrNull() ?: break
            try {
                client.handle(command) { view -> println(buildJsonObject { put("view", view) }) }
            } catch (_: Exception) {
                println("""{"view":{"failed":true}}""")
            }
        }
    } finally {
        http.close()
    }
}
