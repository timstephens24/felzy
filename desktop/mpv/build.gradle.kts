// Resolve desktop native libraries for license verification.
plugins { id("felzy.mpv-artifacts") }

val mpvGroup = if (System.getProperty("os.name").startsWith("Windows")) "windows" else "linux"
val mpvVariant = when (val arch = System.getProperty("os.arch")) {
    "amd64", "x86_64" -> "x86_64"
    "aarch64", "arm64" -> "aarch64"
    else -> throw GradleException("No libmpv artifact for os.arch=$arch")
}
mpvArtifacts { group.set(mpvGroup) }
val fetchNatives = "fetchMpv" + mpvVariant.split('_').joinToString("") { it.replaceFirstChar(Char::uppercase) }
val mpvDir = layout.buildDirectory.dir("mpv/$mpvVariant")

val mpvNatives = configurations.consumable("mpvNatives") {
    attributes { attribute(Usage.USAGE_ATTRIBUTE, objects.named("felzy-mpv-natives")) }
}
artifacts.add(mpvNatives.name, mpvDir) { builtBy(fetchNatives) }
