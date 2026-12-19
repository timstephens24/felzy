package com.timstephens24.felzy.presentation.home

import com.timstephens24.felzy.presentation.browse.HubUi
import kotlinx.serialization.Serializable

@Serializable
data class HomeSections(
    val order: List<String> = emptyList(),
    val hidden: Set<String> = emptySet(),
) {
    fun ordered(rows: List<HubUi>): List<HubUi> {
        val byId = rows.associateBy { it.id }
        return order.distinct().mapNotNull(byId::get) + rows.filterNot { it.id in order }
    }

    fun toggle(id: String): HomeSections =
        copy(hidden = if (id in hidden) hidden - id else hidden + id)

    fun move(rows: List<HubUi>, id: String, offset: Int): HomeSections {
        val visible = ordered(rows).map { it.id }.toMutableList()
        val from = visible.indexOf(id)
        val to = from + offset
        if (from < 0 || to !in visible.indices) return this
        visible.add(to, visible.removeAt(from))
        return copy(order = visible + order.filterNot { it in visible })
    }
}
