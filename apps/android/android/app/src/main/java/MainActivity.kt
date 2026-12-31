package com.timstephens24.felzy.rnlab

import android.app.Application
import android.view.KeyEvent
import com.facebook.react.*
import com.facebook.react.bridge.*
import com.facebook.react.defaults.DefaultReactActivityDelegate
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.uimanager.ViewManager
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.annotations.ReactProp
import android.widget.ImageView
import android.graphics.Bitmap
import com.timstephens24.felzy.lab.Clip

internal fun android.content.Context.touchClient() =
    com.timstephens24.felzy.lab.useTouchLayout(this)

class MainActivity : ReactActivity() {
    // The React host outlives activities. Each root must receive only its own remote events.
    private val keyChannel = "labKey-" + java.util.UUID.randomUUID()
    override fun onCreate(savedInstanceState: android.os.Bundle?) {
        intent.replaceExtras(null as android.os.Bundle?)
        super.onCreate(savedInstanceState)
        if (savedInstanceState == null) handleLauncher(intent)
        if (touchClient()) {
            window.setBackgroundDrawable(android.graphics.drawable.ColorDrawable(android.graphics.Color.BLACK))
            window.clearFlags(android.view.WindowManager.LayoutParams.FLAG_FULLSCREEN)
            val content = findViewById<android.view.View>(android.R.id.content)
            androidx.core.view.ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
                val bars = insets.getInsets(androidx.core.view.WindowInsetsCompat.Type.systemBars() or
                    androidx.core.view.WindowInsetsCompat.Type.displayCutout())
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
                insets
            }
        }
    }
    override fun onNewIntent(intent: android.content.Intent) {
        super.onNewIntent(intent)
        handleLauncher(intent)
    }

    private fun handleLauncher(intent: android.content.Intent) {
        if (intent.action != android.content.Intent.ACTION_VIEW ||
            intent.flags and android.content.Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
        val url = intent.dataString ?: return
        intent.data = null
        com.timstephens24.felzy.lab.LauncherLink.parse(url)?.let { lab.launchTitle(it) }
    }

    val lab by lazy { com.timstephens24.felzy.lab.ClientHost(this).apply {
        if (touchClient()) playbackChanged = { playing ->
            runOnUiThread {
                val controller = androidx.core.view.WindowCompat.getInsetsController(window, window.decorView)
                val bars = androidx.core.view.WindowInsetsCompat.Type.systemBars()
                if (playing) {
                    if (org.json.JSONObject(getSharedPreferences("lab-player",0).getString("preferences","{}") ?: "{}").optBoolean("rotationLock")) {
                        requestedOrientation=android.content.pm.ActivityInfo.SCREEN_ORIENTATION_LOCKED
                    }
                    controller.systemBarsBehavior = androidx.core.view.WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                    controller.hide(bars)
                } else {
                    if(requestedOrientation==android.content.pm.ActivityInfo.SCREEN_ORIENTATION_LOCKED)
                        requestedOrientation=android.content.pm.ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                    controller.show(bars)
                    controller.systemBarsBehavior = androidx.core.view.WindowInsetsControllerCompat.BEHAVIOR_DEFAULT
                }
            }
        }
        redraw = {
            (application as MainApplication).reactHost.currentReactContext?.emitDeviceEvent(keyChannel, "")
        }
    } }
    override fun onActivityResult(requestCode:Int,resultCode:Int,data:android.content.Intent?) {
        if (com.timstephens24.felzy.lab.ExternalVideo.activityResult(requestCode,resultCode,data)) return
        if(requestCode!=7801) return super.onActivityResult(requestCode,resultCode,data)
        lab.voice(if(resultCode==RESULT_OK) data?.getStringArrayListExtra(android.speech.RecognizerIntent.EXTRA_RESULTS)?.firstOrNull() else null)
    }
    // Screen-off can precede onStop or leave the activity started. Close the HDMI
    // session once, via the same progress-saving path as leaving the player.
    private val tvSleep = object : android.content.BroadcastReceiver() {
        override fun onReceive(context: android.content.Context, intent: android.content.Intent) {
            if (intent.action == android.content.Intent.ACTION_SCREEN_OFF) lab.endPlayer()
        }
    }
    private var watchingSleep = false
    override fun onStart() {
        super.onStart()
        if (!touchClient()) {
            registerReceiver(tvSleep, android.content.IntentFilter(android.content.Intent.ACTION_SCREEN_OFF))
            watchingSleep = true
        }
        lab.foreground(true)
    }
    fun listen() {
        if(!touchClient() || !lab.hasPlayback() || isFinishing) return
        val intent=android.content.Intent(this,ListeningService::class.java)
        runCatching {
            if(android.os.Build.VERSION.SDK_INT>=26) startForegroundService(intent) else startService(intent)
            lab.backgroundAudio(true)
            if(!moveTaskToBack(true)) lab.backgroundAudio(false)
        }.onFailure { lab.backgroundAudio(false) }
    }
    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if(touchClient() && lab.autoPip())pip()
    }
    fun pip() {
        if (touchClient() && android.os.Build.VERSION.SDK_INT >= 26 &&
            packageManager.hasSystemFeature("android.software.picture_in_picture") &&
            lab.hasPlayback() && !isInPictureInPictureMode && !isFinishing) {
            runCatching { enterPictureInPictureMode(android.app.PictureInPictureParams.Builder()
                .setAspectRatio(android.util.Rational(16, 9)).build()) }
        }
    }
    override fun onStop() {
        if (watchingSleep) {
            unregisterReceiver(tvSleep)
            watchingSleep = false
        }
        cancelSelect()
        lab.foreground(false)
        super.onStop()
    }
    override fun onDestroy() {
        lab.close()
        super.onDestroy()
    }
    override fun onConfigurationChanged(config: android.content.res.Configuration) {
        super.onConfigurationChanged(config)
        lab.resize()
    }
    // Non-TV Android hosts do not emit the TV fork's focus events.
    private var selectPending = false
    private fun emitKey(action:String) {
        (application as MainApplication).reactHost.currentReactContext?.emitDeviceEvent(keyChannel, action)
    }
    private val longSelect = Runnable {
        if (selectPending && hasWindowFocus()) {
            selectPending = false
            emitKey("context")
        }
    }
    private fun cancelSelect() {
        window.decorView.removeCallbacks(longSelect)
        selectPending = false
    }
    override fun onWindowFocusChanged(hasFocus:Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (!hasFocus) cancelSelect()
        else if (!touchClient()) emitKey("") // Re-read the current panel after returning from Fire TV Home.
    }
    private var lastMove = 0L
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) Clip.report("key")
        val channelInfo = event.keyCode == KeyEvent.KEYCODE_CHANNEL_UP && lab.hasRecordedVideo()
        if ((channelInfo || event.keyCode == KeyEvent.KEYCODE_MENU || event.keyCode == KeyEvent.KEYCODE_INFO) &&
            lab.hasPlayback() && !touchClient()) {
            if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) emitKey("playbackInfo")
            return true
        }
        if (lab.media(event)) return true
        if (touchClient() && event.keyCode != KeyEvent.KEYCODE_BACK) return super.dispatchKeyEvent(event)
        val key = when (event.keyCode) {
            KeyEvent.KEYCODE_MEDIA_PLAY, KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> "play"
            KeyEvent.KEYCODE_BACK -> "back"
            KeyEvent.KEYCODE_DPAD_LEFT -> "left"
            KeyEvent.KEYCODE_DPAD_RIGHT -> "right"
            KeyEvent.KEYCODE_DPAD_UP -> "up"
            KeyEvent.KEYCODE_DPAD_DOWN -> "down"
            KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER -> "select"
            else -> return super.dispatchKeyEvent(event)
        }
        if (lab.openingLibrary && key != "back") {
            cancelSelect()
            return true
        }
        if (key == "select") {
            if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) {
                cancelSelect()
                selectPending = true
                window.decorView.postDelayed(longSelect, 350L)
            } else if (event.action == KeyEvent.ACTION_UP) {
                val fire = selectPending && !event.isCanceled
                cancelSelect()
                if (fire) emitKey(if (event.eventTime - event.downTime >= 350) "context" else "select")
            }
        } else if (event.action == KeyEvent.ACTION_DOWN &&
            (event.repeatCount == 0 || (key != "back" && event.eventTime - lastMove >= 60))) {
            cancelSelect()
            lastMove = event.eventTime
            emitKey(key)
        }
        return true
    }
    override fun getMainComponentName() = "FelzyBeta"
    override fun createReactActivityDelegate() =
        object : DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled) {
            override fun getLaunchOptions() = android.os.Bundle().apply {
                putString("keyChannel", keyChannel)
            }
        }
}

