package com.timstephens24.felzy.presentation.detail

import kotlinx.coroutines.flow.StateFlow

/** Details resolves playback and episode selection through the same session as Home. */
interface DetailScreenModel {
    val state: StateFlow<MediaDetailUiState>
    fun retry()
    fun selectSeason(index: Int)
    fun loadMoreEpisodes()
    fun play()
    fun playFromStart()
    fun playEpisode(episodeId: String)
    fun playTrailer()
}
