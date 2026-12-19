package com.timstephens24.felzy.cast

import com.timstephens24.felzy.presentation.cast.CastDeviceKind
import com.timstephens24.felzy.secrets.MemorySecretStore
import io.ktor.network.selector.SelectorManager
import kotlinx.coroutines.*
import kotlinx.serialization.json.*

/** Private parent/child pipe. Only display state travels back to the host. */
fun main() = runBlocking {
    val session = CoroutineScope(coroutineContext + SupervisorJob())
    val selector = SelectorManager(Dispatchers.IO)
    val id = readlnOrNull() ?: return@runBlocking
    val peers = session.desktopPeers(CastPeers.RECEIVERS)
    var access: ServerAccess? = null
    val sender = CastSender(session, { CastPeerInfo(id, "Felzy Desktop", System.getProperty("os.name").substringBefore(" ").let { if (it == "Mac") "macOS" else it }, CastDeviceKind.DESKTOP) },
        peers, JmdnsCastDiscovery(),
        { host, port -> connectCast(selector, session, host, port) },
        object : CastSource {
            override fun current(): Pair<String, CastItem>? = null
            override fun stopLocal() = Unit
            override fun artworkUrl(serverId: String, thumb: String): String? = null
            override fun access(serverId: String) = access?.takeIf { it.serverId == serverId }
        })
    session.launch {
        sender.state.collect { state ->
            println(buildJsonObject {
                put("event", "cast")
                put("target", state.target?.id)
                put("name", state.target?.name)
                put("connected", state.casting)
                put("notice", state.notice?.message)
                put("code", state.picker?.pairing?.code)
                putJsonArray("devices") {
                    state.picker?.devices?.forEach { row ->
                        addJsonObject {
                            put("id", row.device.id)
                            put("name", row.device.name)
                        }
                    }
                }
            })
        }
    }
    try {
        while (true) {
            val line = withContext(Dispatchers.IO) { readlnOrNull() } ?: break
            val input = castJson.parseToJsonElement(line).jsonObject
            val target = input["target"]?.jsonPrimitive?.content
            when (input.getValue("action").jsonPrimitive.content) {
                "open" -> { sender.dismissNotice(); if (!sender.state.value.casting) sender.openPicker() }
                "choose" -> sender.choose(requireNotNull(target))
                "close" -> sender.closePicker()
                "disconnect" -> sender.disconnect()
                "forget" -> if (target != null && sender.state.value.target?.id == target) {
                    sender.disconnect()
                    peers.forget(target)
                }
                "pause" -> sender.togglePause()
                "stop" -> sender.stop()
                "play" -> if (sender.state.value.casting && target == sender.state.value.target?.id) {
                    val server = castJson.decodeFromJsonElement<ServerAccess>(input.getValue("access"))
                    access = server
                    try { sender.cast(server.serverId, CastItem.Video(input.getValue("item").jsonPrimitive.content)) }
                    finally { access = null }
                }
            }
        }
    } finally {
        sender.disconnect()
        session.cancel()
        selector.close()
    }
}

internal suspend fun CoroutineScope.desktopPeers(role: String): CastPeers {
    val memory = MemorySecretStore()
    val saved = readlnOrNull() ?: error("Missing pairing store")
    if (saved.isNotEmpty()) memory.put(role, java.util.Base64.getDecoder().decode(saved))
    val peers = CastPeers(memory, role)
    // Only the Electron main process sees this pipe. Never include a media server grant.
    launch {
        peers.load()
        peers.peers.collect {
            val bytes = memory.get(role) ?: byteArrayOf()
            println(buildJsonObject {
                put("event", "pairings")
                put("value", java.util.Base64.getEncoder().encodeToString(bytes))
            })
        }
    }
    return peers
}