class Transport(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    override fun getName() = "Transport"
    override fun getConstants(): MutableMap<String,Any> = mutableMapOf(
        "mobile" to reactApplicationContext.touchClient(),
        "canPip" to (android.os.Build.VERSION.SDK_INT >= 26 &&
            reactApplicationContext.packageManager.hasSystemFeature("android.software.picture_in_picture")))
    @ReactMethod fun profileRequest(request: String, reply: Promise) {
        // Keep the expensive PIN verifier off the UI and RN bridge threads.
        profileWorker.execute {
            try {
                val store = reactApplicationContext.getSharedPreferences("local-profiles-v1", android.content.Context.MODE_PRIVATE)
                val message = org.json.JSONObject(request)
                val raw = store.getString("data", "") ?: ""
                val result = when(message.getString("op")) {
                    "read" -> raw
                    "sync" -> {
                        val interfaces = java.net.NetworkInterface.getNetworkInterfaces()?.toList().orEmpty()
                            .filter { it.isUp && !it.isLoopback }
                            .flatMap { it.inetAddresses.toList() }
                            .mapNotNull { it.hostAddress }
                        exchange.request(request, interfaces.joinToString(","))
                    }
                    "random" -> java.util.UUID.randomUUID().toString().replace("-", "")
                    "derive" -> {
                        val pin = message.getString("pin")
                        val salt = message.getString("salt")
                        require(pin.matches(Regex("[0-9]{4,8}")) && salt.matches(Regex("[a-f0-9]{32}")))
                        val spec = javax.crypto.spec.PBEKeySpec(pin.toCharArray(), salt.toByteArray(), 600000, 256)
                        val bytes = javax.crypto.SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
                        spec.clearPassword()
                        android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP)
                    }
                    "write" -> {
                        val revision = message.getLong("revision")
                        val data = message.getString("data")
                        val next = org.json.JSONObject(data)
                        val current = if(raw.isEmpty()) 0L else org.json.JSONObject(raw).getLong("revision")
                        require(data.length <= 2097152 && revision == current && next.getLong("revision") == current+1 && next.getInt("version") == 1)
                        check(store.edit().putString("data", data).commit())
                        ""
                    }
                    else -> error("Unknown profile operation")
                }
                reply.resolve(result)
            } catch (_: Exception) {
                reply.reject("profile", "Profile operation unavailable")
            }
        }
    }
    private companion object {
        val profileWorker = java.util.concurrent.Executors.newSingleThreadExecutor()
        val exchange by lazy { com.timstephens24.felzy.cast.ProfileExchange() }
    }

    @ReactMethod fun listen() {
        val activity = reactApplicationContext.currentActivity as? MainActivity ?: return
        activity.runOnUiThread { activity.listen() }
    }
    @ReactMethod fun pip() {
        val activity = reactApplicationContext.currentActivity as? MainActivity ?: return
        activity.runOnUiThread { activity.pip() }
    }
    @ReactMethod(isBlockingSynchronousMethod = true)
    fun homeLogo(version: Double, index: Double): Int =
        (reactApplicationContext.currentActivity as? MainActivity)?.lab?.homeLogo(version.toInt(),index.toInt()) ?: 0
    @ReactMethod(isBlockingSynchronousMethod = true)
    fun homeArt(version: Double, index: Double, wide: Boolean, preview: Boolean): Int =
        (reactApplicationContext.currentActivity as? MainActivity)?.lab?.homeArt(version.toInt(),index.toInt(),wide,preview) ?: 0
    @ReactMethod fun signIn(id:Double,address:String,user:String,password:String) {
        (reactApplicationContext.currentActivity as? MainActivity)?.lab?.signIn(id.toInt(),address,user,password)
    }
    @ReactMethod fun report(marker: String) = Clip.report(marker)
    @ReactMethod(isBlockingSynchronousMethod = true)
    fun scene(action: String, w: Double, h: Double, x: Double, y: Double): String =
        (reactApplicationContext.currentActivity as? MainActivity)?.lab?.scene(
            action, w.toInt(), h.toInt(), x.toFloat(), y.toFloat()
        ) ?: ""
}

