package com.edde746.plezy.updates

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Process
import android.provider.Settings
import androidx.core.content.FileProvider
import com.edde746.plezy.ui.updates.InstallerUpdate
import com.edde746.plezy.ui.updates.InstallerUpdater
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.zip.ZipFile

/** Sideloaded Felzy only. Android always asks the user before installing. */
internal class AndroidApkUpdater(private val context: Context, private val activity: () -> Activity?) : InstallerUpdater {
    private val beta = context.packageName.endsWith(".dev")
    private val abi = (if (Process.is64Bit()) Build.SUPPORTED_64_BIT_ABIS else Build.SUPPORTED_32_BIT_ABIS).firstOrNull()
        ?: error("No supported Android ABI")

    private data class Update(val apk: AndroidApkRelease) : InstallerUpdate {
        override val version: String get() = apk.version
        override val notesUrl: String? get() = apk.notesUrl
    }

    override suspend fun check(): InstallerUpdate? = withContext(Dispatchers.IO) {
        @Suppress("DEPRECATION")
        val version = context.packageManager.getPackageInfo(context.packageName, 0).versionName ?: error("Missing installed version")
        androidApkRelease(readText("https://api.github.com/repos/timstephens24/felzy/releases?per_page=100", 4 * 1024 * 1024), abi, beta, version)?.let(::Update)
    }

    override suspend fun install(update: InstallerUpdate, progress: (Float) -> Unit) {
        val release = (update as? Update)?.apk ?: error("Unknown Android update")
        val apk = withContext(Dispatchers.IO) {
            val directory = File(context.cacheDir, "updates").apply { mkdirs() }
            val file = File(directory, "felzy-update.apk")
            val checksum = release.sha256 ?: androidApkChecksum(readText(checkNotNull(release.checksumsUrl), 1024 * 1024), release.name)
                ?: error("The update has no matching SHA-256 checksum")
            if (!file.isFile || file.length() != release.size || sha256(file) != checksum) {
                val partial = File(directory, "felzy-update.apk.part")
                val connection = open(release.url)
                try {
                    var received = 0L
                    var lastProgress = -1f
                    val hash = MessageDigest.getInstance("SHA-256")
                    connection.inputStream.use { input ->
                        partial.outputStream().use { output ->
                            val buffer = ByteArray(64 * 1024)
                            while (true) {
                                currentCoroutineContext().ensureActive()
                                val count = input.read(buffer)
                                if (count < 0) break
                                received += count
                                check(received <= release.size && received <= MAX_ANDROID_APK_BYTES) { "APK exceeds expected size" }
                                output.write(buffer, 0, count)
                                hash.update(buffer, 0, count)
                                val share = received.toFloat() / release.size
                                if (share - lastProgress >= 0.01f || received == release.size) {
                                    progress(share)
                                    lastProgress = share
                                }
                            }
                        }
                    }
                    check(received == release.size && hex(hash.digest()) == checksum) { "APK checksum or size does not match" }
                    check(!file.exists() || file.delete()) { "Cannot replace cached update" }
                    check(partial.renameTo(file)) { "Cannot store update" }
                } finally {
                    connection.disconnect()
                    partial.delete()
                }
            }
            verify(file, release.version)
            file
        }
        withContext(Dispatchers.Main) {
            val owner = activity()?.takeUnless { it.isFinishing || it.isDestroyed } ?: error("Reopen Settings to install the update")
            if (Build.VERSION.SDK_INT >= 26 && !context.packageManager.canRequestPackageInstalls()) {
                owner.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}")))
            } else {
                val uri = FileProvider.getUriForFile(owner, "${context.packageName}.fileprovider", apk)
                owner.startActivity(Intent(Intent.ACTION_INSTALL_PACKAGE).apply {
                    setDataAndType(uri, "application/vnd.android.package-archive")
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                })
            }
        }
    }

    @Suppress("DEPRECATION")
    private fun verify(file: File, version: String) {
        val pm = context.packageManager
        val archive = pm.getPackageArchiveInfo(file.path, PackageManager.GET_SIGNATURES) ?: error("Invalid update APK")
        val installed = pm.getPackageInfo(context.packageName, PackageManager.GET_SIGNATURES)
        fun identity(info: android.content.pm.PackageInfo) = AndroidApkIdentity(
            info.packageName, info.versionName.orEmpty(),
            if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else info.versionCode.toLong(),
            info.signatures?.map { it.toCharsString() }?.toSet().orEmpty(),
        )
        verifyAndroidApkIdentity(identity(installed), identity(archive), version)
        ZipFile(file).use { zip -> check(zip.getEntry("lib/$abi/libmpv.so") != null) { "Update does not contain this device's native libraries" } }
    }

    private suspend fun sha256(file: File): String {
        val hash = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buffer = ByteArray(64 * 1024)
            while (true) {
                currentCoroutineContext().ensureActive()
                val count = input.read(buffer)
                if (count < 0) break
                hash.update(buffer, 0, count)
            }
        }
        return hex(hash.digest())
    }

    private fun hex(bytes: ByteArray): String = bytes.joinToString("") { "%02x".format(it.toInt() and 255) }

    private suspend fun readText(url: String, limit: Int): String {
        val connection = open(url)
        try {
            connection.inputStream.use { input ->
                val result = java.io.ByteArrayOutputStream()
                val buffer = ByteArray(8192)
                while (true) {
                    currentCoroutineContext().ensureActive()
                    val count = input.read(buffer)
                    if (count < 0) break
                    check(result.size() + count <= limit) { "Update response is too large" }
                    result.write(buffer, 0, count)
                }
                return result.toString("UTF-8")
            }
        } finally { connection.disconnect() }
    }

    /** Follow only GitHub's HTTPS release storage redirects, with bounded connect/read times. */
    private fun open(address: String): HttpURLConnection {
        var url = URL(address)
        repeat(6) {
            check(url.protocol == "https" && url.host in setOf("api.github.com", "github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com", "github-releases.githubusercontent.com")) { "Untrusted update URL" }
            val connection = url.openConnection() as HttpURLConnection
            connection.instanceFollowRedirects = false
            connection.connectTimeout = 15_000
            connection.readTimeout = 30_000
            connection.setRequestProperty("User-Agent", "Felzy-Android-Updater")
            val code = try { connection.responseCode } catch (e: Exception) { connection.disconnect(); throw e }
            if (code == 200) return connection
            val location = connection.getHeaderField("Location")
            connection.disconnect()
            check(code in setOf(301, 302, 303, 307, 308) && location != null) { "Update request failed: HTTP $code" }
            url = URL(url, location)
        }
        error("Too many update redirects")
    }
}
