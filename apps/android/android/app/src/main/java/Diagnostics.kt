package com.timstephens24.felzy.lab

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.widget.Toast
import java.io.File

object Diagnostics {
    @JvmField val frames = FrameReport()
    fun show(host: Activity) = host.runOnUiThread {
        if (host.isFinishing || host.isDestroyed) return@runOnUiThread
        val version = host.packageManager.getPackageInfo(host.packageName,0).versionName
        val text = "Felzy $version | Android API ${android.os.Build.VERSION.SDK_INT}\n" + frames.report()
        AlertDialog.Builder(host).setTitle("Playback diagnostics").setMessage(text)
            .setNegativeButton("Close",null)
            .setNeutralButton("Save") { _,_ ->
                val result = runCatching {
                    val dir = requireNotNull(host.getExternalFilesDir(android.os.Environment.DIRECTORY_DOCUMENTS))
                    val file = File(dir,"felzy-frames.txt")
                    file.writeText(text)
                    "Saved to $file"
                }.getOrElse { "Could not save diagnostics" }
                Toast.makeText(host,result,Toast.LENGTH_LONG).show()
            }
            .setPositiveButton("Share") { _,_ ->
                val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT,text)
                if (send.resolveActivity(host.packageManager)!=null)
                    runCatching { host.startActivity(Intent.createChooser(send,"Share diagnostics")) }
                        .onFailure { Toast.makeText(host,"Sharing unavailable",Toast.LENGTH_LONG).show() }
                else Toast.makeText(host,"No sharing app available",Toast.LENGTH_LONG).show()
            }.show()
    }
}
