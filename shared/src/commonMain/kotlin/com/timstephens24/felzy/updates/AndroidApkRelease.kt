package com.timstephens24.felzy.updates

import kotlinx.serialization.json.*

/** A release asset for this Android process, before downloading its bytes. */
data class AndroidApkRelease(
    val version: String,
    val url: String,
    val name: String,
    val size: Long,
    val sha256: String?,
    val checksumsUrl: String?,
    val notesUrl: String?,
)

/** Beta installs only accept releases explicitly targeting beta, never stable APKs. */
fun androidApkRelease(json: String, abi: String, beta: Boolean, currentVersion: String): AndroidApkRelease? {
    require(abi in setOf("armeabi-v7a", "arm64-v8a", "x86_64")) { "Unsupported Android architecture: $abi" }
    val releases = Json.parseToJsonElement(json).jsonArray
    val candidates = releases.mapNotNull { element ->
        val release = element.jsonObject
        if (release["draft"]?.jsonPrimitive?.booleanOrNull == true) return@mapNotNull null
        val version = release["tag_name"]?.jsonPrimitive?.contentOrNull?.removePrefix("v") ?: return@mapNotNull null
        val onBeta = release["target_commitish"]?.jsonPrimitive?.contentOrNull == "beta" ||
            version.substringAfter('-', "").substringBefore('.') == "beta"
        if (onBeta != beta || !beta && release["prerelease"]?.jsonPrimitive?.booleanOrNull == true) return@mapNotNull null
        if (!androidVersionIsNewer(version, currentVersion)) return@mapNotNull null
        val assets = release["assets"]?.jsonArray.orEmpty().map { it.jsonObject }
        val expectedName = "Felzy-android-$abi-$version.apk"
        val asset = assets.firstOrNull { it["name"]?.jsonPrimitive?.contentOrNull == expectedName } ?: return@mapNotNull null
        val url = asset["browser_download_url"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null
        if (!isFelzyReleaseAssetUrl(url)) return@mapNotNull null
        val size = asset["size"]?.jsonPrimitive?.longOrNull ?: return@mapNotNull null
        if (size !in 1..MAX_ANDROID_APK_BYTES) return@mapNotNull null
        val digest = asset["digest"]?.jsonPrimitive?.contentOrNull?.removePrefix("sha256:")?.takeIf { it.matches(Regex("[a-fA-F0-9]{64}")) }
        val sums = assets.firstOrNull { it["name"]?.jsonPrimitive?.contentOrNull == "SHA256SUMS" }
            ?.get("browser_download_url")?.jsonPrimitive?.contentOrNull?.takeIf(::isFelzyReleaseAssetUrl)
        if (digest == null && sums == null) return@mapNotNull null
        AndroidApkRelease(version, url, expectedName, size, digest?.lowercase(), sums,
            release["html_url"]?.jsonPrimitive?.contentOrNull?.takeIf { it.startsWith("https://github.com/timstephens24/felzy/releases/") })
    }
    return candidates.reduceOrNull { best, next -> if (androidVersionIsNewer(next.version, best.version)) next else best }
}

const val MAX_ANDROID_APK_BYTES: Long = 1024L * 1024 * 1024
fun isFelzyReleaseAssetUrl(url: String): Boolean = url.startsWith("https://github.com/timstephens24/felzy/releases/download/")

/** A SHA256SUMS entry must name the exact asset, not a similarly named APK. */
fun androidApkChecksum(text: String, assetName: String): String? = text.lineSequence().mapNotNull { line ->
    val match = Regex("^([a-fA-F0-9]{64})\\s+\\*?(.+)$").matchEntire(line.trim()) ?: return@mapNotNull null
    match.groupValues[1].lowercase().takeIf { match.groupValues[2] == assetName }
}.singleOrNull()

/** SemVer order, including beta.2 before beta.10 and a final release after its beta. */
fun androidVersionIsNewer(candidate: String, current: String): Boolean {
    fun parse(value: String): Pair<List<Int>, List<String>>? {
        val parts = value.substringBefore('+').split('-', limit = 2)
        val numbers = parts[0].split('.').map { it.toIntOrNull() ?: return null }
        if (numbers.size != 3) return null
        return numbers to (parts.getOrNull(1)?.split('.') ?: emptyList())
    }
    val (a, ap) = parse(candidate) ?: return false
    val (b, bp) = parse(current) ?: return false
    for (i in a.indices) if (a[i] != b[i]) return a[i] > b[i]
    if (ap.isEmpty() || bp.isEmpty()) return ap.isEmpty() && bp.isNotEmpty()
    for (i in 0 until minOf(ap.size, bp.size)) {
        val x = ap[i]; val y = bp[i]
        if (x == y) continue
        val xn = x.toIntOrNull(); val yn = y.toIntOrNull()
        return when {
            xn != null && yn != null -> xn > yn
            xn != null -> false
            yn != null -> true
            else -> x > y
        }
    }
    return ap.size > bp.size
}


/** Facts read from Android's installed package and its parsed APK archive. */
data class AndroidApkIdentity(val packageName: String, val versionName: String, val versionCode: Long, val signers: Set<String>)

fun verifyAndroidApkIdentity(installed: AndroidApkIdentity, archive: AndroidApkIdentity, expectedVersion: String) {
    check(archive.packageName == installed.packageName && archive.versionName == expectedVersion) { "Update package or version does not match this Felzy install" }
    check(installed.signers.isNotEmpty() && archive.signers == installed.signers) { "Update signing certificate does not match" }
    check(archive.versionCode > installed.versionCode) { "Update version code must be newer than the installed build" }
}
