package com.edde746.plezy.ui.app

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.test.v2.runComposeUiTest
import androidx.navigationevent.DirectNavigationEventInput
import com.edde746.plezy.strings.T
import com.edde746.plezy.ui.TvFrame
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

@OptIn(ExperimentalTestApi::class)
class TvExitDialogTest {
    @Test
    fun theCenteredDialogKeepsBothChoicesVisibleAndOnlyExitsOnConfirmation() = runComposeUiTest {
        var shown by mutableStateOf(true)
        var exits = 0
        val back = DirectNavigationEventInput()
        setContent {
            TvFrame(back) {
                if (shown) TvExitDialog({ exits++; shown = false }, { shown = false })
            }
        }
        onNodeWithText(T.common.exitConfirm).assertIsFocused()
        onNodeWithText(T.common.exitCancel).assertIsDisplayed()
        val yes = onNodeWithText(T.common.exitConfirm).getBoundsInRoot()
        val no = onNodeWithText(T.common.exitCancel).getBoundsInRoot()
        assertTrue(yes.left < no.left)
        assertEquals(yes.top, no.top)
        val layouts = mutableListOf<TextLayoutResult>()
        onNodeWithText(T.common.exitConfirmationTitle).performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(layouts) }
        assertEquals(1, layouts.single().lineCount, "the question should fit on one line")
        mainClock.advanceTimeBy(5000)
        onNodeWithText(T.common.exitConfirmationTitle).assertIsDisplayed()
        onNodeWithText(T.common.exitCancel).performClick()
        assertEquals(0, exits)
        shown = true
        waitForIdle()
        runOnIdle { back.backCompleted() }
        onNodeWithText(T.common.exitConfirmationTitle).assertDoesNotExist()
        assertEquals(0, exits)
        shown = true
        waitForIdle()
        onNodeWithText(T.common.exitConfirm).performClick()
        assertEquals(1, exits)
    }
}
