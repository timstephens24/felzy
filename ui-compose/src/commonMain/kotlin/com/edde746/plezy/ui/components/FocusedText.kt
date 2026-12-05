package com.edde746.plezy.ui.components

import androidx.compose.foundation.MarqueeSpacing
import androidx.compose.foundation.basicMarquee
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

/** Scroll overflowing text only while its owning card or row has remote focus. */
fun Modifier.focusedTextMarquee(focused: Boolean): Modifier = if (!focused) this else basicMarquee(
    iterations = Int.MAX_VALUE,
    initialDelayMillis = 1500,
    repeatDelayMillis = 1500,
    spacing = MarqueeSpacing(32.dp),
    velocity = 24.dp,
)
