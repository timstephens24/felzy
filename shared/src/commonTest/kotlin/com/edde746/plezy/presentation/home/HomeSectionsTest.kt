package com.edde746.plezy.presentation.home

import com.edde746.plezy.presentation.browse.HubUi
import com.edde746.plezy.presentation.browse.LoadState
import com.edde746.plezy.presentation.layout.CardShape
import kotlin.test.Test
import kotlin.test.assertEquals

class HomeSectionsTest {
    @Test
    fun hidingAndMovingRowsKeepsTheEditorComplete() {
        val resume = HubUi("resume", "Continue Watching", emptyList(), CardShape.POSTER, continueWatching = true)
        val movies = HubUi("movies", "Movies", emptyList(), CardShape.POSTER)
        val shows = HubUi("shows", "Shows", emptyList(), CardShape.POSTER)
        val initial = HomeUiState(LoadState.CONTENT, resume, listOf(movies, shows), false, null)
        val prefs = initial.sections.move(initial.rows, shows.id, -1)
            .move(initial.rows, shows.id, -1).toggle(resume.id)
        val edited = initial.copy(sections = prefs)

        assertEquals(listOf(shows, movies), edited.rows)
        assertEquals(listOf(shows, resume, movies), edited.editableRows)
        assertEquals(listOf(shows, resume, movies), edited.copy(sections = prefs.toggle(resume.id)).rows)
    }
}
