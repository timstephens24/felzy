package com.timstephens24.felzy.presentation.browse

data class BrowseTitle(val title: String, val genre: String, val year: Int, val story: String)

/** Offline browse state shared by directional and touch renderers. */
class BrowseSession(val catalog: List<BrowseTitle>) {
    init { require(catalog.isNotEmpty()) }
    val tabs = listOf("Home", "Library", "Search", "Settings")
    val settings = listOf("Sort library A-Z", "Show progress", "High contrast")
    val keys = "ABCDEFGHIJKLMNOPQRSTUVWXYZ<-"
    var tab = 0
        private set
    var zone = "grid"
        private set
    var layer = 0
        private set
    var query = ""
        private set
    var options = 2
        private set
    private val positions = IntArray(4)
    val index get() = positions[tab]
    var letter = 0
        private set
    val items get() = when (tab) {
        0 -> catalog.indices.take(4)
        1 -> if (options and 1 != 0) catalog.indices.sortedBy { catalog[it].title } else catalog.indices.toList()
        2 -> catalog.indices.filter { catalog[it].title.contains(query, ignoreCase = true) }
        else -> emptyList()
    }
    val marker get() = when {
        layer > 0 -> listOf("", "details", "playing", "paused")[layer] + "-" + items[index]
        zone == "tabs" -> "tab-$tab"
        zone == "keys" -> "keys-$letter-$query"
        zone == "settings" -> "setting-$index-$options"
        else -> tabs[tab].lowercase() + "-" + items[index]
    }

    private fun enter() {
        zone = listOf("grid", "grid", "keys", "settings")[tab]
    }

    fun act(action: String, columns: Int = 4) {
        val value = action.substringAfter(':').toIntOrNull()
        if (layer > 0) {
            if (action == "back") layer = if (layer == 1) 0 else 1
            if (action == "select") layer = if (layer == 3) 2 else layer + 1
            return
        }
        if (value != null) {
            when (action.substringBefore(':')) {
                "tab" -> { tab = value; enter(); return }
                "page" -> {
                    positions[tab] = value.coerceIn(0, items.lastIndex)
                    zone = if (tab == 2) "results" else "grid"
                    return
                }
                "letter" -> { zone = "keys"; letter = value }
                "option" -> { zone = "settings"; positions[tab] = value }
                "item" -> {
                    zone = if (tab == 2) "results" else "grid"
                    positions[tab] = value
                }
                else -> return
            }
            return act("select", columns)
        }
        if (action == "back") {
            zone = when (zone) {
                "results" -> "keys"
                "tabs" -> { tab = 0; "grid" }
                else -> "tabs"
            }
            return
        }
        val dx = when (action) { "left" -> -1; "right" -> 1; else -> 0 }
        val dy = when (action) { "up" -> -1; "down" -> 1; else -> 0 }
        val select = action == "select"
        when (zone) {
            "tabs" -> if (select || dy > 0) enter() else tab = (tab + dx).coerceIn(tabs.indices)
            "settings" -> when {
                select -> options = options xor (1 shl index)
                dy < 0 && index == 0 -> zone = "tabs"
                else -> positions[tab] = (index + dy).coerceIn(settings.indices)
            }
            "keys" -> when {
                select -> {
                    query = when (val key = keys[letter]) {
                        '<' -> query.dropLast(1)
                        '-' -> ""
                        else -> (query + key).take(12)
                    }
                    positions[tab] = 0
                }
                dy < 0 && letter < 7 -> zone = "tabs"
                dx > 0 && letter % 7 == 6 -> if (items.isNotEmpty()) zone = "results"
                dx < 0 && letter % 7 == 0 -> Unit
                else -> (letter + dx + dy * 7).takeIf { it in keys.indices }?.let { letter = it }
            }
            else -> {
                val next = index + dx + dy * columns
                when {
                    select && index in items.indices -> layer = 1
                    zone == "results" -> if (dx < 0) zone = "keys"
                        else positions[tab] = (index + dy).coerceIn(0, items.lastIndex)
                    dy < 0 && index < columns -> zone = "tabs"
                    next in items.indices -> positions[tab] = next
                }
            }
        }
    }
}
