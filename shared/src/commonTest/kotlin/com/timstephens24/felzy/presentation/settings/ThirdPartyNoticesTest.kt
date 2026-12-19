package com.timstephens24.felzy.presentation.settings

import com.timstephens24.felzy.app.DevicePlatform
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue

class ThirdPartyNoticesTest {
    private val apple = setOf("SKIE", "SQLiter", "Stately")

    private val mac = emptySet<String>()
    private val android = setOf(
        "AndroidX Core", "AndroidX Activity", "AndroidX Browser", "Guava", "Accompanist", "libmpv-android", "LLVM libc++",
        "Epitaph",
    )
    private val desktop = setOf(
        "Skiko", "Android Open Source Project", "Skia", "ICU", "libpng", "libjpeg-turbo", "libwebp", "zlib", "Expat", "Wuffs",
        "SQLite JDBC", "SQLite", "kotlinx-datetime", "JetBrains Runtime API",
    )
    private val windows = setOf("OpenJDK", "SPIRV-Cross", "D3D12 Memory Allocator")
    private val linux = setOf(
        "JetBrains Runtime", "dbus-java", "Noto Sans", "Lua", "MuJS", "libdisplay-info", "bzip2", "piex", "DNG SDK",
    )

    /** Android's and the desktop's, never Apple's: the JVM libraries. */
    private val jvmNotices = setOf(
        "AndroidX", "Coil", "ZXing", "OkHttp", "Okio",
        "Public Suffix List", "SLF4J", "JSpecify", "JetBrains Java Annotations",
    )

    /** Android's and Apple's, never the desktop's: the subtitle font libass falls back to. */
    private val subtitleFont = setOf("Go Noto Current")

    /** Every platform's: the player stack, the shared core. */
    private val common = setOf("mpv", "FFmpeg", "libass", "mpv-build", "Kotlin", "Ktor", "SQLDelight")

    private fun names(platform: String) = ThirdPartyNotices.forPlatform(platform).map { it.name }

    @Test
    fun eachPlatformListsItsOwnLibrariesAndNoneOfAnothers() {
        val own = listOf(DevicePlatform.IOS, DevicePlatform.IPADOS).associateWith { apple + subtitleFont } +
            mapOf(DevicePlatform.MACOS to apple + mac + subtitleFont, DevicePlatform.TVOS to apple + subtitleFont) +
            listOf(DevicePlatform.ANDROID, DevicePlatform.ANDROID_TV).associateWith { jvmNotices + android + subtitleFont } +
            mapOf(DevicePlatform.WINDOWS to jvmNotices + desktop + windows, DevicePlatform.LINUX to jvmNotices + desktop + linux)
        val platformOnly = apple + mac + android + desktop + windows + linux + jvmNotices + subtitleFont
        for ((platform, expected) in own) {
            val names = names(platform)
            assertEquals(names.distinct(), names, "$platform lists each notice once")
            assertTrue(names.containsAll(common + expected), "$platform misses ${(common + expected) - names.toSet()}")
            assertEquals(emptySet(), names.toSet().intersect(platformOnly - expected), "$platform lists another platform's")
        }
    }

    @Test
    fun anUnknownPlatformHasNoList() {
        assertFailsWith<IllegalArgumentException> { ThirdPartyNotices.forPlatform("webos") }
    }
}
