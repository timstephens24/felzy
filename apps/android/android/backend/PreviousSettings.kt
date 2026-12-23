package com.timstephens24.felzy.lab

import kotlinx.serialization.json.*

/** Read only beta 5 values with matching semantics. Never copy secrets or profile bindings. */
internal object PreviousSettings {
    private val flags = mapOf(
        "follow_server_track_selections" to "followServer", "shuffle_starts_from_beginning" to "shuffleBeginning", "audio_normalization" to "loudness", "force_tv_mode" to "forceTv", "rotation_locked" to "rotationLock",
        "video_player_navigation_enabled" to "playerNavigation",
        "allow_casting" to "allowCasting", "auto_pip" to "autoPip",
        "download_include_specials" to "includeSpecials",
        "download_on_wifi_only" to "wifiOnly", "gesture_brightness_swipe" to "swipeBrightness",
        "gesture_volume_swipe" to "swipeVolume", "gesture_pinch_to_zoom" to "pinchZoom",
        "remember_brightness_level" to "rememberBrightness",
        "require_profile_selection_on_open" to "ask", "enable_debug_logging" to "debug",
        "visual_effects" to "effects", "tv_full_card_layout" to "fullCards",
        "resume_music_on_launch" to "resumeMusic",
        "ambient_lighting" to "ambient",
        "use_global_hubs" to "globalHubs",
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
        "max_volume" to ("maxVolume" to 100..300), "library_density" to ("density" to 1..4), "seek_time_small" to ("seek" to 1..120),
        "seek_time_large" to ("largeSeek" to 1..120), "rewind_on_resume" to ("rewind" to 0..10),
        "play_next_countdown" to ("countdown" to 0..30), "display_switch_delay" to ("switchDelay" to 0..10),
        "auto_skip_delay" to ("skipDelay" to 0..30), "downmix_center_boost" to ("centerBoost" to 0..12),
        "subtitle_font_size" to ("font" to 8..100), "subtitle_border_size" to ("border" to 0..5),
        "subtitle_background_opacity" to ("opacity" to 0..100), "subtitle_position" to ("subtitlePos" to 0..150),
    )
    private val scopeNames = mapOf("off" to "Don’t Save", "global" to "Everywhere",
        "library" to "Per Library", "title" to "Per Show or Movie")
    private val choices = mapOf(
        "sub_ass_override" to ("ass" to mapOf("no" to "No","yes" to "Yes","force" to "Force")),
        "dv_conversion_mode" to ("dvProcessing" to mapOf("auto" to "Auto", "disabled" to "Original",
            "dv81" to "Profile 8.1", "hevcstrip" to "HDR fallback")),
        "grid_spacing" to ("spacing" to mapOf("tight" to "Compact", "normal" to "Normal", "spacious" to "Wide")),
        "specials_ordering" to ("specialsOrder" to mapOf("respectserver" to "Server order","airdate" to "Air date","specialslast" to "Specials last")),
        "hdr_sdr_conversion" to ("hdrConversion" to mapOf("auto" to "Auto","device" to "Device","player" to "Player")),
        "deinterlace_mode" to ("deinterlaceMode" to mapOf("off" to "Off","video" to "Video","film" to "Film")),
        "theme_mode" to ("theme" to mapOf("oled" to "OLED", "forest" to "Forest", "plum" to "Plum")),
        "audio_channel_limit" to ("channels" to mapOf("original" to "Auto", "stereo" to "Stereo", "surround51" to "5.1")),
        "playback_speed_scope" to ("speedScope" to scopeNames),
        "box_fit_scope" to ("fitScope" to scopeNames),
        "shader_preset_scope" to ("shaderScope" to scopeNames),
        "sync_offset_scope" to ("syncScope" to scopeNames),
        "video_zoom_scope" to ("zoomScope" to scopeNames),
        "episode_poster_mode" to ("episodePoster" to mapOf("seriesposter" to "Series", "seasonposter" to "Season", "episodethumbnail" to "Thumbnail")),
        "view_mode" to ("layout" to mapOf("grid" to "Grid", "list" to "List")),
        "continue_watching_action" to ("continueAction" to mapOf("details" to "Details", "play" to "Play")),
        "episode_action" to ("episodeAction" to mapOf("details" to "Details", "play" to "Play")),
        "default_box_fit_mode" to ("fit" to mapOf("0" to "Contain", "1" to "Cover")),
    )
    val keys = flags.keys + numbers.keys + choices.keys + setOf(
        "music_quality_preset", "music_volume", "global_shader_preset", "subtitle_search_language", "app_locale", "custom_theme_palette", "remembered_brightness_level", "watch_party_relay_url", "volume", "disable_dolby_vision", "audio_downmix", "auto_skip_intro", "auto_skip_credits", "deinterlace",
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
        value("subtitle_search_language")?.takeIf { it.isString }?.content?.let { put("subtitle_search_language",it) }
        value("music_quality_preset")?.takeIf { it.isString }?.content?.let { put("music_quality_preset",it) }
        value("music_volume")?.doubleOrNull?.takeIf { it.isFinite() }?.let { put("musicVolume",it.coerceIn(0.0,100.0)) }
        value("global_shader_preset")?.takeIf { it.isString }?.content?.let { put("global_shader_preset",it) }
        value("app_locale")?.takeIf { it.isString }?.content?.let { put("appLocale",it) }
        val palette=parse(rows["custom_theme_palette"]) as? JsonObject
        val paletteKeys=mapOf("bg" to "customBackground","surface" to "customSurface","outline" to "customOutline",
            "text" to "customText","textMuted" to "customMuted","accent" to "customAccent")
        if (palette!=null && paletteKeys.keys.all { (palette[it] as? JsonPrimitive)?.content?.matches(Regex("#?(?:[0-9a-fA-F]{2})?[0-9a-fA-F]{6}"))==true }) {
            for ((old,key) in paletteKeys) put(key,"#"+palette.getValue(old).jsonPrimitive.content.takeLast(6))
            if(value("theme_mode")?.content?.lowercase()=="custom") put("theme","Custom")
        }
        if (value("remember_brightness_level")?.booleanOrNull == true)
            value("remembered_brightness_level")?.doubleOrNull?.takeIf { it in 0.0..1.0 }?.let { put("videoDim", minOf(0.85,1-it)) }
        value("watch_party_relay_url")?.takeIf { it.isString }?.content?.takeIf {
            it.length <= 240 && it.startsWith("https://") && mediaEndpoint(it) &&
                Regex("https://[A-Za-z0-9.-]+(?::[0-9]{1,5})?(?:/[A-Za-z0-9._~/-]*)?").matches(it)
        }?.let { put("relayUrl", it) }
        value("volume")?.doubleOrNull?.takeIf { it.isFinite() }?.let { put("volume", it.coerceIn(0.0,100.0)) }
        value("deinterlace")?.booleanOrNull?.let { put("deinterlace", it) }
        if ("audio_channel_limit" !in rows) value("audio_downmix")?.booleanOrNull?.let { put("channels", if(it) "Stereo" else "Auto") }
        when(value("visual_effects")?.content) {
            "full" -> put("effects", true)
            "reduced" -> put("effects", false)
        }
        for ((key, name) in flags) value(key)?.booleanOrNull?.let { put(name, it) }
        for ((key, spec) in numbers) {
            val n = value(key)?.intOrNull ?: (if (key == "library_density") value("home_density")?.intOrNull else null)
            if (n != null) put(spec.first, n.coerceIn(spec.second))
        }
        for ((key, spec) in choices) spec.second[value(key)?.content?.lowercase()?.replace("_", "")]?.let { put(spec.first, it) }
        if (value("disable_dolby_vision")?.booleanOrNull == true) put("dvProcessing","HDR fallback")
        if ("match_content_frame_rate" in rows || "match_content_resolution" in rows) put("displayDefaults", true)
        value("default_playback_speed")?.doubleOrNull?.takeIf { it in 0.25..4.0 }?.let { put("speed", it) }
        for ((key, name) in mapOf("audio_sync_offset" to "audioDelay", "subtitle_sync_offset" to "subtitleDelay")) {
            value(key)?.intOrNull?.let { put(name, it.coerceIn(-10000, 10000) / 1000.0) }
        }
        for ((key, name) in mapOf("skip_intro_mode" to "skipIntro", "skip_credits_mode" to "skipCredits")) {
            val mode = value(key)?.content
            if (mode == "auto" || mode == "button" || mode == "off") {
                put(name, mode == "auto")
                if (mode == "off") put(name + "Mode", "Off")
            }
            else if (key !in rows) value("auto_" + key.removeSuffix("_mode"))?.booleanOrNull?.let { put(name, it) }
        }
        for ((key, name) in mapOf("intro_pattern" to "introTitles", "credits_pattern" to "creditTitles")) {
            value(key)?.takeIf { it.isString && it.content.length in 1..256 }?.let { put(name, it.content) }
        }
        val colors = mapOf("#FFFFFF" to "White", "#000000" to "Black", "#FFFF00" to "Yellow", "#00FFFF" to "Cyan",
            "#808080" to "Medium Grey", "#777777" to "Grey")
        for ((key, name) in mapOf("subtitle_text_color" to "text", "subtitle_border_color" to "outline", "subtitle_background_color" to "background")) {
            val hex = value(key)?.content?.uppercase() ?: continue
            val choice = colors[hex] ?: hex.takeIf { name == "text" && it.matches(Regex("#[0-9A-F]{6}")) }
            choice?.let { put(name, it) }
        }
        strings(rows["audio_passthrough_formats"])?.let { formats ->
            for (name in listOf("ac3","eac3","truehd","dts","dts-hd")) put(name, name in formats)
        }
    }

    // A beta 6 value wins even when it is false, zero or an explicit empty string.
    fun merge(rows: Map<String,String>, current: JsonObject) = JsonObject(convert(rows).filterKeys { key ->
        // Explicit beta 6 booleans take precedence over older three-way choices.
        !key.endsWith("Mode") || key.removeSuffix("Mode") !in current
    } + current)

    fun libraries(raw: String?, server: String): List<String> =
        strings(raw).orEmpty().filter { it.startsWith("$server:") }.map { it.removePrefix("$server:") }
            .filter { it.isNotBlank() }.distinct()
}

internal class UpgradeProfile(val id:String, val name:String, private val verifier:String) {
    fun unlocks(pin:String) = pin.isNotBlank() &&
        com.timstephens24.felzy.profiles.verifyPin(pin,verifier)
}
