package com.timstephens24.felzy.app

import com.timstephens24.felzy.model.FormFactor
import com.timstephens24.felzy.presentation.layout.CardShape
import com.timstephens24.felzy.presentation.navigation.ScreenFocusState
import com.timstephens24.felzy.presentation.navigation.ScreenMotion
import com.timstephens24.felzy.presentation.theme.Appearance
import com.timstephens24.felzy.presentation.theme.AppearanceSettings
import com.timstephens24.felzy.presentation.theme.DesignMetrics
import com.timstephens24.felzy.presentation.theme.UiFamily
import com.timstephens24.felzy.presentation.theme.family
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class UiFoundationTest {
    @Test
    fun familyTracksEffectiveModeWhileCompactOnlyChangesMetrics() {
        fun family(device: FormFactor, force: Boolean = false) =
            Appearance.of(AppearanceSettings(forceTvMode = force), device, supporterUnlocked = false).family
        assertEquals(UiFamily.PHONE_TABLET, family(FormFactor.HANDHELD))
        assertEquals(UiFamily.DESKTOP_TV, family(FormFactor.HANDHELD, true))
        assertEquals(UiFamily.DESKTOP_TV, family(FormFactor.TV))
        assertEquals(UiFamily.DESKTOP_TV, family(FormFactor.DESKTOP))
        assertEquals(104, DesignMetrics.of(FormFactor.DESKTOP, compact = true).posterWidth)
        assertEquals(132, DesignMetrics.of(FormFactor.DESKTOP, compact = false).posterWidth)
        assertEquals(120, DesignMetrics.of(FormFactor.HANDHELD, compact = false).posterWidth)
        val tv = DesignMetrics.of(FormFactor.TV, compact = true)
        assertEquals(150, tv.posterWidth)
        assertEquals(48, tv.controlHeight)
        assertEquals(5f / 7f, DesignMetrics.cardAspect(CardShape.POSTER, tv = true))
        assertEquals(2f / 3f, DesignMetrics.cardAspect(CardShape.POSTER, tv = false))
    }

    @Test
    fun aRemovedCardFallsBackAndLateBlurDoesNotDropNewFocus() {
        val state = ScreenFocusState("removed")
        val requests = mutableListOf<String>()
        fun request(key: String): Boolean {
            requests.add(key)
            if (key == "removed") return false
            state.changed(key, true)
            return true
        }
        assertTrue(state.restore("first", { true }, ::request))
        assertEquals(listOf("removed", "first"), requests)
        assertEquals("first", state.placedKey)
        state.endPlacement()
        assertNull(state.placedKey)
        state.changed("next", true)
        state.changed("first", false)
        assertEquals("next", state.focusedKey)
        state.changed("next", false)
        assertTrue(state.restore("first", { true }, ::request))
        assertEquals("next", requests.last())
        assertNull(state.placedKey)
        assertFalse(state.restore(null, { false }, ::request))
    }

    @Test
    fun tvMovesOnlyOneLayerAndReducedMotionOverridesBoth() {
        assertEquals(ScreenMotion(220, 0), ScreenMotion.of(tv = true, popping = false, immediate = false))
        assertEquals(ScreenMotion(0, 180), ScreenMotion.of(tv = true, popping = true, immediate = false))
        assertEquals(ScreenMotion(220, 180), ScreenMotion.of(tv = false, popping = true, immediate = false))
        assertEquals(ScreenMotion(0, 0), ScreenMotion.of(tv = false, popping = false, immediate = true))
    }
}
