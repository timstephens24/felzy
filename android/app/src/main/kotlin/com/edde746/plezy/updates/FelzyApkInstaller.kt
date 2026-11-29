package com.edde746.plezy.updates

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import io.flutter.plugin.common.MethodChannel
import java.io.File

/** Uses Android's confirmation UI; never requests root or installs modules. */
internal object FelzyApkInstaller {
  @Suppress("DEPRECATION")
  fun install(activity: Activity, path: String?, version: String?, result: MethodChannel.Result) {
    Thread({
      try {
        require(!path.isNullOrBlank() && !version.isNullOrBlank()) { "Missing update information" }
        val apk = File(path).canonicalFile
        val expected = File(activity.cacheDir, "updates/felzy-update.apk").canonicalFile
        require(apk == expected && apk.isFile) { "Update file is unavailable" }
        val pm = activity.packageManager
        val archive = pm.getPackageArchiveInfo(apk.path, PackageManager.GET_SIGNATURES)
          ?: error("Invalid APK")
        val installed = pm.getPackageInfo(activity.packageName, PackageManager.GET_SIGNATURES)
        require(archive.packageName == activity.packageName && archive.versionName == version) {
          "Update package or version does not match"
        }
        val expectedSigners = installed.signatures?.map { it.toCharsString() }?.toSet()
        val actualSigners = archive.signatures?.map { it.toCharsString() }?.toSet()
        require(!expectedSigners.isNullOrEmpty() && actualSigners == expectedSigners) {
          "Update signing certificate does not match Felzy"
        }
        activity.runOnUiThread {
          try {
            check(!activity.isFinishing && !activity.isDestroyed) { "Please reopen Settings" }
            if (Build.VERSION.SDK_INT >= 26 && !pm.canRequestPackageInstalls()) {
              activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:${activity.packageName}")))
              result.success(false)
            } else {
              val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", apk)
              activity.startActivity(Intent(Intent.ACTION_INSTALL_PACKAGE).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
              })
              result.success(true)
            }
          } catch (error: Exception) {
            result.error("install_failed", error.message, null)
          }
        }
      } catch (error: Exception) {
        activity.runOnUiThread { result.error("invalid_update", error.message, null) }
      }
    }, "felzy-update-verification").start()
  }
}