class PosterView(context: ThemedReactContext) : ImageView(context) {
    var original: Bitmap? = null
    var blurred = false

    private var rendered: Bitmap? = null
    private var wasBlurred = false

    fun display() {
        if (rendered === original && wasBlurred == blurred) return
        rendered = original
        wasBlurred = blurred
        val source = original
        setImageBitmap(if (blurred && source != null) blurThumbnail(source) else source)
    }

    // Three box passes approximate a Gaussian. Bound the work on older Fire TVs
    // and leave the cached original intact for views without spoiler protection.
    private fun blurThumbnail(source: Bitmap): Bitmap {
        val width = minOf(96, source.width)
        val height = maxOf(1, source.height * width / source.width)
        val small = Bitmap.createScaledBitmap(source, width, height, true)
        val pixels = IntArray(width * height)
        val scratch = IntArray(pixels.size)
        small.getPixels(pixels, 0, width, 0, 0, width, height)
        repeat(3) {
            blurRows(pixels, scratch, width, height)
            blurRows(scratch, pixels, height, width)
        }
        return Bitmap.createBitmap(pixels, width, height, Bitmap.Config.ARGB_8888)
    }

    // Write transposed rows so the next pass blurs the other axis.
    private fun blurRows(input: IntArray, output: IntArray, width: Int, height: Int) {
        val radius = 4
        val count = radius * 2 + 1
        for (y in 0 until height) {
            val start = y * width
            var r = 0
            var g = 0
            var b = 0
            for (x in -radius until width + radius) {
                val add = input[start + x.coerceIn(0, width - 1)]
                r += (add ushr 16) and 255
                g += (add ushr 8) and 255
                b += add and 255
                if (x < radius) continue
                output[(x - radius) * height + y] = android.graphics.Color.rgb(r / count, g / count, b / count)
                val remove = input[start + maxOf(0, x - 2 * radius)]
                r -= (remove ushr 16) and 255
                g -= (remove ushr 8) and 255
                b -= remove and 255
            }
        }
    }
}

