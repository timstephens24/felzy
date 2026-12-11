package com.edde746.plezy.ui.theme

import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.BlurEffect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.TileMode
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.layer.GraphicsLayer
import androidx.compose.ui.graphics.layer.drawLayer
import androidx.compose.ui.graphics.rememberGraphicsLayer
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import com.edde746.plezy.presentation.theme.Palette

internal object AndroidChrome {
    val backdrop = Color(0xFF121212)
    val tint = backdrop.copy(alpha = 0.78f)
    val primary = Color.White
    val secondary = Color(0xFFBCBCBC)
    val row = Color(0xFF202020)
    val selection = Color.White.copy(alpha = 0.16f)
    val focusFill = Color.White
    val focusText = backdrop
    val posterOutline = Color(0xFFC7C7C7)
    val posterOutlineWidth = 1.5.dp
    val capsule = CircleShape
    val panel = RoundedCornerShape(18.dp)
    val colors = PlezyColorSet(Palette(0xFF121212, 0xFF202020, 0x1FFFFFFF, 0xFFFFFFFF, 0xFFBCBCBC, 0xFFFFFFFF))
}

internal val LocalChromeBackdrop = compositionLocalOf<ChromeBackdrop?> { null }
internal val LocalAndroidChrome = compositionLocalOf { false }
internal val LocalAndroidSettingsRows = compositionLocalOf { false }

internal class ChromeBackdrop(
    val content: GraphicsLayer,
    val blurred: GraphicsLayer,
    val blur: BlurEffect,
) {
    var origin by mutableStateOf(Offset.Unspecified)
}

@Composable
internal fun rememberChromeBackdrop(enabled: Boolean): ChromeBackdrop? {
    if (!enabled) return null
    val radius = with(LocalDensity.current) { 22.dp.toPx() }
    val blur = remember(radius) { BlurEffect(radius, radius, TileMode.Clamp) }
    if (!blur.isSupported()) return null
    val content = rememberGraphicsLayer()
    val blurred = rememberGraphicsLayer()
    return remember(content, blurred, blur) { ChromeBackdrop(content, blurred, blur) }
}

/** Record the media screen once. Panels sample this layer, so foreground controls never blur themselves. */
internal fun Modifier.chromeBackdropSource(source: ChromeBackdrop?): Modifier {
    if (source == null) return this
    return onGloballyPositioned { source.origin = it.localToScreen(Offset.Zero) }
        .drawWithContent {
            source.content.record { this@drawWithContent.drawContent() }
            source.blurred.renderEffect = source.blur
            source.blurred.record { drawLayer(source.content) }
            drawLayer(source.content)
        }
}

@Composable
internal fun Modifier.chromeSurface(shape: Shape): Modifier {
    val source = LocalChromeBackdrop.current
    var position by remember { mutableStateOf(Offset.Unspecified) }
    return clip(shape)
        .then(if (source == null) Modifier else Modifier.onGloballyPositioned { position = it.localToScreen(Offset.Zero) })
        .drawBehind {
            if (source == null || !position.isValid() || !source.origin.isValid()) {
                drawRect(AndroidChrome.backdrop)
            } else {
                drawRect(AndroidChrome.backdrop)
                val offset = source.origin - position
                translate(offset.x, offset.y) { drawLayer(source.blurred) }
                drawRect(AndroidChrome.tint)
            }
        }
}
