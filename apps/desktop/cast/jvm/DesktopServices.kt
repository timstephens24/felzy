package com.timstephens24.felzy.services

import com.timstephens24.felzy.net.FelzyHttpClient
import com.timstephens24.felzy.secrets.SecretStore
import com.timstephens24.felzy.trackers.ClientServices
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import java.util.Base64

// The private pipes terminate in Electron's main process. Only "view" goes to the renderer.
private class PipeSecrets(private val records: MutableMap<String, JsonElement>) : SecretStore {
    override suspend fun get(key: String) = records[key]?.let { Base64.getDecoder().decode(it.jsonPrimitive.content) }
    override suspend fun put(key: String, value: ByteArray) {
        records[key] = JsonPrimitive(Base64.getEncoder().encodeToString(value))
        save()
    }
    override suspend fun delete(key: String) { records.remove(key); save() }
    override suspend fun deleteAll(prefix: String) { records.keys.removeIf { it.startsWith(prefix) }; save() }
    private fun save() {
        println(buildJsonObject { put("save", JsonObject(records)) })
        check(readln() == "saved")
    }
}

fun main() = runBlocking {
    val input = Json.parseToJsonElement(readln()).jsonObject
    val version = input.getValue("version").jsonPrimitive.content
    val http = FelzyHttpClient.create(version) { followRedirects = false }
    try {
        val secrets = PipeSecrets(input.getValue("records").jsonObject.toMutableMap())
        val client = ClientServices(http, version, secrets)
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
