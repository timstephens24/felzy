package com.edde746.plezy.ui.home

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.unit.dp
import com.edde746.plezy.app.AppSession
import com.edde746.plezy.model.FormFactor
import com.edde746.plezy.presentation.navigation.Route
import com.edde746.plezy.strings.T
import com.edde746.plezy.ui.adaptive.LocalWindowLayout
import com.edde746.plezy.ui.components.ItemMenuEntry
import com.edde746.plezy.ui.components.IconButtonStyle
import com.edde746.plezy.ui.components.PlezyIconButton
import com.edde746.plezy.ui.components.LocalSettingsPanelBounds
import com.edde746.plezy.ui.components.OrderedRow
import com.edde746.plezy.ui.components.OrderedRowActions
import com.edde746.plezy.ui.components.PlezySheet
import com.edde746.plezy.ui.components.TvSidebarPanelInset
import com.edde746.plezy.ui.components.TvSidebarPanelStart
import com.edde746.plezy.ui.components.TvSettingsPanelWidth
import com.edde746.plezy.ui.components.groupShape
import com.edde746.plezy.ui.icons.PlezyIcons
import com.edde746.plezy.ui.probe.layoutProbe

@Composable
internal fun HomeSectionsEditor(app: AppSession, open: Boolean, onDismiss: () -> Unit, returnFocus: FocusRequester?) {
    var hasOpened by remember(app) { mutableStateOf(false) }
    if (open) hasOpened = true
    if (!hasOpened) return
    val home = remember(app) { app.home(Route.Home) } ?: return
    val state by home.state.collectAsState()
    val rows = state.editableRows
    val tv = LocalWindowLayout.current.formFactor == FormFactor.TV
    val window = LocalWindowInfo.current.containerSize
    val first = remember { FocusRequester() }
    val bounds = if (tv) with(LocalDensity.current) {
        val start = TvSidebarPanelStart.toPx()
        val inset = TvSidebarPanelInset.toPx()
        Rect(start, inset, minOf(start + TvSettingsPanelWidth.toPx(), window.width - inset), window.height - inset)
    } else null
    CompositionLocalProvider(LocalSettingsPanelBounds provides bounds) {
        PlezySheet(
            onDismiss = onDismiss, title = T.discover.editHomeSections, visible = open,
            probe = "home.editSections", initialFocus = first, dismissFocus = returnFocus,
            wrapTvPanel = tv, dismissTowardSidebar = tv,
        ) {
            Column(
                Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(if (tv) 4.dp else 0.dp),
            ) {
                rows.forEachIndexed { index, row ->
                    androidx.compose.runtime.key(row.id) {
                        val shown = row.id !in state.sections.hidden
                        val toggle = { app.editHomeSections { it.toggle(row.id) } }
                        val up = T.libraries.moveUpNamed(row.title)
                        val down = T.libraries.moveDownNamed(row.title)
                        OrderedRow(
                            actions = OrderedRowActions(
                                ItemMenuEntry(T.libraries.moveUp, icon = PlezyIcons.ArrowUpward) {
                                    app.editHomeSections { it.move(rows, row.id, -1) }
                                },
                                ItemMenuEntry(T.libraries.moveDown, icon = PlezyIcons.ArrowDownward) {
                                    app.editHomeSections { it.move(rows, row.id, 1) }
                                },
                                up, down, index > 0, index < rows.lastIndex,
                            ),
                            title = row.title, moreLabel = T.libraries.moreActionsNamed(row.title),
                            probe = "home.editSection.${row.id}", index = index,
                            shape = if (tv) CircleShape else groupShape(index, rows.size), onClick = toggle,
                            surfaceModifier = Modifier.layoutProbe("home.editSection.${row.id}")
                                .then(if (index == 0) Modifier.focusRequester(first) else Modifier),
                            trailing = {
                                PlezyIconButton(
                                    if (shown) PlezyIcons.VisibilityOutlined else PlezyIcons.VisibilityOff,
                                    if (shown) T.libraries.hideLibrary(row.title) else T.libraries.showLibrary(row.title),
                                    toggle, style = IconButtonStyle.PLAIN, size = 36.dp, iconSize = 20.dp,
                                )
                            },
                        ) { Text(row.title, Modifier.weight(1f)) }
                    }
                }
            }
        }
    }
}
