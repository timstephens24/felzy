package com.timstephens24.felzy.app

import com.timstephens24.felzy.data.LocalData
import com.timstephens24.felzy.data.TestClock
import com.timstephens24.felzy.data.inMemoryDatabase
import com.timstephens24.felzy.data.settings.DeviceSettings
import com.timstephens24.felzy.importer.EarlierReleaseLocations
import com.timstephens24.felzy.input.InputProfile
import com.timstephens24.felzy.model.FormFactor
import com.timstephens24.felzy.music.CarRestrictionsSource
import com.timstephens24.felzy.music.FakeAudioPlayer
import com.timstephens24.felzy.music.FakeMusicSystem
import com.timstephens24.felzy.music.MusicSystem
import com.timstephens24.felzy.music.engine.AudioPlayer
import com.timstephens24.felzy.playback.HardwareDecoder
import com.timstephens24.felzy.playback.PlayerEngine
import com.timstephens24.felzy.playback.output.DisplayInfo
import com.timstephens24.felzy.playback.output.OutputPlan
import com.timstephens24.felzy.playback.output.PlaybackOutputHost
import com.timstephens24.felzy.playback.players.ExternalPlayerLauncher
import com.timstephens24.felzy.playback.session.ScriptedEngine
import com.timstephens24.felzy.presentation.homescreen.HomeScreen
import com.timstephens24.felzy.presentation.homescreen.HomeScreenArtwork
import com.timstephens24.felzy.presentation.homescreen.HomeScreenShelf
import com.timstephens24.felzy.presentation.player.MediaCommandHandler
import com.timstephens24.felzy.presentation.player.MediaControlsHost
import com.timstephens24.felzy.presentation.player.NowPlaying
import com.timstephens24.felzy.presentation.player.PlayerConfig
import com.timstephens24.felzy.presentation.player.PlayerStore
import com.timstephens24.felzy.presentation.settings.DeviceFeatures
import com.timstephens24.felzy.secrets.MemorySecretStore
import com.timstephens24.felzy.secrets.SecretStore
import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.http.HttpStatusCode
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.io.files.SystemTemporaryDirectory
import kotlin.time.Clock

/**
 * The OS side of the tests' app: every playback, fullscreen change and release lands in [log] in the order it happened,
 * a playback's entries prefixed with its number (`1: engine released`). With [externalPlayers], the device has external
 * players.
 * [opensUrls] false is a device where nothing opens a link (an Apple TV): [opened] still records what was asked. With
 * [homeScreen], the device is a TV with a home screen. [formFactor]: a desktop unless a test says otherwise. With
 * [car], the device is a car (Android Automotive) whose car service that is.
 */
internal class FakeAppPlatform(
    override val externalPlayers: ExternalPlayerLauncher? = null,
    var opensUrls: Boolean = true,
    override val homeScreen: FakeHomeScreen? = null,
    override val formFactor: FormFactor = FormFactor.DESKTOP,
    override val appleTv: Boolean = false,
    private val car: CarRestrictionsSource? = null,
) : AppPlatform {
    override val musicSystem: MusicSystem get() = car?.let(::FakeMusicSystem) ?: super.musicSystem

    val log = mutableListOf<String>()
    val playbacks = mutableListOf<FakePlatformPlayback>()
    val opened = mutableListOf<String>()
    val clipboard = mutableListOf<String>()
    var exits = 0

    /** Every ask for the notification permission (Android 13+'s system prompt). */
    var notificationAsks = 0

    override val notificationPermission = NotificationPermission { notificationAsks++ }

    override val device = DeviceIdentity(platform = "Linux", platformVersion = "6.1", deviceModel = "Linux", deviceName = "test-box", isTv = false)

    override val playerConfig = PlayerConfig.defaults(InputProfile.DESKTOP, doubleClickIntervalMillis = 500)

    override fun createPlayback(settings: DeviceSettings): PlatformPlayback = FakePlatformPlayback(playbacks.size + 1, log).also { playbacks += it }

    override fun createMusicAudioPlayer(): AudioPlayer = FakeAudioPlayer()

    /** The window's fullscreen as [setFullscreen] left it, or as a test sets it (Start in fullscreen, F11 at a screen). */
    var windowFullscreen = false

    override val isFullscreen get() = windowFullscreen

    override fun setFullscreen(fullscreen: Boolean) {
        log += "fullscreen $fullscreen"
        windowFullscreen = fullscreen
    }

    override fun openUrl(url: String): Boolean {
        opened += url
        return opensUrls
    }

    override fun setClipboardText(text: String, sensitive: Boolean) {
        clipboard += text
    }

    override fun deviceFeatures() =
        DeviceFeatures(hardwareDecoding = true, hdr = false, matchFrameRate = false, audioPassthrough = false)

    /** The tests' app bundles no resources. */
    override fun bundledTexts(folder: String): List<BundledText> = emptyList()

    override fun exit() {
        exits++
    }
}

