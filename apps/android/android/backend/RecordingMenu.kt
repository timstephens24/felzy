package com.timstephens24.felzy.lab

import com.timstephens24.felzy.livetv.LiveTvDvrSupport
import java.util.UUID
import kotlinx.serialization.json.*

/** Scoped to the connected feed. The renderer only receives single-use confirmation tickets. */
internal class RecordingMenu {
    private data class Item(val id:String,val type:String,val name:String,val status:String="",val start:Long=0)
    private var tickets=emptyMap<String,Item>()
    private var busy=false

    suspend fun run(dvr:LiveTvDvrSupport,plex:Boolean,ticket:String?,current:()->Boolean):List<String> {
        check(!busy && current())
        busy=true
        val previous=tickets
        tickets=emptyMap()
        try {
            suspend fun read():List<Item> {
                if(!dvr.canManageRecordings())throw SecurityException()
                val rules=dvr.fetchRecordingRules(includeGrabs=false,includeStorage=false).mapNotNull {
                    if(!it.key.matches(if(plex)Regex("[0-9]+") else Regex("series:[a-zA-Z0-9_-]+")))return@mapNotNull null
                    val media=it.video ?: it.directory ?: it.playlist
                    Item(it.key,if(plex)"rule" else "series",it.title ?: media?.get("title")?.jsonPrimitive?.content ?: "Recording")
                }
                val airings=dvr.fetchScheduledRecordings().mapNotNull {
                    val id=it.operationKey
                    val valid=if(plex)Regex("(/?media/grabbers/operations/)?[a-zA-Z0-9_-]+") else Regex("timer:[a-zA-Z0-9_-]+")
                    if(!id.matches(valid)||it.status in listOf("complete","completed","cancelled","canceled"))return@mapNotNull null
                    val program=it.program
                    val media=it.metadata?.get("Media") as? JsonArray
                    val airing=media?.getOrNull(it.mediaIndex ?: 0) as? JsonObject
                    Item(id,"air",program?.title ?: "Recording",it.status ?: "Scheduled",
                        program?.beginsAt ?: airing?.get("beginsAt")?.jsonPrimitive?.longOrNull ?: 0)
                }
                return airings+rules
            }
            val rows=read()
            check(current())
            if(ticket!=null) {
                val item=previous.getValue(ticket)
                fun same(other:Item)=item.id==other.id && item.type==other.type
                check(rows.single(::same)==item)
                if(item.type=="air")dvr.cancelGrab(item.id) else dvr.deleteRecordingRule(item.id)
                check(read().none(::same))
                return listOf("removed")
            }
            tickets=rows.associateBy { UUID.randomUUID().toString() }
            return listOf("rules")+tickets.map { (key,item)-> buildJsonObject {
                put("ticket",key); put("type",item.type); put("name",item.name)
                put("status",item.status); put("start",item.start)
            }.toString() }
        } catch(_:SecurityException) { return listOf("denied") }
        finally { busy=false }
    }
}
