package com.timstephens24.felzy.presentation.theme

import com.timstephens24.felzy.model.FormFactor
import com.timstephens24.felzy.presentation.layout.CardShape

/** Two screen families. TV and compact windows adapt the same large-screen components. */
enum class UiFamily { DESKTOP_TV, PHONE_TABLET }

val Appearance.family: UiFamily
    get() = if (formFactor == FormFactor.HANDHELD) UiFamily.PHONE_TABLET else UiFamily.DESKTOP_TV

/** Logical layout units and scalable type sizes. Apply platform density and font scaling only when drawing. */
data class DesignMetrics(
    val screenPadding: Int,
    val gutter: Int,
    val sectionSpacing: Int,
    val shelfHeaderGap: Int,
    val posterWidth: Int,
    val sectionTitleSize: Int,
    val chipHeight: Int,
    val controlHeight: Int,
    val iconButtonSize: Int,
    val controlFocusScale: Float,
    val posterFocusScale: Float,
    val focusRing: Int,
    val contentMaxWidth: Int,
    val gridPosterMaxWidth: Int? = null,
) {
    companion object {
        const val LABEL_SMALL = 11
        const val BUTTON_INSET = 20
        const val BUTTON_PADDING = 8

        fun cardAspect(shape: CardShape, tv: Boolean): Float =
            if (tv && shape == CardShape.POSTER) 5f / 7f else shape.aspect.toFloat()

        fun cardWidthFactor(shape: CardShape): Float = when (shape) {
            CardShape.POSTER -> 1f
            CardShape.SQUARE -> 1.2f
            CardShape.WIDE -> 1.9f
        }

        fun of(formFactor: FormFactor, compact: Boolean): DesignMetrics = when {
            formFactor == FormFactor.TV -> DesignMetrics(
                screenPadding = 48, gutter = 16, sectionSpacing = 24, shelfHeaderGap = 6, posterWidth = 150,
                sectionTitleSize = 22, chipHeight = 40, controlHeight = 48, iconButtonSize = 48,
                controlFocusScale = 1.05f, posterFocusScale = 1.06f, focusRing = 2, contentMaxWidth = 1100,
                gridPosterMaxWidth = 105,
            )
            compact -> DesignMetrics(
                screenPadding = 16, gutter = 10, sectionSpacing = 16, shelfHeaderGap = 4, posterWidth = 104,
                sectionTitleSize = 18, chipHeight = 32, controlHeight = 40, iconButtonSize = 40,
                controlFocusScale = 1f, posterFocusScale = 1f, focusRing = 2, contentMaxWidth = 600,
            )
            formFactor == FormFactor.DESKTOP -> DesignMetrics(
                screenPadding = 24, gutter = 12, sectionSpacing = 20, shelfHeaderGap = 4, posterWidth = 132,
                sectionTitleSize = 18, chipHeight = 32, controlHeight = 40, iconButtonSize = 40,
                controlFocusScale = 1f, posterFocusScale = 1f, focusRing = 2, contentMaxWidth = 960,
            )
            else -> DesignMetrics(
                screenPadding = 24, gutter = 12, sectionSpacing = 16, shelfHeaderGap = 4, posterWidth = 120,
                sectionTitleSize = 18, chipHeight = 32, controlHeight = 40, iconButtonSize = 40,
                controlFocusScale = 1f, posterFocusScale = 1f, focusRing = 2, contentMaxWidth = 760,
            )
        }
    }
}
