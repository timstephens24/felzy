package com.timstephens24.felzy.app

import com.timstephens24.felzy.input.InputEvent
import com.timstephens24.felzy.input.PlayerCommand
import com.timstephens24.felzy.model.FormFactor
import com.timstephens24.felzy.net.NetworkState
import com.timstephens24.felzy.playback.output.VideoCapabilities
import com.timstephens24.felzy.presentation.detail.DetailScreenModel
import com.timstephens24.felzy.presentation.home.HomeScreenModel
import com.timstephens24.felzy.presentation.navigation.AuthErrorBannerUi
import com.timstephens24.felzy.presentation.navigation.Route
import com.timstephens24.felzy.presentation.navigation.ScreenFocusState
import com.timstephens24.felzy.presentation.navigation.ShellBack
import com.timstephens24.felzy.presentation.navigation.ShellUiState
import com.timstephens24.felzy.presentation.navigation.TopLevelDestination
import com.timstephens24.felzy.presentation.onboarding.SignInScreenModel
import com.timstephens24.felzy.presentation.player.PlayerUiState
import com.timstephens24.felzy.presentation.player.TimelineState
import com.timstephens24.felzy.presentation.theme.Appearance
import com.timstephens24.felzy.settings.AppSettings
import com.timstephens24.felzy.settings.GridSpacing
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.map

/** Platform operations the renderer needs. Storage keys, HTTP clients and account tokens stay in the app. */
interface UiServices {
    val appearance: StateFlow<Appearance>
    val network: StateFlow<NetworkState>
    val authErrors: StateFlow<AuthErrorBannerUi?>
    val visible: Flow<Boolean>
    fun signIn(): SignInScreenModel?
    fun signInAgain()
    fun capabilities(): UiCapabilities
    suspend fun setLibraryDensity(density: Int)
    suspend fun setGridSpacing(spacing: GridSpacing?)
}

/** Hardware form factor can differ from Appearance.formFactor when TV mode is forced. */
data class UiCapabilities(
    val hardware: FormFactor,
    val lowEndHardware: Boolean,
    val fileDialogs: Boolean,
    val alwaysOnTop: Boolean,
    val video: VideoCapabilities,
)

private class SessionServices(private val app: AppSession, private val platform: AppPlatform) : UiServices {
    override val appearance get() = app.appearance
    override val network get() = app.graph.network
    override val authErrors get() = app.authErrorBanner
    override val visible get() = app.graph.visible
    override fun signIn(): SignInScreenModel? = app.signIn(Route.SignIn)
    override fun signInAgain() = app.signInAgain()

    override fun capabilities() = UiCapabilities(
        platform.formFactor, platform.lowEndHardware, platform.hasFileDialogs, platform.keepsOnTop, platform.videoCapabilities(),
    )

    override suspend fun setLibraryDensity(density: Int) {
        require(density in AppSettings.LIBRARY_DENSITY_RANGE)
        app.graph.data.deviceSettings.set(AppSettings.libraryDensity, density)
    }

    override suspend fun setGridSpacing(spacing: GridSpacing?) {
        app.graph.data.deviceSettings.set(AppSettings.gridSpacing, spacing)
    }
}

/** Rendering contract for a single playback. Use on the app thread. Old controls cannot command a replacement. */
interface PlaybackControls {
    val state: StateFlow<PlayerUiState>
    val timeline: StateFlow<TimelineState>
    fun dispatch(command: PlayerCommand): Boolean
    fun onInput(event: InputEvent): Boolean
}

private class SessionControls(
    private val app: AppSession,
    private val active: ActivePlayback,
) : PlaybackControls {
    override val state get() = active.store.state
    override val timeline get() = active.store.timeline

    override fun dispatch(command: PlayerCommand): Boolean {
        if (app.player.value !== active) return false
        active.store.dispatch(command)
        return true
    }

    override fun onInput(event: InputEvent): Boolean =
        app.player.value === active && active.store.onInput(event)
}

/**
 * Shared screen entry points for both UI families. Call on the app thread. Observe [routes] and [profileSession]
 * and reacquire the current screen when either changes. The navigator releases stores on removal.
 */
class SessionUi internal constructor(private val app: AppSession, platform: AppPlatform) {
    val services: UiServices = SessionServices(app, platform)
    val shell: StateFlow<ShellUiState> get() = app.shell.state
    val routes: StateFlow<List<Route>> get() = app.navigator.backStack
    val profileSession: StateFlow<Int> get() = app.profileSession
    val playback: Flow<PlaybackControls?> = app.player.map { active -> active?.let { SessionControls(app, it) } }

    fun home(): HomeScreenModel? = app.home(Route.Home)
    fun details(route: Route.MediaDetail): DetailScreenModel? = app.mediaDetail(route)
    fun select(tab: TopLevelDestination) {
        if (app.navigator.current != Route.Player) app.shell.select(tab)
    }

    /** A route keeps logical focus across tab switches. Native view handles stay with the renderer. */
    fun focus(route: Route): ScreenFocusState? =
        app.navigator.retain(route, "ui.focus", { ScreenFocusState() }, {})

    /** Null means the player owns Back, including its asynchronous close barrier. */
    fun back(exitImmediately: Boolean = false): ShellBack? {
        if (app.navigator.current != Route.Player) return app.shell.back(exitImmediately)
        app.player.value?.store?.dispatch(PlayerCommand.Back)
        return null
    }
}
