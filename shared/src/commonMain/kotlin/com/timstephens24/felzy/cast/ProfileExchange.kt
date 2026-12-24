package com.timstephens24.felzy.cast

import io.ktor.network.selector.SelectorManager
import io.ktor.network.sockets.*
import io.ktor.utils.io.*
import kotlinx.coroutines.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.serialization.json.*

/**
 * One foreground exchange, accessed serially on the host's profile worker.
 * Only the selected private IPv4 interface listens. No discovery, background
 * service or reusable pairing. Every exchange requires both users to confirm.
 */
class ProfileExchange internal constructor(private val preferredPort: Int) {
    // Mobile and TV listeners keep their OS-assigned port. Desktops can
    // request a predictable port for a narrowly scoped host firewall rule.
    constructor() : this(0)

    private class Session {
        val status = MutableStateFlow(buildJsonObject {})
        val approval = CompletableDeferred<Unit>()
        lateinit var job: Job
    }

    private var current: Session? = null

    fun request(wire: String, interfaces: String): String = try {
        val message = Json.parseToJsonElement(wire).jsonObject
        val addresses = interfaces.split(',').filter(::privateAddress).distinct()
        when (message["action"]?.jsonPrimitive?.content) {
            "list" -> buildJsonObject {
                putJsonArray("addresses") { addresses.forEach { add(it) } }
                putJsonArray("peers") {}
                put("temporary", true)
            }
            "listen", "connect" -> {
                check(current == null)
                val host = message["action"]!!.jsonPrimitive.content == "listen"
                val address = message["address"]!!.jsonPrimitive.content
                val ip = address.substringBefore(':')
                val port = if (host) 0 else address.substringAfter(':').toInt()
                require(privateAddress(ip) && addresses.isNotEmpty())
                require(if (host) address in addresses else port in 1024..65535 && address == "$ip:$port")
                val data = message["payload"]!!.jsonObject.toString().encodeToByteArray()
                require(data.size in 1..LIMIT)
                val session = Session()
                current = session
                session.job = CoroutineScope(Dispatchers.IO).launch {
                    try {
                        withTimeout(120_000) { transfer(session, host, ip, port, addresses, data) }
                    } catch (_: Exception) {
                        session.status.value = closed
                    }
                }
                session.status.value
            }
            "cancel" -> {
                current?.job?.cancel()
                current = null
                closed
            }
            "approve", "status" -> {
                val session = current
                if (session == null) closed else {
                    val status = session.status.value
                    if (message["action"]!!.jsonPrimitive.content == "approve") {
                        require(status["code"] != null && status["peer"] == message["peer"])
                        check(session.approval.complete(Unit))
                    }
                    if ("packet" in status || "closed" in status) {
                        current = null
                        status
                    } else buildJsonObject {
                        status.forEach { (k, v) -> put(k, v) }
                        put("approved", session.approval.isCompleted)
                    }
                }
            }
            else -> error("Unknown profile request")
        }.toString()
    } catch (_: Exception) {
        closed.toString()
    }

    private suspend fun transfer(
        session: Session, host: Boolean, ip: String, port: Int, interfaces: List<String>, data: ByteArray,
    ) {
        val selector = SelectorManager(Dispatchers.IO)
        try {
            val socket = if (host) {
                val server = if (preferredPort == 0) {
                    aSocket(selector).tcp().bind(ip, 0)
                } else try {
                    aSocket(selector).tcp().bind(ip, preferredPort) { reuseAddress = true }
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    // A second local instance can still display its actual port.
                    aSocket(selector).tcp().bind(ip, 0)
                }
                try {
                    session.status.value = buildJsonObject { put("address", "$ip:${server.port}") }
                    server.accept()
                } finally {
                    server.close()
                }
            } else aSocket(selector).tcp().connect(ip, port)
            try {
                // A reverse-DNS hostname is not an address and must never be
                // sent back through DNS for a local network access decision.
                require(WebSocketWire.ipOf(socket.localAddress) in interfaces)
                require(privateAddress(WebSocketWire.ipOf(socket.remoteAddress)))
                val input = socket.openReadChannel()
                val output = socket.openWriteChannel(autoFlush = true)
                suspend fun send(frame: ByteArray) {
                    output.writeInt(frame.size)
                    output.writeFully(frame)
                    output.flush()
                }
                suspend fun receive(maximum: Int): ByteArray {
                    val size = input.readInt()
                    require(size in 1..maximum)
                    return ByteArray(size).also { input.readFully(it) }
                }

                // Commit both ephemeral keys and nonces before revealing them.
                // Neither endpoint can choose its hello after seeing the other's.
                val key = CastCrypto.pairingKey()
                val hello = CastCrypto.nonce() + key.publicKey
                send(CastCrypto.profileCommitment(hello))
                val commitment = receive(32)
                send(hello)
                val remote = receive(hello.size)
                require(remote.size == hello.size && !remote.contentEquals(hello))
                require(commitment.contentEquals(CastCrypto.profileCommitment(remote)))
                val shared = key.agree(remote.copyOfRange(CastCrypto.NONCE_BYTES, remote.size))
                val pair = if (host) CastCrypto.profileSession(shared, hello, remote)
                    else CastCrypto.profileSession(shared, remote, hello)
                val outgoing = if (host) CastCrypto.Direction.RECEIVER else CastCrypto.Direction.SENDER
                val incoming = if (host) CastCrypto.Direction.SENDER else CastCrypto.Direction.RECEIVER
                session.status.value = buildJsonObject {
                    put("peer", commitment.joinToString("") { (it.toInt() and 255).toString(16).padStart(2, '0') })
                    put("code", pair.code)
                    put("temporary", true)
                }
                session.approval.await()
                send(CastCrypto.encrypt(pair.secret, byteArrayOf(1), outgoing, 0))
                require(CastCrypto.decrypt(pair.secret, receive(17), incoming, 0).contentEquals(byteArrayOf(1)))
                // A simultaneous pair of large writes can exhaust both socket buffers.
                val peerData = coroutineScope {
                    launch { send(CastCrypto.encrypt(pair.secret, data, outgoing, 1)) }
                    CastCrypto.decrypt(pair.secret, receive(LIMIT + 16), incoming, 1)
                }
                val packet = Json.parseToJsonElement(peerData.decodeToString(throwOnInvalidSequence = true)).jsonObject
                require(packet["version"]?.jsonPrimitive?.int == 1 && packet["changes"] is JsonArray)
                session.status.value = buildJsonObject { put("packet", packet) }
            } finally {
                socket.close()
            }
        } finally {
            selector.close()
        }
    }

    private companion object {
        const val LIMIT = 512 * 1024
        val closed = buildJsonObject { put("closed", true) }
        fun privateAddress(ip: String): Boolean {
            val parts = ip.split('.')
            if (parts.size != 4 || parts.any { it.toIntOrNull() !in 0..255 || it.toInt().toString() != it }) return false
            return parts[0] == "10" || parts[0] == "192" && parts[1] == "168" ||
                parts[0] == "172" && parts[1].toInt() in 16..31
        }
    }
}
