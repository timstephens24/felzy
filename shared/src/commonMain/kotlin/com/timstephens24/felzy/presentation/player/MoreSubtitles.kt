package com.timstephens24.felzy.presentation.player

import com.timstephens24.felzy.input.PlayerCommand
import com.timstephens24.felzy.lang.LanguageNames
import com.timstephens24.felzy.lang.LanguageTags
import com.timstephens24.felzy.playback.Track
import com.timstephens24.felzy.playback.TrackKind
import com.timstephens24.felzy.playback.session.ExternalSubtitle
import com.timstephens24.felzy.playback.session.SessionInfo
import com.timstephens24.felzy.strings.T

/** [PlayerUiState.moreSubtitles]: the session's subtitles not added to the file ([SessionInfo.moreSubtitles]) by language. */
internal object MoreSubtitles {
    /** The key of the subtitles that name no language by code. */
    private const val OTHER = ""

    /**
     * One entry per language, in the order found within each: first the languages [tracks] already has subtitles in
     * (more of what the menu offers), then the others by name, then those without a language code ("Other").
     */
    fun languages(subtitles: List<ExternalSubtitle>, tracks: List<Track>, locale: String): List<SubtitleLanguage> {
        if (subtitles.isEmpty()) return emptyList()
        val present = tracks.filter { it.kind == TrackKind.SUBTITLE }.mapNotNullTo(HashSet()) { LanguageTags.canonical(it.language) }
        return subtitles.groupBy { it.language ?: OTHER }
            .map { (key, found) ->
                val label = if (key == OTHER) T.player.track.otherLanguage else LanguageNames.displayName(key, locale) ?: key
                val choices = found.map { OptionChoice(it.title ?: label, detail = null, selected = false, command = PlayerCommand.AddSubtitle(it.url)) }
                SubtitleLanguage(key, label, found.size.toString(), choices)
            }
            .sortedWith(compareBy<SubtitleLanguage> { it.key == OTHER }.thenBy { it.key !in present }.thenBy(localeOrder(locale)) { it.label })
    }
}
