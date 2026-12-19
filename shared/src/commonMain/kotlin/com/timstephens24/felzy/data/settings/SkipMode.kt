package com.timstephens24.felzy.data.settings

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * What the player does with intros, recaps or credits found in a video's chapters (`SkipSegments`; the profile's
 * [com.timstephens24.felzy.settings.AppSettings.skipIntroMode], which recaps follow, and
 * [com.timstephens24.felzy.settings.AppSettings.skipCreditsMode]).
 */
@Serializable
enum class SkipMode {
    /** They play as the rest of the video does. */
    @SerialName("off")
    OFF,

    /** A skip button shows as one starts. */
    @SerialName("button")
    BUTTON,

    /** The skip button counts down a few seconds and then skips, unless the viewer does anything first. */
    @SerialName("auto")
    AUTO,
}
