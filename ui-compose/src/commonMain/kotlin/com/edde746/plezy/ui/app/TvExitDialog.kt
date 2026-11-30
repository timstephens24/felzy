package com.edde746.plezy.ui.app

import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.edde746.plezy.app.AppSession
import com.edde746.plezy.model.FormFactor
import com.edde746.plezy.presentation.navigation.ShellBack
import com.edde746.plezy.strings.T
import com.edde746.plezy.ui.adaptive.LocalWindowLayout
import com.edde746.plezy.ui.components.ModalOverlay
import com.edde746.plezy.ui.components.PlezySurface
import com.edde746.plezy.ui.probe.layoutProbe

/** TV asks explicitly; other devices retain the existing double-Back behavior. */
@Composable
internal fun rememberAppBack(app: AppSession): () -> Unit {
    val platform = LocalPlezyPlatform.current
    val tv = LocalWindowLayout.current.formFactor == FormFactor.TV
    var confirming by remember(app) { mutableStateOf(false) }
    if (confirming) TvExitDialog(
        onExit = { confirming = false; platform.exit() },
        onDismiss = { confirming = false },
    )
    return {
        when (app.shell.back()) {
            ShellBack.EXIT -> platform.exit()
            ShellBack.EXIT_PROMPT -> if (tv) {
                app.shell.dismissExitPrompt()
                confirming = true
            }
            else -> Unit
        }
    }
}

/** A centered TV confirmation, with the exit action first as in the reference. */
@Composable
internal fun TvExitDialog(onExit: () -> Unit, onDismiss: () -> Unit) {
    val exit = remember { FocusRequester() }
    val shape = RoundedCornerShape(8.dp)
    val title = T.common.exitConfirmationTitle
    ModalOverlay(null, onDismiss,
        Modifier.border(1.dp, Color.White.copy(alpha = 0.12f), shape).semantics { paneTitle = title }.layoutProbe("app.exitDialog"),
        initialFocus = exit, maxWidth = 316.dp, centeredOnTv = true, cardColor = Color.Black, cardShape = shape,
    ) {
        Text(title, Modifier.padding(bottom = 12.dp), color = Color.White,
            style = MaterialTheme.typography.titleMedium.copy(fontSize = 16.sp, lineHeight = 22.sp, fontWeight = FontWeight.SemiBold))
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            for ((index, action) in listOf(T.common.exitConfirm to onExit, T.common.exitCancel to onDismiss).withIndex()) {
                PlezySurface(action.second,
                    Modifier.weight(1f).height(32.dp)
                        .then(if (index == 0) Modifier.focusRequester(exit) else Modifier)
                        .layoutProbe(if (index == 0) "app.exitDialog.confirm" else "app.exitDialog.cancel"),
                    shape = CircleShape, color = Color(0xFF1C1C1C), contentColor = Color.White,
                    contentAlignment = Alignment.Center, grows = false,
                ) {
                    Text(action.first, style = MaterialTheme.typography.bodyMedium.copy(fontSize = 12.sp, lineHeight = 16.sp,
                        fontWeight = FontWeight.Normal), color = LocalContentColor.current, maxLines = 1)
                }
            }
        }
    }
}
