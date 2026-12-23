package com.timstephens24.felzy.lab

import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.*

/** Owned by one connected feed. Renderer tickets are single-use and never contain server paths. */
internal class ServerAdmin {
    private data class Entry(val id:String,val name:String,val state:String,val progress:Int?=null)
    private val safe=Regex("[a-zA-Z0-9_-]+")
    private var tickets=emptyMap<String,Entry>()
    private var busy=false

    suspend fun run(key:String,server:String,label:String,user:String?,current:()->Boolean,
                    call:suspend (String,String?)->JsonElement):JsonObject {
        check(!busy)
        busy=true
        val previous=tickets
        tickets=emptyMap()
        var submitted=false
        try {
            val parts=key.split(':')
            val plex=server.startsWith("Plex-")
            val butler=plex && parts.getOrNull(1)=="Butler-"+server.removePrefix("Plex-")
            require(parts.size in listOf(2,4) && parts[0]=="tasks" && (parts[1]==server || butler) && current())
            val verb=parts.getOrNull(2)
            val selected=verb?.let { previous.getValue(parts[3]) }
            val denied=buildJsonObject { put("denied",true) }
            fun JsonObject.text(key:String)=(get(key) as? JsonPrimitive)?.takeIf { it.isString }?.content
            suspend fun container(path:String)=call(path,null).jsonObject.getValue("MediaContainer").jsonObject
            if(plex) {
                if(container("/library")["Directory"] !is JsonArray)return denied
            } else {
                require(server in setOf("Jellyfin","Emby") && user!=null && user.matches(safe))
                val account=call("/Users/$user",null).jsonObject
                val policy=account["Policy"] as? JsonObject
                if(account.text("Id")!=user || policy?.get("IsAdministrator")!=JsonPrimitive(true) ||
                    policy?.get("IsDisabled")==JsonPrimitive(true))return denied
            }
            suspend fun list():List<Entry> {
                if(butler) {
                    val allowed=setOf("BackupDatabase","OptimizeDatabase","RefreshLibraries","RefreshEpgGuides","GenerateChapterThumbs","DeepMediaAnalysis")
                    val response=call("/butler",null).jsonObject
                    val tasks=(response["ButlerTasks"] ?: response.getValue("MediaContainer")).jsonObject
                    return tasks.getValue("ButlerTask").jsonArray.mapNotNull {
                        val row=it.jsonObject
                        val name=row.text("name") ?: return@mapNotNull null
                        if(name in allowed)Entry(name,row.text("title") ?: name,"Butler") else null
                    }
                }
                val rows=if(plex)container("/library/sections")["Directory"]?.jsonArray ?: JsonArray(emptyList())
                    else call("/ScheduledTasks",null).jsonArray
                return rows.mapNotNull {
                    val row=it.jsonObject
                    if(plex) {
                        val id=row["key"]?.jsonPrimitive?.content ?: return@mapNotNull null
                        val name=row.text("title") ?: return@mapNotNull null
                        if(id.matches(Regex("[0-9]+")) && name.isNotBlank())Entry(id,name,"") else null
                    } else {
                        val id=row.text("Id") ?: return@mapNotNull null
                        val name=row.text("Name") ?: return@mapNotNull null
                        if(!id.matches(safe)||name.isBlank()||row["IsHidden"]==JsonPrimitive(true)||
                            row["IsEnabled"]==JsonPrimitive(false))return@mapNotNull null
                        Entry(id,name,row.text("State").orEmpty(),row["CurrentProgressPercentage"]?.jsonPrimitive?.doubleOrNull?.toInt())
                    }
                }
            }
            var rows=list()
            if(selected!=null) {
                val entry=rows.single { it.id==selected.id }
                check(current() && entry.name==selected.name && entry.state==selected.state)
                if(butler) {
                    val method=mapOf("start" to "POST","stop" to "DELETE").getValue(requireNotNull(verb))
                    call("/butler/"+entry.id,method)
                } else if(plex) {
                    val suffix=mapOf("scan" to "refresh","metadata" to "refresh?force=1","analyze" to "analyze").getValue(requireNotNull(verb))
                    call("/library/sections/${entry.id}/$suffix","GET")
                } else {
                    val method=when {
                        verb=="start" && entry.state=="Idle" -> "POST"
                        verb=="stop" && entry.state=="Running" -> "DELETE"
                        else -> error("Task changed")
                    }
                    call("/ScheduledTasks/Running/${entry.id}",method)
                }
                submitted=true
                if(!plex)rows=list()
            }
            check(current())
            tickets=rows.associateBy { UUID.randomUUID().toString() }
            return buildJsonObject {
                put("server",label)
                put("submitted",submitted)
                putJsonArray("tasks") {
                    tickets.forEach { (ticket,row)-> addJsonObject {
                        put("ticket",ticket); put("name",row.name); put("state",row.state)
                        row.progress?.let { put("progress",it) }
                    } }
                }
            }
        } catch(e:CancellationException) { throw e }
        catch(e:Exception) {
            return buildJsonObject { put(if(submitted)"refreshFailed" else if(e is SecurityException)"denied" else "failed",true) }
        } finally { busy=false }
    }
}
