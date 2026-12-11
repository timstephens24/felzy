package com.edde746.plezy.ui.navigation

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.edde746.plezy.presentation.home.LibraryShortcutUi
import com.edde746.plezy.presentation.probeName
import com.edde746.plezy.presentation.navigation.TopLevelDestination
import com.edde746.plezy.strings.T
import com.edde746.plezy.ui.components.PlezyDropdownMenu
import com.edde746.plezy.ui.components.PlezyMenuItem
import com.edde746.plezy.ui.components.PlezySurface
import com.edde746.plezy.ui.theme.AndroidChrome
import com.edde746.plezy.ui.theme.chromeSurface
import com.edde746.plezy.ui.icons.PlezyIcons
import com.edde746.plezy.ui.libraries.libraryIcon
import com.edde746.plezy.ui.probe.layoutProbe

@Composable
internal fun HandheldNavigation(
    destinations: List<TopLevelDestination>,
    selected: TopLevelDestination?,
    offline: Boolean,
    libraries: List<LibraryShortcutUi>,
    canManage: Boolean,
    liveTvSelected: Boolean,
    onSelect: (TopLevelDestination) -> Unit,
    onLibrary: (String) -> Unit,
    onLiveTv: (() -> Unit)?,
    onManage: () -> Unit,
) {
    var librariesOpen by remember { mutableStateOf(false) }
    val onlineTabs = if (offline) emptyList() else destinations
    val search = TopLevelDestination.SEARCH in onlineTabs
    val home = TopLevelDestination.HOME in onlineTabs
    val explore = TopLevelDestination.EXPLORE in onlineTabs
    val hasLibraries = TopLevelDestination.LIBRARIES in onlineTabs
    val openLiveTv = onLiveTv.takeUnless { offline }
    val offlineTabs = if (offline) destinations.filter {
        it == TopLevelDestination.DOWNLOADS || it == TopLevelDestination.SETTINGS
    } else emptyList()
    val count = offlineTabs.size + listOf(home, hasLibraries, openLiveTv != null, explore).count { it }
    val foreground = AndroidChrome.primary
    BoxWithConstraints(Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, bottom = 12.dp)) {
        val available = (maxWidth - if (search) 62.dp else 0.dp).coerceAtLeast(0.dp)
        if (count > 0) {
            Surface(
                Modifier.align(if (maxWidth < 600.dp && search) Alignment.CenterStart else Alignment.Center)
                    .width(minOf(available, 112.dp * count)).chromeSurface(AndroidChrome.capsule),
                shape = AndroidChrome.capsule, color = Color.Transparent, contentColor = foreground,
            ) {
                Row(Modifier.padding(5.dp), horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                    for (destination in offlineTabs) {
                        HandheldNavItem(
                            destination.label, destination.icon(null), selected == destination,
                            "nav.${destination.probeName}", Modifier.weight(1f),
                        ) { onSelect(destination) }
                    }
                    if (home) HandheldNavItem(
                        TopLevelDestination.HOME.label, PlezyIcons.Home, selected == TopLevelDestination.HOME && !liveTvSelected,
                        "nav.home", Modifier.weight(1f),
                    ) { onSelect(TopLevelDestination.HOME) }
                    if (hasLibraries) Box(Modifier.weight(1f)) {
                        HandheldNavItem(
                            T.navigation.libraries, PlezyIcons.VideoLibrary, selected == TopLevelDestination.LIBRARIES && !liveTvSelected,
                            "nav.libraries", Modifier.fillMaxWidth(),
                        ) { librariesOpen = true }
                        PlezyDropdownMenu(librariesOpen, { librariesOpen = false }, translucent = true) {
                            for (library in libraries) {
                                PlezyMenuItem(
                                    library.title,
                                    { librariesOpen = false; onLibrary(library.globalKey) },
                                    Modifier.layoutProbe("nav.library.${library.globalKey}"),
                                    detail = library.serverName, icon = libraryIcon(library.kind), contentLabel = true,
                                )
                            }
                            if (canManage) PlezyMenuItem(
                                T.libraries.manageLibraries, { librariesOpen = false; onManage() },
                                Modifier.layoutProbe("nav.manageLibraries"), icon = PlezyIcons.Edit,
                            )
                        }
                    }
                    if (openLiveTv != null) HandheldNavItem(
                        T.navigation.liveTv, PlezyIcons.Tv, liveTvSelected, "nav.liveTv", Modifier.weight(1f), openLiveTv,
                    )
                    if (explore) HandheldNavItem(
                        TopLevelDestination.EXPLORE.label, PlezyIcons.Explore, selected == TopLevelDestination.EXPLORE,
                        "nav.explore", Modifier.weight(1f),
                    ) { onSelect(TopLevelDestination.EXPLORE) }
                }
            }
        }
        if (search) {
            val label = TopLevelDestination.SEARCH.label
            PlezySurface(
                onClick = { onSelect(TopLevelDestination.SEARCH) },
                modifier = Modifier.align(Alignment.CenterEnd).size(52.dp).chromeSurface(AndroidChrome.capsule).layoutProbe("nav.search")
                    .semantics { contentDescription = label },
                shape = AndroidChrome.capsule, color = Color.Transparent, contentColor = foreground,
                role = Role.Tab, selected = selected == TopLevelDestination.SEARCH,
                contentAlignment = Alignment.Center, grows = false,
            ) {
                Icon(PlezyIcons.Search, null, Modifier.size(26.dp))
            }
        }
    }
}

@Composable
private fun HandheldNavItem(
    label: String,
    icon: ImageVector,
    selected: Boolean,
    probe: String,
    modifier: Modifier,
    onClick: () -> Unit,
) {
    PlezySurface(
        onClick = onClick, modifier = modifier.height(52.dp).layoutProbe(probe),
        shape = AndroidChrome.capsule, color = if (selected) AndroidChrome.selection else Color.Transparent,
        contentColor = AndroidChrome.primary, role = Role.Tab, selected = selected,
        contentAlignment = Alignment.Center, grows = false,
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Icon(icon, null, Modifier.size(22.dp))
            Text(label, style = MaterialTheme.typography.labelMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}
