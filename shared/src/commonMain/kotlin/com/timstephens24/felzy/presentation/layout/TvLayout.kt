package com.timstephens24.felzy.presentation.layout

/** TV layouts scale with the screen's height ([scale]): 1 at 1080 points, within 0.85–1.35. */
object TvScale {
    fun of(height: Double): Double = (height / 1080).coerceIn(0.85, 1.35)
}

/**
 * The shape a hub row's cards share: square when every item is square; wide when it has wide items and either no tall
 * ones or [episodeThumbnails] (episodes as thumbnails); a poster otherwise. An empty row is a poster row.
 */
fun hubShape(items: List<CardShape>, episodeThumbnails: Boolean): CardShape {
    if (items.isNotEmpty() && items.all { it == CardShape.SQUARE }) return CardShape.SQUARE
    val wide = items.any { it == CardShape.WIDE }
    val tall = items.any { it != CardShape.WIDE }
    return if (wide && (!tall || episodeThumbnails)) CardShape.WIDE else CardShape.POSTER
}
