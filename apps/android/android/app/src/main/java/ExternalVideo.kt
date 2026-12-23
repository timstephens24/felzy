package com.timstephens24.felzy.lab

import com.timstephens24.felzy.playback.players.*
import com.timstephens24.felzy.settings.ExternalPlayerChoice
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
    private class Grant(val sources:Map<Uri,URL>, val expires:Long, val session:String, val code:Int,
        val duration:Long?, val finished:Boolean, val returned:(ExternalPlaybackResult)->Unit)
    companion object {
        @Volatile private var current:Grant?=null
        private var nextCode = 20000
        fun clear(){ current=null }
        fun consume(url:String) {
            val grant = current ?: return
            if (grant.expires <= SystemClock.elapsedRealtime()) return clear()
            val result = ExternalPlayerService.pendingResult(url, grant.session, grant.duration, grant.finished) ?: return
            current = null
            grant.returned(result)
        }

        @Suppress("DEPRECATION")
        fun activityResult(code:Int, resultCode:Int, data:Intent?):Boolean {
            val grant = current?.takeIf { it.code == code } ?: return false
            current = null
            if (grant.expires > SystemClock.elapsedRealtime()) {
                val extras = runCatching { data?.extras?.let { b -> b.keySet().associateWith { b.get(it) } } }.getOrNull()
                grant.returned(AndroidPlayers.result(data?.action, resultCode, extras.orEmpty()))
            }
            return true
        }

        fun open(host:android.app.Activity,source:PlaySource,choice:String,duration:Long?,returned:(ExternalPlaybackResult)->Unit){
            val sources = mutableMapOf<Uri, URL>()
            fun share(path:String):Uri {
                val url=URL(path)
                require(url.protocol=="https" || url.protocol=="http")
                val uri=Uri.Builder().scheme("content").authority(host.packageName+".external")
                    .appendPath(java.util.UUID.randomUUID().toString()).build()
                sources[uri]=url
                return uri
            }
            val uri=share(requireNotNull(source.url))
            val subtitles=source.subtitles.mapNotNull { sub ->
                val shared=runCatching { share(sub.url) }.getOrNull() ?: return@mapNotNull null
                AndroidSubtitle(AndroidSource(shared.toString(),null), sub.title ?: sub.language,sub.isDefault)
            }
            val session = java.util.UUID.randomUUID().toString()
            val links = ExternalPlayerService.returnLinks(session)
            val intent=Intent(Intent.ACTION_VIEW).setDataAndType(uri,"video/*")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                .putExtra("x-success",links.success).putExtra("x-cancel",links.cancel).putExtra("x-error",links.error)
            intent.clipData = android.content.ClipData.newRawUri(null,uri).apply {
                sources.keys.drop(1).forEach { addItem(android.content.ClipData.Item(it)) }
            }
            for (extra in AndroidPlayers.extras(AndroidSource(uri.toString(),null), source.resumeMs, source.title, subtitles)) {
                when(extra) {
                    is AndroidExtra.Text -> intent.putExtra(extra.key,extra.value)
                    is AndroidExtra.Texts -> intent.putExtra(extra.key,extra.values.toTypedArray())
                    is AndroidExtra.IntValue -> intent.putExtra(extra.key,extra.value)
                    is AndroidExtra.Flag -> intent.putExtra(extra.key,extra.value)
                    is AndroidExtra.Uris -> intent.putExtra(extra.key, Array<android.os.Parcelable>(extra.uris.size){ Uri.parse(extra.uris[it]) })
                }
            }
            val packages = when(choice) {
                "System chooser" -> listOf(null)
                "mpvrx" -> listOf("app.gyrolet.mpvrx")
                else -> KnownPlayers.androidPackageCandidates(ExternalPlayerChoice(choice.lowercase().replace(' ','_'),choice))
            }
            val code = nextCode++
            if (nextCode > 29999) nextCode = 20000
            current=Grant(sources,SystemClock.elapsedRealtime()+6*3600000L,session,code,duration,choice!="VLC",returned)
            for (name in packages) {
                val target = if(name==null) Intent.createChooser(intent,"Choose video player") else Intent(intent).setPackage(name)
                // mpvRx also advertises a metadata inspector for video/*.
                if (name == "app.gyrolet.mpvrx")
                    target.setClassName(name, "$name.ui.player.PlayerActivity")
                try {
                    host.startActivityForResult(target,code)
                    return
                } catch (_:android.content.ActivityNotFoundException) { /* Try the next package. */ }
            }
            clear()
            throw android.content.ActivityNotFoundException()
        }
    }
    override fun onCreate()=true
    override fun getType(uri:Uri)="video/*"
    override fun insert(uri:Uri,values:ContentValues?):Uri?=null
    override fun update(uri:Uri,values:ContentValues?,selection:String?,selectionArgs:Array<out String>?)=0
    override fun delete(uri:Uri,selection:String?,selectionArgs:Array<out String>?)=0
    private fun grant(uri:Uri)=current?.takeIf { uri in it.sources && it.expires>SystemClock.elapsedRealtime() }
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
        val url = session.sources.getValue(uri)
        // A pipe alone cannot resume a remote file. Keep credentials in this provider
        // and expose a seekable descriptor when the server supports byte ranges.
        if (android.os.Build.VERSION.SDK_INT >= 26 && uri == session.sources.keys.first()) {
            val length = runCatching {
                val request = rangeRequest(url, 0)
                try {
                    if (request.responseCode == 206)
                        request.getHeaderField("Content-Range")?.substringAfterLast('/')?.toLongOrNull()
                    else null
                } finally { request.disconnect() }
            }.getOrNull()
            if (length != null && length > 0) return seekable(session, url, length)
        }
        return openPipeHelper(uri,"video/*",null,session) { fd,_,_,_,_ ->
            ParcelFileDescriptor.AutoCloseOutputStream(fd).use { output ->
                try {
                    val request=session.sources.getValue(uri).openConnection() as HttpURLConnection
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

    private fun rangeRequest(url: URL, start: Long) = (url.openConnection() as HttpURLConnection).apply {
        instanceFollowRedirects = false
        connectTimeout = 15000
        readTimeout = 30000
        setRequestProperty("Accept-Encoding", "identity")
        setRequestProperty("Range", "bytes=$start-")
    }

    @android.annotation.TargetApi(26)
    private fun seekable(session: Grant, url: URL, length: Long): ParcelFileDescriptor {
        val manager = requireNotNull(context).getSystemService(android.os.storage.StorageManager::class.java)
        val worker = android.os.HandlerThread("Felzy external read").apply { start() }
        val reader = object : android.os.ProxyFileDescriptorCallback() {
            private var position = -1L
            private var request: HttpURLConnection? = null
            private var input: java.io.InputStream? = null

            override fun onGetSize() = length
            override fun onRead(offset: Long, size: Int, data: ByteArray): Int {
                if (current !== session || SystemClock.elapsedRealtime() >= session.expires)
                    throw android.system.ErrnoException("read", android.system.OsConstants.EBADF)
                if (offset >= length) return 0
                try {
                    if (offset != position || input == null) {
                        closeStream()
                        val next = rangeRequest(url, offset)
                        request = next
                        if (next.responseCode != 206 || next.getHeaderField("Content-Range")?.startsWith("bytes $offset-") != true)
                            throw java.io.IOException()
                        input = next.inputStream
                        position = offset
                    }
                    val count = minOf(size.toLong(), length - offset).toInt()
                    var read = 0
                    while (read < count) {
                        val n = requireNotNull(input).read(data, read, count - read)
                        if (n <= 0) throw java.io.IOException()
                        read += n
                    }
                    position += read
                    return read
                } catch (_: java.io.IOException) {
                    closeStream()
                    throw android.system.ErrnoException("read", android.system.OsConstants.EIO)
                }
            }
            private fun closeStream() {
                request?.disconnect()
                request = null
                runCatching { input?.close() }
                input = null
            }
            override fun onRelease() {
                closeStream()
                worker.quitSafely()
            }
        }
        try {
            return manager.openProxyFileDescriptor(ParcelFileDescriptor.MODE_READ_ONLY, reader, android.os.Handler(worker.looper))
        } catch (e: Exception) {
            reader.onRelease()
            throw e
        }
    }
}
