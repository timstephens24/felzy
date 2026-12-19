package com.timstephens24.felzy.presentation.home

import kotlinx.coroutines.flow.StateFlow

/** The renderer sees projected cards and submits stable IDs. The store owns lookups and playback policy. */
interface HomeScreenModel {
    val state: StateFlow<HomeUiState>
    val refreshing: StateFlow<Boolean>
    fun focus(cardId: String)
    fun open(hubId: String, cardId: String)
    fun menu(hubId: String, cardId: String)
    fun openHub(hubId: String)
    fun openLibrary(globalKey: String)
    fun retry()
    fun refresh()
    fun messageShown()
}