class PosterManager : SimpleViewManager<PosterView>() {
    override fun getName() = "FelzyArt"
    override fun createViewInstance(context: ThemedReactContext) = PosterView(context).apply {
        scaleType = ImageView.ScaleType.CENTER_CROP
    }

    @ReactProp(name = "contain", defaultBoolean = false)
    fun setContain(view: PosterView, contain: Boolean) {
        view.scaleType = if(contain) ImageView.ScaleType.FIT_CENTER else ImageView.ScaleType.CENTER_CROP
    }

    @ReactProp(name = "handle")
    fun setHandle(view: PosterView, handle: Int) {
        val activity = (view.context as ThemedReactContext).currentActivity as? MainActivity
        view.original = activity?.lab?.bitmap(handle)
    }

    @ReactProp(name = "blurred", defaultBoolean = false)
    fun setBlurred(view: PosterView, blurred: Boolean) {
        view.blurred = blurred
    }

    override fun onAfterUpdateTransaction(view: PosterView) {
        super.onAfterUpdateTransaction(view)
        view.display()
    }
}

class MainApplication : Application(), ReactApplication {
    override val reactHost: ReactHost by lazy {
        getDefaultReactHost(applicationContext, PackageList(this).packages.apply {
            add(object : ReactPackage {
                override fun createNativeModules(c: ReactApplicationContext) = listOf<NativeModule>(Transport(c))
                override fun createViewManagers(c: ReactApplicationContext) = listOf<ViewManager<*, *>>(PosterManager())
            })
        })
    }
    override fun onCreate() {
        super.onCreate()
        ReactNativeApplicationEntryPoint.loadReactNative(this)
    }
}

/** Keep the active native session alive only after explicit Audio Only selection. */
class ListeningService : android.app.Service() {
    override fun onBind(intent:android.content.Intent?) : android.os.IBinder? = null

    override fun onStartCommand(intent:android.content.Intent?,flags:Int,startId:Int):Int {
        val channel="playback"
        val builder=if(android.os.Build.VERSION.SDK_INT>=26) {
            val manager=getSystemService(android.app.NotificationManager::class.java)
            manager.createNotificationChannel(android.app.NotificationChannel(channel,"Playback",
                android.app.NotificationManager.IMPORTANCE_LOW))
            android.app.Notification.Builder(this,channel)
        } else @Suppress("DEPRECATION") android.app.Notification.Builder(this)
        val launch=android.content.Intent(this,MainActivity::class.java)
            .addFlags(android.content.Intent.FLAG_ACTIVITY_SINGLE_TOP or android.content.Intent.FLAG_ACTIVITY_CLEAR_TOP)
        startForeground(158,builder.setSmallIcon(android.R.drawable.ic_media_play)
            .setContentTitle(applicationInfo.loadLabel(packageManager)).setContentText("Audio Only · Return to Video")
            .setContentIntent(android.app.PendingIntent.getActivity(this,0,launch,android.app.PendingIntent.FLAG_IMMUTABLE))
            .setOngoing(true).build())
        return START_NOT_STICKY
    }
}
