package com.edde746.plezy.ui.onboarding

import androidx.compose.foundation.background
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.unit.dp
import com.edde746.plezy.ui.components.TopOverlay
import com.edde746.plezy.ui.probe.layoutProbe
import com.edde746.plezy.ui.theme.PlezyColors

/** Blocks interaction while a profile binds, with a full-screen Felzy loading view. */
@Composable
internal fun ProfileSwitchLoading(probe: String) {
    val focus = remember { FocusRequester() }
    TopOverlay(focus, onBack = {}) {
        Box(Modifier.fillMaxSize().background(PlezyColors.Background)
            .focusRequester(focus).onPreviewKeyEvent { true }.focusable()
            .pointerInput(Unit) { detectTapGestures {} }
            .layoutProbe(probe, reportsFocus = false), contentAlignment = Alignment.Center) {
            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(24.dp)) {
                FelzyLogo(120.dp)
                CircularProgressIndicator(Modifier.size(28.dp), strokeWidth = 3.dp)
            }
        }
    }
}
