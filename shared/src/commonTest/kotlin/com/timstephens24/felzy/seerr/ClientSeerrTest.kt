package com.timstephens24.felzy.seerr

import com.timstephens24.felzy.backend.net.MockServer
import com.timstephens24.felzy.secrets.MemorySecretStore
import com.timstephens24.felzy.trackers.ClientServices
import com.timstephens24.felzy.trackers.TrackerConfig
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.*
import kotlin.test.*

class ClientSeerrTest {
    @Test
    fun verifyBeforeReplacingAndKeepSecretsOutOfViews() = runTest {
        var valid = true
        val secrets = MemorySecretStore()
        val service = MockServer(this) {
            when (it.path) {
                "/api/v1/settings/public" -> json("""{"initialized":true,"mediaServerType":4}""")
                "/api/v1/auth/local" -> if (valid) login() else sessionGone()
                "/api/v1/auth/me" -> json(user())
                "/api/v1/discover/trending" -> json("""{"results":[{"id":42,"mediaType":"movie","title":"A Film"}]}""")
                "/api/v1/request" -> json("""{"id":6,"status":1}""")
                "/api/v1/auth/logout" -> json("{}")
                else -> error("unexpected path")
            }
        }
        fun open() = ClientServices(service.http, "1", secrets, TrackerConfig())
        val events = mutableListOf<JsonObject>()
        val client = open()
        val command = """connect:seerr:{"server":"https://seerr.example","method":"local","user":"demo","password":"test-only"}"""
        client.handle(command, events::add)
        assertEquals("connected", events.last()["states"]!!.jsonObject["seerr"]!!.jsonPrimitive.content)
        valid = false
        client.handle(command, events::add)
        assertEquals("true", events.last().getValue("failed").jsonPrimitive.content)
        assertEquals("auth", events.last().getValue("seerrStep").jsonPrimitive.content)
        assertTrue(events.last().keys.all { it in setOf("failed", "seerrStep", "status") })
        val restored = open()
        restored.handle("list", events::add)
        assertEquals("connected", events.last()["states"]!!.jsonObject["seerr"]!!.jsonPrimitive.content)
        restored.handle("seerr:browse:1:", events::add)
        assertEquals("A Film", events.last().getValue("titles").jsonArray.first().jsonObject.getValue("title").jsonPrimitive.content)
        restored.handle("seerr:request:42:movie", events::add)
        assertEquals("pending", events.last().getValue("requested").jsonPrimitive.content)
        restored.handle("disconnect:seerr", events::add)
        assertEquals("disconnected", events.last()["states"]!!.jsonObject["seerr"]!!.jsonPrimitive.content)
        assertFalse(events.toString().contains("test-only"))
        assertFalse(events.toString().contains("fresh-cookie"))
    }
}
