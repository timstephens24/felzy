package com.timstephens24.felzy.presentation.detail

import com.timstephens24.felzy.format.DateLength
import com.timstephens24.felzy.format.formatDate
import com.timstephens24.felzy.format.formatDurationTextual
import com.timstephens24.felzy.model.MediaItem
import com.timstephens24.felzy.model.MediaKind
import com.timstephens24.felzy.model.formatContentRating

/** The same ordered facts in the detail header and Home spotlight. */
internal fun detailMetadataParts(item: MediaItem): List<String> = listOfNotNull(
    if (item.kind == MediaKind.EPISODE && item.parentIndex != null && item.index != null) "S${item.parentIndex} E${item.index}" else null,
    if (item.kind == MediaKind.EPISODE) item.originallyAvailableAt?.let { formatDate(it, DateLength.MEDIUM) } else item.year?.toString(),
    formatContentRating(item.contentRating).takeIf { it.isNotEmpty() },
    item.durationMs?.takeIf { it > 0 && item.kind != MediaKind.SHOW }?.let(::formatDurationTextual),
)
