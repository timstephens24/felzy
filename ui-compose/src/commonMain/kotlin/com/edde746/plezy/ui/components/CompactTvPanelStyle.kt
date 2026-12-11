package com.edde746.plezy.ui.components

import androidx.compose.foundation.border
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.unit.IntOffset
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.edde746.plezy.ui.navigation.TvExpandedWidth
import com.edde746.plezy.ui.theme.LocalPlezyDimens
import com.edde746.plezy.ui.theme.AndroidChrome
import com.edde746.plezy.ui.theme.ColorsTheme
import com.edde746.plezy.ui.theme.LocalAndroidChrome

/** Shared typography and control sizes for TV settings and context-menu panels. */
@Composable
internal fun CompactTvPanelStyle(content: @Composable () -> Unit) {
    val typography = MaterialTheme.typography
    val compactType = typography.copy(
        headlineLarge = typography.headlineLarge.copy(fontSize = 22.sp, lineHeight = 28.sp),
        headlineMedium = typography.headlineMedium.copy(fontSize = 20.sp, lineHeight = 26.sp),
        headlineSmall = typography.headlineSmall.copy(fontSize = 18.sp, lineHeight = 24.sp),
        titleLarge = typography.titleLarge.copy(fontSize = 18.sp, lineHeight = 24.sp),
        titleMedium = typography.titleMedium.copy(fontSize = 14.sp, lineHeight = 20.sp),
        titleSmall = typography.titleSmall.copy(fontSize = 12.sp, lineHeight = 18.sp),
        bodyLarge = typography.bodyLarge.copy(fontSize = 13.sp, lineHeight = 18.sp),
        bodyMedium = typography.bodyMedium.copy(fontSize = 12.sp, lineHeight = 17.sp),
        bodySmall = typography.bodySmall.copy(fontSize = 11.sp, lineHeight = 15.sp),
    )
    val dimens = LocalPlezyDimens.current.copy(screenPadding = 16.dp, sectionSpacing = 16.dp, iconButtonSize = 32.dp, controlHeight = 36.dp)
    val panelContent: @Composable () -> Unit = {
        MaterialTheme(typography = compactType) {
            CompositionLocalProvider(LocalPlezyDimens provides dimens, LocalCompactGroupRows provides true, content = content)
        }
    }
    if (LocalAndroidChrome.current) ColorsTheme(AndroidChrome.colors, panelContent) else panelContent()
}


/** Bounds of the TV settings panel; its editors occupy the same panel instead of a second flyout. */
internal val LocalSettingsPanelBounds = compositionLocalOf<Rect?> { null }

internal const val TvOverlayOpacity = 0.93f
internal val TvSidebarPanelStart = TvExpandedWidth + 8.dp
internal val TvSidebarPanelWidth = 260.dp
internal val TvSettingsPanelWidth = 330.dp
internal const val TvPanelBorderOpacity = 0.07f
internal val TvSidebarPanelInset = 16.dp
internal val LocalTvSettingsOverlay = compositionLocalOf { false }

@Composable
internal fun Modifier.compactTvPanel(bounds: Rect? = null, wrapContent: Boolean = false): Modifier {
    val density = LocalDensity.current
    val shape = if (LocalAndroidChrome.current) AndroidChrome.panel else RoundedCornerShape(12.dp)
    val placed = if (bounds != null) {
        val height = with(density) { bounds.height.toDp() }
        offset { IntOffset(bounds.left.toInt(), bounds.top.toInt()) }
            .width(with(density) { bounds.width.toDp() })
            .then(if (wrapContent) Modifier.heightIn(max = height) else Modifier.height(height))
    } else padding(16.dp).width(400.dp).fillMaxHeight()
    return placed.clip(shape).border(1.dp, Color.White.copy(alpha = TvPanelBorderOpacity), shape)
}

/** The content-sized flyouts beside the TV navigation. */
@Composable
internal fun TvSidebarMenu(
    open: Boolean,
    onDismiss: () -> Unit,
    entries: List<ItemMenuEntry>,
    probe: String,
    title: String?,
    preview: Boolean = false,
    dismissFocus: FocusRequester? = null,
    header: (@Composable RowScope.() -> Unit)? = null,
    keepPreviewMounted: Boolean = false,
    anchor: Rect? = null,
) {
    val window = LocalWindowInfo.current.containerSize
    val bounds = with(LocalDensity.current) {
        val left = TvSidebarPanelStart.toPx()
        val inset = TvSidebarPanelInset.toPx()
        val estimatedHeight = (64.dp + 44.dp * entries.size).toPx()
        val top = anchor?.top?.coerceIn(inset, (window.height - inset - estimatedHeight).coerceAtLeast(inset)) ?: inset
        Rect(left, top, minOf(left + TvSidebarPanelWidth.toPx(), window.width - inset), window.height - inset)
    }
    CompositionLocalProvider(LocalSettingsPanelBounds provides bounds) {
        ItemMenu(open, onDismiss, entries, probe, title, media = true,
            wrapTvPanel = true, preview = preview, dismissFocus = dismissFocus, header = header, dismissTowardSidebar = true,
            keepPreviewMounted = keepPreviewMounted)
    }
}
