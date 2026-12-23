package com.timstephens24.felzy.lab

import com.timstephens24.felzy.links.DeepLink
import com.timstephens24.felzy.links.PlayMode
import com.timstephens24.felzy.links.PlayTarget

// Only library identities are accepted. Never select a profile or connection from a URL.
data class LauncherLink(val server: String, val id: String, val details: Boolean) {
    companion object {
        fun parse(url: String): LauncherLink? {
            if (url.length > 2048 || '#' in url) return null
            val route = url.substringBefore('?').removeSuffix("/")
            if (route != "felzy://play" && route != "felzy://details") return null
            val query = url.substringAfter('?', "")
            val keys = query.split('&').map { it.substringBefore('=') }
            if (keys.size != keys.distinct().size || keys.any { it !in setOf("server", "id", "content_id", "mode") }) return null
            if ("content_id" in keys && ("id" in keys || "server" in keys)) return null
            val link = DeepLink.parse("felzy://play?$query") as? DeepLink.Play ?: return null
            val item = link.target as? PlayTarget.Item ?: return null
            if (link.mode != PlayMode.NEXT || !item.itemId.matches(Regex("[a-zA-Z0-9_-]+"))) return null
            return LauncherLink(item.serverId.value, item.itemId, route == "felzy://details")
        }
    }
}