/** A TV's home screen drawing [artwork]: [published] is every shelf the app published, in order. */
internal class FakeHomeScreen(override val artwork: HomeScreenArtwork = HomeScreenArtwork.LANDSCAPE) : HomeScreen {
    val published = mutableListOf<HomeScreenShelf>()

    override fun publish(shelf: HomeScreenShelf) {
        published += shelf
    }
}

/**
 * One playback's engine (a [ScriptedEngine]), media controls and display output, logging what happens to them; [awake]
 * is every [keepDisplayAwake] it got, in order.
 */
internal class FakePlatformPlayback(private val number: Int, private val log: MutableList<String>) : PlatformPlayback {
    val scripted = ScriptedEngine()
    var attached: PlayerStore? = null
        private set
    val awake = mutableListOf<Boolean>()

    var beforeClose: ((() -> Unit) -> Unit)? = null
    override val engine: PlayerEngine = object : PlayerEngine by scripted, com.timstephens24.felzy.playback.PlaybackExitHost {
        override fun prepareForClose(onReady: () -> Unit) { beforeClose?.invoke(onReady) ?: onReady() }
        override fun release() {
            scripted.release()
            log += "$number: engine released"
        }
    }

    override val hardwareDecoder = HardwareDecoder.WINDOWS

    override val mediaControls = object : MediaControlsHost {
        override fun show(nowPlaying: NowPlaying, commands: MediaCommandHandler) = Unit

        override fun hide() {
            log += "$number: controls hidden"
        }
    }

    override val output = object : PlaybackOutputHost {
        override suspend fun display() = DisplayInfo(modes = emptyList(), current = null, hdrSupported = false, hdrEnabled = false)

        override suspend fun apply(plan: OutputPlan) = true

        override fun restore() {
            log += "$number: display restored"
        }
    }

    override fun attach(store: PlayerStore) {
        attached = store
        log += "$number: attached"
    }

    override fun keepDisplayAwake(awake: Boolean) {
        this.awake += awake
    }

    override fun release() {
        log += "$number: platform released"
    }
}

/**
 * An [AppGraph] on the test's scheduler: [data] (by default an in-memory database of its own), [http] (by default a
 * client every request of which gets a 404), [clock] (by default the system's), [secrets] (by default in memory),
 * [earlierRelease] (by default none), [filesDirectory] (by default the system's temporary directory), and a scope that
 * ends with the test.
 */
internal fun TestScope.testGraph(
    data: LocalData = testData(),
    http: HttpClient = HttpClient(MockEngine { respond("", HttpStatusCode.NotFound) }),
    clock: Clock = Clock.System,
    secrets: SecretStore = MemorySecretStore(),
    earlierRelease: EarlierReleaseLocations? = null,
    filesDirectory: String = SystemTemporaryDirectory.toString(),
): AppGraph {
    return AppGraph(
        data = data,
        secrets = secrets,
        flavor = BuildFlavor.SIDELOADED,
        appVersion = "test",
        http = http,
        scope = CoroutineScope(backgroundScope.coroutineContext + Job(backgroundScope.coroutineContext[Job])),
        clock = clock,
        filesDirectory = filesDirectory,
        requestDispatcher = StandardTestDispatcher(testScheduler),
        timeSource = testScheduler.timeSource,
        earlierRelease = earlierRelease,
    )
}

/** Local data in an in-memory database on the test's scheduler. */
internal fun TestScope.testData(): LocalData {
    val clock = TestClock()
    return LocalData(inMemoryDatabase(), { clock.now }, StandardTestDispatcher(testScheduler))
}
