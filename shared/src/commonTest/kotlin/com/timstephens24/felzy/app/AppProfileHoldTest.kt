package com.timstephens24.felzy.app

import com.timstephens24.felzy.input.PlayerCommand
import com.timstephens24.felzy.model.FormFactor
import com.timstephens24.felzy.playback.session.PlayRequest
import com.timstephens24.felzy.presentation.navigation.Route
import com.timstephens24.felzy.profiles.LocalProfile
import com.timstephens24.felzy.profiles.ProfileIdentity
import com.timstephens24.felzy.settings.AppSettings
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

/**
 * "Ask for a profile on open" applies at boot, not when returning from a screensaver or another app.
 */
class AppProfileHoldTest {
    private class App(val session: AppSession, val platform: FakeAppPlatform, val graph: AppGraph) {
        val engine get() = platform.playbacks.last().scripted
        val store get() = assertNotNull(session.player.value).store
        val pickerShown get() = session.navigator.backStack.value.any { it == Route.ProfilePicker(required = true) }
    }

    private suspend fun TestScope.app(): App {
        val data = testData()
        data.profiles.upsert(LocalProfile(id = "a", displayName = "Ann", createdAt = 0))
        data.profiles.upsert(LocalProfile(id = "b", displayName = "Ben", createdAt = 0))
        ProfileIdentity(data).setActiveProfileId("a")
        data.deviceSettings.set(AppSettings.requireProfileSelectionOnOpen, true)
        val graph = testGraph(data)
        graph.setForeground(true)
        val platform = FakeAppPlatform(formFactor = FormFactor.HANDHELD)
        val app = App(AppSession(graph, platform), platform, graph)
        app.session.play(VIDEO)
        runCurrent()
        app.engine.open(600.0)
        runCurrent()
        assertEquals(listOf(false), app.engine.pauses, "the video plays")
        return app
    }

    private fun TestScope.away(app: App) {
        app.graph.setForeground(false)
        runCurrent()
        app.graph.setForeground(true)
        runCurrent()
    }

    @Test
    fun `returning from the screensaver keeps the profile without reopening the picker`() = runTest {
        val app = app()
        away(app)
        assertFalse(app.pickerShown)
        away(app)
        assertFalse(app.pickerShown, "repeated returns are not fresh launches")
        app.session.close()
    }

    @Test
    fun `a video playing on in picture in picture asks for no profile on return`() = runTest {
        val app = app()
        app.store.onPictureInPictureChanged(true)
        away(app)
        assertFalse(app.pickerShown)
        assertEquals(listOf(false), app.engine.pauses, "it played on")

        app.store.onPictureInPictureChanged(false)
        away(app)
        assertFalse(app.pickerShown, "leaving picture in picture is still not a fresh launch")
        app.session.close()
    }

    private companion object {
        val VIDEO = PlayRequest.Url("http://h/video.mkv")
    }
}
