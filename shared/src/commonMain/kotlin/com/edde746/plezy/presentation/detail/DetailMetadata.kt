package com.edde746.plezy.presentation.detail

import com.edde746.plezy.format.DateLength
import com.edde746.plezy.format.formatDate
import com.edde746.plezy.format.formatDurationTextual
import com.edde746.plezy.model.MediaItem
import com.edde746.plezy.model.MediaKind
import com.edde746.plezy.model.formatContentRating

/** The same ordered facts in the detail header and Home spotlight. */
internal fun detailMetadataParts(item: MediaItem): List<String> = listOfNotNull(
    if (item.kind == MediaKind.EPISODE && item.parentIndex != null && item.index != null) "S${item.parentIndex} E${item.index}" else null,
    if (item.kind == MediaKind.EPISODE) item.originallyAvailableAt?.let { formatDate(it, DateLength.MEDIUM) } else item.year?.toString(),
    formatContentRating(item.contentRating).takeIf { it.isNotEmpty() },
    item.durationMs?.takeIf { it > 0 && item.kind != MediaKind.SHOW }?.let(::formatDurationTextual),
)
