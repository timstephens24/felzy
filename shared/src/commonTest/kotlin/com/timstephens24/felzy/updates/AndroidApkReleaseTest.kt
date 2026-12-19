package com.timstephens24.felzy.updates

import kotlin.test.*

class AndroidApkReleaseTest {
    private val digest = "a".repeat(64)
    private fun release(version: String = "1.0.0-beta.2", branch: String = "beta", abi: String = "armeabi-v7a", hash: String = "sha256:$digest", name: String = "Felzy-android-$abi-$version.apk", size: Long = 100) =
        """{"tag_name":"v$version","target_commitish":"$branch","prerelease":${branch == "beta"},"html_url":"https://github.com/timstephens24/felzy/releases/tag/v$version","assets":[{"name":"$name","size":$size,"digest":"$hash","browser_download_url":"https://github.com/timstephens24/felzy/releases/download/v$version/$name"}]}"""

    @Test fun rejectsOtherPackagesSignaturesVersionsAndDowngrades() {
        val installed = AndroidApkIdentity("com.timstephens24.felzy.dev", "1.0.0-beta.1", 1201, setOf("own-certificate"))
        val valid = installed.copy(versionName = "1.0.0-beta.2", versionCode = 1202)
        verifyAndroidApkIdentity(installed, valid, "1.0.0-beta.2")
        for (invalid in listOf(valid.copy(packageName = "com.timstephens24.felzy"), valid.copy(signers = setOf("other-certificate")),
            valid.copy(signers = emptySet()), valid.copy(versionName = "1.0.0-beta.3"), valid.copy(versionCode = 1201))) {
            assertFailsWith<IllegalStateException> { verifyAndroidApkIdentity(installed, invalid, "1.0.0-beta.2") }
        }
    }

    @Test fun betaDoesNotOfferStableOrWrongArchitecture() {
        assertNull(androidApkRelease("[${release(branch = "fire-cube-native-fel", version = "9.0.0")}]", "armeabi-v7a", true, "1.0.0-beta.1"))
        assertNull(androidApkRelease("[${release(abi = "arm64-v8a")}]", "armeabi-v7a", true, "1.0.0-beta.1"))
        assertNull(androidApkRelease("[${release()}]", "armeabi-v7a", false, "0.4.2"))
    }

    @Test fun selectsVersionedPlatformApkAndNewestBetaNumerically() {
        val found = assertNotNull(androidApkRelease("[${release()},${release(version = "1.0.0-beta.10")}]", "armeabi-v7a", true, "1.0.0-beta.1"))
        assertEquals("1.0.0-beta.10", found.version)
        assertEquals(digest, found.sha256)
        assertEquals("Felzy-android-armeabi-v7a-1.0.0-beta.10.apk", found.name)
        assertNotNull(androidApkRelease("[${release(abi = "arm64-v8a")}]", "arm64-v8a", true, "1.0.0-beta.1"))
    }

    @Test fun betaTagsWorkWhenGithubTargetsACommitInsteadOfABranch() {
        assertNotNull(androidApkRelease("[${release(branch = "abcdef123456")}]", "armeabi-v7a", true, "1.0.0-beta.1"))
    }

    @Test fun rejectsMissingDigestOversizedAndWronglyNamedApks() {
        for (value in listOf(release(hash = ""), release(size = MAX_ANDROID_APK_BYTES + 1), release(name = "Felzy-1.0.0.apk"))) {
            assertNull(androidApkRelease("[$value]", "armeabi-v7a", true, "1.0.0-beta.1"))
        }
    }

    @Test fun checksumsMustNameTheExactAsset() {
        assertEquals(digest, androidApkChecksum("$digest  Felzy.apk", "Felzy.apk"))
        assertEquals(digest, androidApkChecksum("$digest *Felzy.apk", "Felzy.apk"))
        assertNull(androidApkChecksum("$digest  Other.apk", "Felzy.apk"))
        assertNull(androidApkChecksum("$digest  Felzy.apk\n$digest  Felzy.apk", "Felzy.apk"))
    }

    @Test fun handlesBetaAndFinalVersionsWithoutDowngrades() {
        assertTrue(androidVersionIsNewer("1.0.0-beta.10", "1.0.0-beta.2"))
        assertTrue(androidVersionIsNewer("1.0.0", "1.0.0-beta.10"))
        assertFalse(androidVersionIsNewer("1.0.0-beta.10", "1.0.0"))
        assertFalse(androidVersionIsNewer("0.4.2", "3.0.0"))
        assertFalse(androidVersionIsNewer("1.0.0+new", "1.0.0+old"))
    }
}
