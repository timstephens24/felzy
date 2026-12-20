package com.timstephens24.felzy.trackers

import com.timstephens24.felzy.secrets.MemorySecretStore
import com.timstephens24.felzy.trackers.client.*
import kotlinx.coroutines.test.runTest
import kotlin.test.*
import kotlinx.serialization.json.*

class ClientServicesTest {
    @Test fun seerrReportsTheFailureStageWithoutLeakingTheAddress() = runTest {
        val server=ScriptedService(this) { request ->
            when(request.path){
                "/api/v1/settings/public" -> Answer(404)
                else -> error("unexpected request")
            }
        }
        val client=ClientServices(server.client,"1",MemorySecretStore(),TrackerConfig(traktClientId="fixture"))
        val events=mutableListOf<JsonObject>()
        client.handle("""connect:seerr:{"server":"http://test.invalid:5055","confirmHttp":true,"method":"plex"}""",events::add)
        assertEquals("probe",events.single()["seerrStep"]?.jsonPrimitive?.content)
        assertFalse(events.toString().contains("test.invalid"))
        assertEquals(1,server.to("/api/v1/settings/public").size)
    }

    @Test fun seerrUsesOnlyTheExplicitlyChosenTransport() {
        fun endpoint(url:String,confirm:Boolean=false)=seerrEndpoint(buildJsonObject {
            put("server",url)
            put("confirmHttp",confirm)
        })
        assertEquals("https://example.test/requests",endpoint("https://example.test/requests/"))
        for(url in listOf("http://192.168.1.2:5055","http://seerr.local","http://media:5055/base","http://example.test")){
            assertFails { endpoint(url) }
            assertEquals(url,endpoint(url,true))
        }
        for(url in listOf("ftp://media","https://user:pass@media","https://media/?key=x",
            "https://media/#x","http:///path","https://media:65536","http://media:0"))
            assertFails { endpoint(url,true) }
    }

    @Test
    fun traktChecksIdentityBeforeSavingAndRestoresOnlyItsOwnSession() = runTest {
        val secrets = MemorySecretStore()
        var valid = false
        val server = ScriptedService(this) { request ->
            when (request.path) {
                "/oauth/device/code" -> json("""{"device_code":"private-code","user_code":"TEST","verification_url":"https://trakt.tv/activate","expires_in":600,"interval":1}""")
                "/oauth/device/token" -> json("""{"access_token":"private-access","expires_in":86400,"refresh_token":"private-refresh"}""")
                "/users/settings" -> if (valid) json("""{"user":{"username":"fixture"}}""") else Answer(401)
                "/sync/history" -> json("""{"added":{"movies":1}}""")
                "/oauth/revoke" -> Answer(200)
                else -> error("unexpected path")
            }
        }
        fun open() = ClientServices(server.client, "1", secrets, TrackerConfig(traktClientId = "fixture"), timeSource = testScheduler.timeSource)
        val events = mutableListOf<JsonObject>()
        val client = open()
        assertFailsWith<IllegalStateException> { client.handle("connect:trakt", events::add) }
        assertTrue(secrets.entries.isEmpty())
        valid = true
        client.handle("connect:trakt", events::add)
        assertEquals("TEST", events.first()["code"]?.jsonPrimitive?.content)
        val restarted = open()
        restarted.handle("list", events::add)
        assertEquals("connected", events.last()["states"]?.jsonObject?.get("trakt")?.jsonPrimitive?.content)
        val completed = """history:{"watched":true,"providers":{"Tmdb":"42"}}"""
        restarted.handle(completed, events::add)
        assertEquals(0, server.to("/sync/history").size)
        restarted.handle("enable:trakt", events::add)
        assertEquals("trakt", events.last().getValue("syncing").jsonArray.single().jsonPrimitive.content)
        open().handle(completed, events::add)
        assertEquals(1, server.to("/sync/history").size)
        val manual = completed.replaceFirst("{", "{\"manual\":true,")
        restarted.handle(manual, events::add)
        assertEquals(1, server.to("/sync/history").size)
        restarted.handle("libraries:trakt:only:1", events::add)
        val inLibrary = completed.replace("watched", "library\":\"1\",\"watched")
        open().handle(completed, events::add)
        assertEquals(1, server.to("/sync/history").size)
        open().handle(inLibrary, events::add)
        assertEquals(2, server.to("/sync/history").size)
        restarted.handle("libraries:trakt:except:1", events::add)
        open().handle(inLibrary, events::add)
        assertEquals(2, server.to("/sync/history").size)
        restarted.handle("libraries:trakt:all:", events::add)
        restarted.handle("disable:trakt", events::add)
        restarted.handle(completed, events::add)
        assertEquals(2, server.to("/sync/history").size)
        restarted.handle("manualOn:trakt", events::add)
        open().handle(manual, events::add)
        open().handle(completed, events::add)
        assertEquals(3, server.to("/sync/history").size)
        restarted.handle("manualOff:trakt", events::add)
        open().handle(manual, events::add)
        assertEquals(3, server.to("/sync/history").size)
        restarted.handle("disconnect:trakt", events::add)
        assertEquals("disconnected", events.last()["states"]?.jsonObject?.get("trakt")?.jsonPrimitive?.content)
        assertFalse(events.toString().contains("private-"))
        assertEquals(1, server.to("/oauth/revoke").size)
    }
}
