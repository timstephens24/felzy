package com.edde746.plezy.ui.components

import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.edde746.plezy.ui.theme.LocalPlezyDimens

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
    MaterialTheme(typography = compactType) {
        CompositionLocalProvider(LocalPlezyDimens provides dimens, LocalCompactGroupRows provides true, content = content)
    }
}
