package com.timstephens24.felzy.cast

import com.timstephens24.felzy.presentation.cast.CastDeviceKind
import io.ktor.network.selector.SelectorManager
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*

import kotlinx.serialization.json.*

/** Output is a private pipe to the native player host. Never log or pass it to the web view. */
object DesktopReceiver {
    @JvmStatic
    fun main(args: Array<String>) = runBlocking {
        val id = readlnOrNull() ?: return@runBlocking
        val session = CoroutineScope(coroutineContext + SupervisorJob())
        val selector = SelectorManager(Dispatchers.IO)
        val current = MutableStateFlow<CastState?>(null)
        var pending: CompletableDeferred<CastState?>? = null
        var generation = 0
        val player = object : DirectCastPlayback {
            override val state = current
            override suspend fun load(item: CastItem, access: ServerAccess, senderName: String) {
                if (item !is CastItem.Video || current.value != null) throw CastLoadException(CastFailure.PLAYBACK_FAILED, "Unavailable")
                val result = CompletableDeferred<CastState?>()
                pending = result
                generation++
                println(buildJsonObject {
                    put("event", "load")
                    put("generation", generation)
                    put("access", castJson.encodeToJsonElement(access))
                    put("video", item.itemId)
                    put("sender", senderName)
                    put("offset", item.startMs)
                })
                current.value = withTimeoutOrNull(30000) { result.await() }
                    ?: throw CastLoadException(CastFailure.PLAYBACK_FAILED, "Cannot open video")
            }
            override fun control(command: CastCommand) {
                if (state.value != null) println(buildJsonObject {
                    put("event", "control")
                    put("command", castJson.encodeToJsonElement(command))
                })
            }
        }
        val receiver = CastReceiver(session, { CastPeerInfo(id, "Felzy Desktop", System.getProperty("os.name").substringBefore(" ").let { if (it == "Mac") "macOS" else it }, CastDeviceKind.DESKTOP) },
            session.desktopPeers(CastPeers.SENDERS), flowOf(true), player,
            endpoint = CastServer(selector, session), discovery = JmdnsCastDiscovery())
        session.launch {
            receiver.state.map { it.prompt }.distinctUntilChanged().filterNotNull().collect {
                println(buildJsonObject {
                    put("event", "pair")
                    put("name", it.senderName)
                    put("code", it.code)
                })
            }
        }
        try {
            while (true) {
                val line = withContext(Dispatchers.IO) { readlnOrNull() } ?: break
                val msg = castJson.parseToJsonElement(line).jsonObject
                if (msg["code"] != null && receiver.state.value.prompt?.code == msg["code"]?.jsonPrimitive?.content) {
                    if (msg["accept"]?.jsonPrimitive?.boolean == true) receiver.approve() else receiver.refuse()
                } else if (msg["generation"]?.jsonPrimitive?.int == generation) {
                    val state = msg["playing"]?.let { castJson.decodeFromJsonElement<CastState>(it) }
                    if (pending?.complete(state) != true) current.value = state
                }
            }
        } finally {
            receiver.close()
            session.cancel()
            selector.close()
        }
    }
}
