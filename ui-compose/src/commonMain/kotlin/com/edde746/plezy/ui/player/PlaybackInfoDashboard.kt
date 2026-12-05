package com.edde746.plezy.ui.player

import com.edde746.plezy.presentation.player.InfoRow
import com.edde746.plezy.presentation.player.InfoSection
import com.edde746.plezy.presentation.player.InfoSectionId
import com.edde746.plezy.strings.T

/** TV diagnostics retain fixed columns while live measurements change. */
internal fun playbackInfoDashboard(sections: List<InfoSection>): List<List<InfoSection>> {
    val t = T.player.info
    fun rows(id: InfoSectionId) = sections.firstOrNull { it.id == id }?.rows.orEmpty()
    fun pick(id: InfoSectionId, vararg labels: String) = rows(id).filter { it.label in labels }
    fun section(id: InfoSectionId, title: String, rows: List<InfoRow>) =
        rows.takeIf { it.isNotEmpty() }?.let { InfoSection(id, title, it) }
    val sourceLabels = setOf(t.dynamicRange, t.dvProfileLevel)
    val processingLabels = setOf(t.dvPath, t.nativeBackend, t.bitrate)
    val video = rows(InfoSectionId.VIDEO).filterNot { it.label in sourceLabels || it.label in processingLabels }
        .map { if (it.label == t.output) it.copy(label = t.display, value = it.value.split(" · ").take(2).joinToString(" · ")) else it }
        .sortedBy { if (it.label == t.display) 0 else 1 }
    val processing = pick(InfoSectionId.APP, t.playMethod) +
        pick(InfoSectionId.VIDEO, t.dvPath, t.nativeBackend, t.bitrate).map {
            it.copy(label = when (it.label) { t.dvPath -> t.nativePipeline; t.bitrate -> t.sourceVideo; else -> it.label })
        } + pick(InfoSectionId.STREAM, t.position)
    val system = pick(InfoSectionId.APP, t.appCpu, t.appHeap, t.systemRam) +
        pick(InfoSectionId.BUFFER, t.cache) + pick(InfoSectionId.PERFORMANCE, t.droppedFrames) +
        pick(InfoSectionId.BUFFER, t.downloadSpeed)
    val systemRows = system.map { it.copy(label = when (it.label) {
        t.appCpu -> t.dashboardCpu; t.appHeap -> t.dashboardHeap; t.systemRam -> t.dashboardRam
        t.cache -> t.buffered; t.downloadSpeed -> t.lastTransferRate; else -> it.label
    }) }
    val color = rows(InfoSectionId.COLOR).filterNot { it.label == t.pixelFormat && rows(InfoSectionId.COLOR).any { row -> row.label == t.bitDepthLabel } }
        .map { if (it.label == t.pixelFormat) it.copy(label = t.bitDepthLabel, value = it.value.substringBefore(" · ")) else it }
    val source = pick(InfoSectionId.VIDEO, t.dynamicRange, t.dvProfileLevel) + color +
        pick(InfoSectionId.AUDIO, t.track).map { it.copy(label = t.audioFormat) }
    val audioStream = pick(InfoSectionId.AUDIO, t.codec, t.channels, t.sampleRate).joinToString(" · ") { it.value }
    val audio = listOfNotNull(audioStream.takeIf { it.isNotBlank() }?.let { InfoRow(t.stream, it, freeText = true) }) +
        pick(InfoSectionId.AUDIO, t.language, t.output, t.rendering).map { if (it.label == t.output) it.copy(label = t.audioSink) else it }
    return listOf(
        listOfNotNull(section(InfoSectionId.VIDEO, t.video, video), section(InfoSectionId.STREAM, t.processing, processing)),
        listOfNotNull(section(InfoSectionId.APP, t.system, systemRows), section(InfoSectionId.AUDIO, t.audio, audio)),
        listOfNotNull(section(InfoSectionId.COLOR, t.sourceMetadata, source), sections.firstOrNull { it.id == InfoSectionId.HDR }),
    )
}
