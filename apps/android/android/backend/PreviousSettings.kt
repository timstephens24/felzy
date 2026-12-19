package com.timstephens24.felzy.lab

import kotlinx.serialization.json.*

/** Read only beta 5 values with matching semantics. Never copy secrets or profile bindings. */
internal object PreviousSettings {
    private val flags = mapOf(
        "visual_effects" to "effects", "tv_full_card_layout" to "fullCards",
        "show_server_name_on_hubs" to "serverLabel", "group_libraries_by_server" to "groupServers",
        "show_explore_tab" to "explore", "always_keep_sidebar_open" to "pinned",
        "show_unwatched_count" to "unwatchedCounts", "show_watched_indicators" to "watched",
        "show_episode_number_on_cards" to "episode", "show_season_posters_on_tabs" to "seasonPosters",
        "hide_spoilers" to "spoilers", "show_nav_bar_labels" to "labels",
        "live_tv_default_favorites" to "favoritesOnly", "enable_hardware_decoding" to "hardware",
        "enable_hdr" to "hdr", "remember_track_selections" to "remember",
        "show_chapter_markers_on_timeline" to "chapterMarkers", "click_video_toggles_playback" to "clickPause",
        "force_skip_marker_fallback" to "chapterFallback", "show_performance_overlay" to "playInfo",
        "auto_hide_performance_overlay" to "hideInfo", "match_content_frame_rate" to "matchRate",
        "match_content_resolution" to "matchResolution", "auto_play_next_episode" to "autoplay",
        "audio_passthrough" to "passthrough", "automatic_audio_passthrough" to "autoFormats",
        "audio_downmix_normalize" to "normalize", "subtitle_bold" to "bold", "subtitle_italic" to "italic",
        "subtitle_use_margins" to "margins",
    )
    private val numbers = mapOf(
        "library_density" to ("density" to 1..4), "seek_time_small" to ("seek" to 1..120),
        "seek_time_large" to ("largeSeek" to 1..120), "rewind_on_resume" to ("rewind" to 0..10),
        "play_next_countdown" to ("countdown" to 0..30), "display_switch_delay" to ("switchDelay" to 0..10),
        "auto_skip_delay" to ("skipDelay" to 0..30), "downmix_center_boost" to ("centerBoost" to 0..12),
        "subtitle_font_size" to ("font" to 8..100), "subtitle_border_size" to ("border" to 0..5),
        "subtitle_background_opacity" to ("opacity" to 0..100), "subtitle_position" to ("subtitlePos" to 0..150),
    )
    private val choices = mapOf(
        "episode_poster_mode" to ("episodePoster" to mapOf("seriesposter" to "Series", "seasonposter" to "Season", "episodethumbnail" to "Thumbnail")),
        "view_mode" to ("layout" to mapOf("grid" to "Grid", "list" to "List")),
        "continue_watching_action" to ("continueAction" to mapOf("details" to "Details", "play" to "Play")),
        "episode_action" to ("episodeAction" to mapOf("details" to "Details", "play" to "Play")),
        "default_box_fit_mode" to ("fit" to mapOf("0" to "Contain", "1" to "Cover")),
    )
    val keys = flags.keys + numbers.keys + choices.keys + setOf(
        "home_density", "default_playback_speed", "audio_passthrough_formats", "skip_intro_mode",
        "skip_credits_mode", "subtitle_text_color", "subtitle_border_color", "subtitle_background_color",
        "audio_sync_offset", "subtitle_sync_offset", "intro_pattern", "credits_pattern",
    )
    private fun parse(raw: String?) = raw?.let { runCatching { Json.parseToJsonElement(it) }.getOrNull() }
    private fun strings(raw: String?) = (parse(raw) as? JsonArray)?.mapNotNull {
        (it as? JsonPrimitive)?.takeIf { value -> value.isString }?.content
    }

    fun convert(rows: Map<String, String>): JsonObject = buildJsonObject {
        fun value(key: String) = parse(rows[key]) as? JsonPrimitive
        for ((key, name) in flags) value(key)?.booleanOrNull?.let { put(name, it) }
        for ((key, spec) in numbers) {
            val n = value(key)?.intOrNull ?: (if (key == "library_density") value("home_density")?.intOrNull else null)
            if (n != null) put(spec.first, n.coerceIn(spec.second))
        }
        for ((key, spec) in choices) spec.second[value(key)?.content?.lowercase()?.replace("_", "")]?.let { put(spec.first, it) }
        if ("match_content_frame_rate" in rows || "match_content_resolution" in rows) put("displayDefaults", true)
        value("default_playback_speed")?.doubleOrNull?.takeIf { it in 0.25..4.0 }?.let { put("speed", it) }
        for ((key, name) in mapOf("audio_sync_offset" to "audioDelay", "subtitle_sync_offset" to "subtitleDelay")) {
            value(key)?.intOrNull?.let { put(name, it.coerceIn(-10000, 10000) / 1000.0) }
        }
        for ((key, name) in mapOf("skip_intro_mode" to "skipIntro", "skip_credits_mode" to "skipCredits")) {
            value(key)?.content?.let { put(name, it == "auto") }
        }
        for ((key, name) in mapOf("intro_pattern" to "introTitles", "credits_pattern" to "creditTitles")) {
            value(key)?.takeIf { it.isString && it.content.length in 1..256 }?.let { put(name, it.content) }
        }
        val colors = mapOf("#FFFFFF" to "White", "#000000" to "Black", "#FFFF00" to "Yellow", "#00FFFF" to "Cyan")
        for ((key, name) in mapOf("subtitle_text_color" to "text", "subtitle_border_color" to "outline", "subtitle_background_color" to "background")) {
            colors[value(key)?.content?.uppercase()]?.let { put(name, it) }
        }
        strings(rows["audio_passthrough_formats"])?.let { formats ->
            for (name in listOf("ac3","eac3","truehd","dts","dts-hd")) put(name, name in formats)
        }
    }

    fun libraries(raw: String?, server: String): List<String> =
        strings(raw).orEmpty().filter { it.startsWith("$server:") }.map { it.removePrefix("$server:") }
            .filter { it.isNotBlank() }.distinct()
}
