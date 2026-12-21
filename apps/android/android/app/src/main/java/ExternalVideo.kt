package com.timstephens24.felzy.lab

import android.content.ContentProvider
import android.content.ContentValues
import android.content.Intent
import android.database.MatrixCursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import android.provider.OpenableColumns
import java.net.HttpURLConnection
import java.net.URL

/** A single, read-only grant. The media server URL never leaves this process. */
class ExternalVideo : ContentProvider() {
    private class Grant(val uri:Uri,val source:URL,val expires:Long)
    companion object {
        @Volatile private var current:Grant?=null
        fun clear(){ current=null }
        fun open(host:android.app.Activity,source:String,choice:String){
            val url=URL(source)
            require(url.protocol=="https" || url.protocol=="http")
            val uri=Uri.Builder().scheme("content").authority(host.packageName+".external")
                .appendPath(java.util.UUID.randomUUID().toString()).build()
            current=Grant(uri,url,SystemClock.elapsedRealtime()+6*3600000L)
            val intent=Intent(Intent.ACTION_VIEW).setDataAndType(uri,"video/*")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            when(choice){
                "VLC" -> intent.setPackage("org.videolan.vlc")
                "mpv" -> intent.setPackage("is.xyz.mpv")
                "System chooser" -> Unit
                else -> error("Unknown player")
            }
            host.startActivity(if(choice=="System chooser") Intent.createChooser(intent,"Choose video player") else intent)
        }
    }
    override fun onCreate()=true
    override fun getType(uri:Uri)="video/*"
    override fun insert(uri:Uri,values:ContentValues?):Uri?=null
    override fun update(uri:Uri,values:ContentValues?,selection:String?,selectionArgs:Array<out String>?)=0
    override fun delete(uri:Uri,selection:String?,selectionArgs:Array<out String>?)=0
    private fun grant(uri:Uri)=current?.takeIf { it.uri==uri && it.expires>SystemClock.elapsedRealtime() }
        ?: throw java.io.FileNotFoundException()
    override fun query(uri:Uri,projection:Array<out String>?,selection:String?,selectionArgs:Array<out String>?,sortOrder:String?):MatrixCursor {
        grant(uri)
        val columns=projection?.toList() ?: listOf(OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE)
        return MatrixCursor(columns.toTypedArray()).apply {
            addRow(columns.map { if(it==OpenableColumns.DISPLAY_NAME)"Felzy Video" else null })
        }
    }
    override fun openFile(uri:Uri,mode:String):ParcelFileDescriptor {
        if(mode!="r")throw java.io.FileNotFoundException()
        val session=grant(uri)
        return openPipeHelper(uri,"video/*",null,session) { fd,_,_,_,_ ->
            ParcelFileDescriptor.AutoCloseOutputStream(fd).use { output ->
                try {
                    val request=session.source.openConnection() as HttpURLConnection
                    try {
                        request.instanceFollowRedirects=false
                        request.connectTimeout=15000
                        request.readTimeout=30000
                        if(request.responseCode!=200)return@use
                        request.inputStream.use { input ->
                            val buffer=ByteArray(131072)
                            while(current===session && session.expires>SystemClock.elapsedRealtime()){
                                val n=input.read(buffer)
                                if(n<0)break
                                output.write(buffer,0,n)
                            }
                        }
                    } finally { request.disconnect() }
                }catch(_:java.io.IOException){ /* Reader closed or network unavailable. */ }
            }
        }
    }
}
