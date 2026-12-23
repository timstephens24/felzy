package com.timstephens24.felzy.lab

import com.timstephens24.felzy.model.MediaKind
import java.util.UUID
import kotlinx.coroutines.*
import org.json.JSONArray
import org.json.JSONObject

internal fun JSONObject?.homeConfig():Set<String> {
    val data=this?.optJSONArray("homeSources") ?: return emptySet()
    return List(data.length()) { data.optString(it) }.toSet()
}

// Only the current Home snapshot can resolve a ticket. Credentials never leave the host.
internal class HomeSources(val owner:String) {
    val servers=JSONArray()
    private val shelfAliases=mutableMapOf<String,String>()
    fun resolveLayout(layout:JSONObject) {
        if(shelfAliases.isEmpty())return
        for(field in listOf("order","hidden")){
            val titles=layout.optJSONArray(field) ?: continue
            for(i in 0 until titles.length()){
                val title=titles.optString(i)
                val updated=homeShelfTitle(title,shelfAliases)
                if(updated!=title)titles.put(i,updated)
            }
        }
    }
    val art=mutableMapOf<Int,Pair<Feed,LiveCard>>()
    val feeds=mutableMapOf<String,Feed>()
    fun close(){
        feeds.values.forEach { it.close() }
        feeds.clear()
    }

    suspend fun load(active:Feed,original:List<LiveCard>,vault:AccountVault,backend:ProviderBackend,
                     config:Set<String>,global:Boolean):List<LiveCard> {
        val selected=active.account
        val enabled="all" in config
        var cards=original
        val candidates=vault.linkedAccounts(selected,backend,enabled)
        val labels=mutableSetOf<String>()
        for(account in candidates){
            val primary=account===selected
            val key=vault.homeIdentity(account)
            val serverName=account.browser?.serverName ?: account.label
            val name=(account.browser?.dialect?.productName ?: "Plex")+" · "+serverName
            val label=if(labels.add(name))name else name+" ("+(servers.length()+1)+")"
            val ticket=UUID.randomUUID().toString()
            val data=JSONObject().put("key",key).put("label",label).put("current",primary).put("ticket",ticket)
            servers.put(data)
            val include=enabled&&"include:$key" in config
            if(include)account.browser?.let {
                val old=it.dialect.productName+" · "+account.label
                if(old!=label)shelfAliases[old]=label
            }
            if(!primary&&!include)continue
            try {
                withTimeout(15000) {
                    val target=if(primary)active else backend.open(account).also { feeds[ticket]=it }
                    data.put("serverName",serverName).put("hasLiveTV",target.liveTv!=null)
                        .put("libraries",JSONArray(target.libraries.map { it.title }))
                        .put("sectionKeys",JSONArray(target.libraries.map { it.id }))
                        .put("musicSections",JSONArray(target.libraries.filter { it.kind==MediaKind.ARTIST }.map { it.id }))
                    if(!include)return@withTimeout
                    val excluded=config.filter { it.startsWith("$key:") }.map { it.substringAfter(':') }.toSet()
                    var rows=if(primary)original else target.loadHome(global,combined=true).cards
                    if(excluded.isNotEmpty()){
                        val allowed=target.libraries.map { it.id }.toSet()-excluded
                        rows=rows.chunked(5).flatMap { batch -> coroutineScope {
                            batch.map { card -> async {
                                val id=card.item.libraryId ?: try { target.stampLibrary(card.item).libraryId }
                                    catch(e:CancellationException){throw e} catch(_:Exception){null}
                                card.takeIf { id!=null&&id in allowed }
                            }}.awaitAll().filterNotNull()
                        }}
                    }
                    if(primary)cards=rows else data.put("rows",remoteRows(target,rows))
                }
            }catch(e:Exception){
                currentCoroutineContext().ensureActive()
                feeds.remove(ticket)?.close?.invoke()
                data.put("unavailable",true)
            }
        }
        return cards
    }

    private fun remoteRows(target:Feed,rows:List<LiveCard>):JSONArray {
        val groups=JSONArray()
        for((title,group) in rows.groupBy { it.section }){
            val items=JSONArray()
            for(card in group){
                val handle=1000000+art.size
                art[handle]=target to card
                val item=JSONObject().put("title",card.title).put("kind",card.kind).put("art",handle)
                    .put("homeSection",card.homeSection).put("routeId",handle).put("mediaId",card.mediaId).put("edition",card.edition)
                    .put("year",card.year).put("summary",card.summary.take(500)).put("caption",card.subtitle)
                    .put("progress",card.percent).put("runtime",card.runtime).put("watched",card.watched)
                    .put("facets",JSONObject(card.facets)).put("resumable",card.resumable)
                card.ratingIds?.let { item.put("ratingIds",JSONObject(it)) }
                items.put(item)
            }
            groups.put(JSONObject().put("title",title).put("items",items))
        }
        return groups
    }
}


// Home and launcher lookups share the exact same unlocked-vault and member boundaries.
internal suspend fun AccountVault.linkedAccounts(selected: Account, backend: ProviderBackend, enabled: Boolean): List<Account> {
    val candidates=mutableListOf(selected)
    if(this.primaryHome(selected)){
        for(name in this.stored()){
            val other=runCatching { read(name) }.getOrNull() ?: continue
            if(other.browser?.dialect!=selected.browser?.dialect&&this.primaryHome(other))candidates.add(other)
        }
    }
    val plex=candidates.firstOrNull { it.browser==null }
    if(plex!=null&&enabled){
        val available=try { withTimeoutOrNull(4500){backend.plex.fetchServers(plex.token)} }
            catch(e:CancellationException){throw e} catch(_:Exception){null}
        available.orEmpty().distinctBy { it.clientIdentifier }.filter { it.clientIdentifier!=plex.server }
            .forEach { candidates.add(Account(plex.token,it.clientIdentifier,it.name)) }
    }
    return candidates
}
