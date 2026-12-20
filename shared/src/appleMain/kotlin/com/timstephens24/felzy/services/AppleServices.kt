package com.timstephens24.felzy.services

import com.timstephens24.felzy.net.FelzyHttpClient
import com.timstephens24.felzy.secrets.KeychainSecretStore
import com.timstephens24.felzy.trackers.ClientServices
import kotlinx.coroutines.*

/** Per-profile entry point shared by the iOS and tvOS React hosts. */
class AppleServices(owner: String, version: String) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val http = FelzyHttpClient.create(version) { followRedirects = false }
    private val client = ClientServices(http, version, KeychainSecretStore("com.timstephens24.felzy.services.$owner"))
    private var pending: Job? = null

    fun request(command: String, emit: (String) -> Unit) {
        val previous = pending
        previous?.cancel()
        pending = scope.launch {
            previous?.join()
            if (command == "cancel") return@launch
            try {
                client.handle(command) { if (isActive) emit(it.toString()) }
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (_: Exception) {
                emit("""{"failed":true}""")
            }
        }
    }

    fun historyEnabled(reply: (Boolean) -> Unit) {
        scope.launch {
            val enabled = runCatching { client.sharesHistory() }.getOrDefault(false)
            if (isActive) reply(enabled)
        }
    }

    fun record(event: String) {
        scope.launch { runCatching { client.handle("history:$event") {} } }
    }

    fun close() {
        scope.cancel()
        http.close()
    }
}
