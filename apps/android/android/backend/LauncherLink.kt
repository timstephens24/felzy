package com.timstephens24.felzy.lab

import com.timstephens24.felzy.links.DeepLink
import com.timstephens24.felzy.links.PlayTarget

/** Android routes details through the same identity grammar as play, without starting a player. */
data class LauncherLink(val request: DeepLink, val details: Boolean = false) {
    val server get() = when (request) {
        is DeepLink.Live -> request.serverId?.value
        is DeepLink.Play -> (request.target as? PlayTarget.Item)?.serverId?.value
        else -> null
    }

    companion object {
        private val identity = Regex("[a-zA-Z0-9_-]+")
        private val callback = Regex("felzy://external-player/(success|cancel|error)/[a-zA-Z0-9_-]+")
        fun parse(url: String): LauncherLink? {
            if (url.length > 8192 || '#' in url) return null
            val route = url.substringBefore('?').removeSuffix("/")
            if (callback.matches(route))
                return DeepLink.parse(url)?.let { LauncherLink(it) }
            val query = url.substringAfter('?', "")
            val keys = if (query.isEmpty()) emptyList() else query.split('&').map { it.substringBefore('=') }
            val allowed = when (route) {
                "felzy://open" -> setOf("profile")
                "felzy://live" -> setOf("channel", "server", "start", "profile")
                "felzy://play", "felzy://details" -> setOf("profile", "server", "id", "content_id", "mode",
                    "type", "tmdb", "tvdb", "imdb", "plex")
                else -> return null
            }
            if (keys.distinct().size != keys.size || keys.any { it !in allowed }) return null
            if (keys.any { it == "server" || it == "id" || it == "content_id" } && route != "felzy://live") {
                if (keys.any { it in setOf("type", "tmdb", "tvdb", "imdb", "plex") }) return null
                if ("content_id" in keys && ("id" in keys || "server" in keys)) return null
            }
            val details = route == "felzy://details"
            val parsed = DeepLink.parse(if (details) "felzy://play?$query" else url) ?: return null
            if ("profile" in keys && parsed.profile.isNullOrBlank()) return null
            val item = (parsed as? DeepLink.Play)?.target as? PlayTarget.Item
            if (item != null && !identity.matches(item.itemId)) return null
            return LauncherLink(parsed, details)
        }
    }
}
