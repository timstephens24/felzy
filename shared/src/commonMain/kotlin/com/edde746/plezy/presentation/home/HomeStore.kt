package com.edde746.plezy.presentation.home

import com.edde746.plezy.backend.MediaBackend
import com.edde746.plezy.log.Log
import com.edde746.plezy.model.MediaHub
import com.edde746.plezy.model.MediaItem
import com.edde746.plezy.model.ServerId
import com.edde746.plezy.presentation.browse.CardOptions
import com.edde746.plezy.presentation.browse.HubUi
import com.edde746.plezy.presentation.browse.MenuPlace
import com.edde746.plezy.presentation.browse.LoadState
import com.edde746.plezy.presentation.browse.MediaActions
import com.edde746.plezy.presentation.browse.MediaCardUi
import com.edde746.plezy.presentation.detail.detailMetadataParts
import com.edde746.plezy.presentation.detail.mediaQualityLabels
import com.edde746.plezy.model.MediaVersion
import com.edde746.plezy.model.BackendKind
import com.edde746.plezy.presentation.layout.CardShape
import com.edde746.plezy.presentation.browse.isMixedHub
import com.edde746.plezy.presentation.browse.toCardUi
import com.edde746.plezy.presentation.browse.toHubUi
import com.edde746.plezy.presentation.layout.hubShape
import com.edde746.plezy.presentation.navigation.PlezyNavigator
import com.edde746.plezy.presentation.navigation.Route
import com.edde746.plezy.presentation.navigation.TopLevelDestination
import com.edde746.plezy.servers.WatchStateStore
import com.edde746.plezy.strings.T
import com.edde746.plezy.model.EpisodePosterMode
import com.edde746.plezy.model.MediaRatingSource
import com.edde746.plezy.model.MediaKind
import com.edde746.plezy.trackers.ratings.withCommunityRatings
import kotlinx.coroutines.Job
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch

/**
 * Home as the UIs draw it ([HomeStore]).
 *
 * @param load LOADING while Continue Watching is on its way and nothing shows (a spinner), ERROR when the first load
 *   failed (with [error] and Retry), EMPTY when both halves loaded nothing.
 * @param continueWatching Continue Watching's row (Home's first shelf), null while empty.
 * @param hubsLoading the hubs are on their way with none shown: loading shelves.
 * @param message a one-off message to show (a failed Refresh), until [HomeStore.messageShown].
 * @param libraries the visible libraries' shortcuts, after Home's own in its chip row ([libraryShortcuts]).
 * @param loadingShape the shape Continue Watching's loading shelf takes: its cards' usual shape under the card
 *   settings (wide with episode thumbnails), so the row keeps its height as the cards arrive.
 * @param shortcutsSettled the chip row is whole ([shortcutsSettled]): the profile's servers have bound, each online one
 *   has answered for its libraries and said whether it has Live TV, so the row shows at once rather than change in steps.
 */
data class HomeUiState(
    val load: LoadState,
    val continueWatching: HubUi?,
    val hubs: List<HubUi>,
    val hubsLoading: Boolean,
    val error: String?,
    val message: String? = null,
    val libraries: List<LibraryShortcutUi> = emptyList(),
    val loadingShape: CardShape = CardShape.POSTER,
    val shortcutsSettled: Boolean = true,
    val sections: HomeSections = HomeSections(),
) {
    val editableRows: List<HubUi> get() = sections.ordered(listOfNotNull(continueWatching) + hubs)
    val rows: List<HubUi> get() = editableRows.filterNot { it.id in sections.hidden }
}

/**
 * Home's screen state over the active profile's [DiscoverStore] ([discover] follows profile switches): the rows as
 * cards under the card settings ([cardOptions]), the server's name after a hub's title when [showServerName] is on or
 * the hubs come from several servers, and what the screen does: open a card ([open], Continue Watching's play
 * directly), View all ([openHub]), Refresh ([refresh], a failure as [HomeUiState.message], [refreshing] until it ends),
 * the card's menu ([menu]), a library's shortcut ([openLibrary], as the sidebar's library rows: [selectLibrary]).
 * Main thread only.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class HomeStore(
    private val discover: StateFlow<DiscoverStore>,
    private val clients: (ServerId) -> MediaBackend?,
    cardOptions: StateFlow<CardOptions>,
    showServerName: StateFlow<Boolean>,
    watchState: WatchStateStore?,
    private val actions: MediaActions,
    private val navigator: PlezyNavigator,
    libraries: Flow<List<LibraryShortcutUi>>,
    shortcutsSettled: Flow<Boolean>,
    private val selectLibrary: (globalKey: String) -> Unit,
    private val scope: CoroutineScope,
    private val communityRatings: ((MediaItem, MediaBackend) -> Flow<List<MediaRatingSource>>)? = null,
    preferHighestQuality: Flow<Boolean> = flowOf(true),
    sections: Flow<HomeSections> = flowOf(HomeSections()),
) {
    private val data: Flow<DiscoverState> = discover.flatMapLatest { store ->
        store.state.flatMapLatest { state ->
            // Continue Watching's and the hubs' progress and watched marks follow the watch-state overlay between fetches.
            watchState?.freshWatchState(state.onDeck + state.hubs.flatMap { it.items })?.map(state::withItems) ?: flowOf(state)
        }
    }
    private val mutableMessage = MutableStateFlow<String?>(null)
    private val mutableRefreshing = MutableStateFlow(false)
    private val focusedRatings = MutableStateFlow<Pair<String, List<MediaRatingSource>>?>(null)
    private val focusedMedia = MutableStateFlow<Pair<String, MediaItem>?>(null)
    private val focusedInfo = combine(focusedRatings, focusedMedia, preferHighestQuality) { ratings, media, highest -> Triple(ratings, media, highest) }
    private var ratingsJob: Job? = null
    private var focusedId: String? = null

    fun clearFocus() {
        ratingsJob?.cancel()
        focusedId = null
        focusedRatings.value = null
        focusedMedia.value = null
    }

    /** Load details only for the highlighted title, with the same community sources as Details. */
    fun focus(cardId: String) {
        if (focusedId == cardId) return
        focusedId = cardId
        ratingsJob?.cancel()
        focusedRatings.value = null
        focusedMedia.value = null
        val item = item(cardId) ?: return
        val backend = client(item) ?: return
        ratingsJob = scope.launch {
            delay(250) // Moving quickly through a shelf should not fetch every title.
            try {
                val titleId = when (item.kind) {
                    MediaKind.EPISODE -> item.grandparentId ?: item.id
                    MediaKind.SEASON -> item.seasonShowId ?: item.id
                    else -> item.id
                }
                val detail = backend.fetchItem(titleId) ?: item
                val playable = if (titleId == item.id) detail else try {
                    backend.fetchItem(item.id) ?: item
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    item // Episode metadata failure must not discard the show's available ratings.
                }
                focusedMedia.value = cardId to playable
                val own = withCommunityRatings(item.ratings.orEmpty(), detail.ratings.orEmpty())
                focusedRatings.value = cardId to own
                communityRatings?.invoke(detail, backend)?.collect { community ->
                    focusedRatings.value = cardId to withCommunityRatings(own, community)
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                Log.i(TAG) { "Home ratings unavailable: ${error.message}" }
            }
        }
    }

    /** The most recent [refresh] is still running; the rows keep showing meanwhile. */
    val refreshing: StateFlow<Boolean> = mutableRefreshing.asStateFlow()

    /** Bumped by every [refresh]; only the latest one ends [refreshing]. */
    private var refreshes = 0

    // A focus or ratings change should not rebuild the artwork for every shelf.
    private val rows = combine(data, cardOptions, showServerName) { data, options, serverName ->
        val items = if (options.compact) emptyMap() else
            (data.onDeck + data.hubs.flatMap { it.items }).associateBy { it.globalKey }
        Triple(uiState(data, options, serverName), options, items)
    }

    val state: StateFlow<HomeUiState> = combine(
        rows,
        mutableMessage,
        combine(libraries, shortcutsSettled, focusedInfo, sections) { libraries, settled, focus, sections ->
            Triple(libraries, settled, focus to sections)
        },
    ) { (base, options, items), message, (shortcuts, settled, focusAndSections) ->
        val (focus, sections) = focusAndSections
        val (ratings, focused, highest) = focus
        val spotlight = focused?.takeIf { options.compact }?.let { (id, media) ->
            val full = media.toCardUi(client(media), options.copy(compact = false)).withPlaybackVersion(media, highest)
            id to full.copy(spotlightRatings = ratings?.takeIf { it.first == id }?.second ?: full.spotlightRatings)
        }
        fun enrich(hub: HubUi): HubUi {
            if (options.compact) {
                if (spotlight == null || hub.items.none { it.id == spotlight.first }) return hub
                val full = spotlight.second
                return hub.copy(items = hub.items.map { card ->
                    if (card.id != spotlight.first) card else card.copy(
                        backdrops = full.backdrops, logo = full.logo, summary = full.summary,
                        metadata = full.metadata, spotlightMetadata = full.spotlightMetadata,
                        spotlightRatings = full.spotlightRatings,
                    )
                })
            }
            return hub.copy(items = hub.items.map { card ->
                val media = focused?.takeIf { it.first == card.id }?.second ?: items[card.id]
                val versioned = media?.let { card.withPlaybackVersion(it, highest) } ?: card
                if (card.id == ratings?.first) versioned.copy(spotlightRatings = ratings.second) else versioned
            })
        }
        base.copy(continueWatching = base.continueWatching?.let(::enrich), hubs = base.hubs.map(::enrich),
            message = message, libraries = shortcuts, shortcutsSettled = settled, sections = sections)
    }.stateIn(scope, SharingStarted.Eagerly, uiState(DiscoverState(), cardOptions.value, showServerName.value).copy(shortcutsSettled = false))

    init {
        scope.launch { discover.drop(1).collect {
            clearFocus()
        } }
        // Home in view again (its tab, the player or a screen over it closing), or picked again while it shows: stale
        // hubs reload, else Continue Watching takes what was played.
        scope.launch { navigator.covered(Route.Home).filter { !it }.collect { discover.value.onShown() } }
        scope.launch { navigator.reselected.filter { it == TopLevelDestination.HOME }.collect { discover.value.onShown() } }
    }

    /** The item behind the card [cardId] (its global key). */
    fun item(cardId: String): MediaItem? {
        val current = discover.value.state.value
        return current.onDeck.firstOrNull { it.globalKey == cardId } ?: current.hubs.firstNotNullOfOrNull { hub -> hub.items.firstOrNull { it.globalKey == cardId } }
    }

    /** Opens the card [cardId] of the row [hubId]; Continue Watching's play directly. */
    fun open(hubId: String, cardId: String) {
        val item = item(cardId) ?: return
        actions.open(item, playDirectly = hubId == CONTINUE_WATCHING_ID)
    }

    /** Opens the row [hubId]'s View all. */
    fun openHub(hubId: String) {
        val hub = state.value.rows.firstOrNull { it.id == hubId } ?: return
        navigator.navigate(Route.HubDetail(hubId, hub.title))
    }

    /** Opens the menu of the card [cardId] of the row [hubId] ([MediaActions.menu]). */
    fun menu(hubId: String, cardId: String) {
        val item = item(cardId) ?: return
        actions.menu.open(item, MenuPlace(continueWatching = hubId == CONTINUE_WATCHING_ID))
    }

    /** Opens the library [globalKey] in Libraries, as the sidebar's row of it does. */
    fun openLibrary(globalKey: String) {
        if (state.value.libraries.none { it.globalKey == globalKey }) return
        selectLibrary(globalKey)
    }

    /** Loads again after an error. */
    fun retry() {
        discover.value.load()
    }

    /** The toolbar's Refresh: everything again; a pass that reached no server says so ([message]). */
    fun refresh() {
        val ticket = ++refreshes
        mutableRefreshing.value = true
        scope.launch {
            try {
                val outcome = discover.value.refreshNow()
                if (outcome == DiscoverRefreshOutcome.FAILED) mutableMessage.value = T.errors.unableToLoad(T.discover.title)
                if (outcome == DiscoverRefreshOutcome.DEGRADED) Log.i(TAG) { "Refresh reached only some servers" }
            } finally {
                if (ticket == refreshes) mutableRefreshing.value = false
            }
        }
    }

    fun messageShown() {
        mutableMessage.value = null
    }

    private fun uiState(data: DiscoverState, options: CardOptions, showServerName: Boolean): HomeUiState {
        val continueWatching = continueWatchingRow(data.onDeck, data.hasMoreContinueWatching, options)
        val spansServers = data.hubs.mapNotNull { it.serverId }.toSet().size > 1
        val hubs = data.hubs.map { hub ->
            val ui = hub.toHubUi(hub.serverId?.let { ServerId.tryParse(it) }?.let(clients), options)
            if ((showServerName || spansServers) && hub.serverName != null) ui.copy(serverName = hub.serverName) else ui
        }.filter { it.items.isNotEmpty() }
        val nothing = data.onDeck.isEmpty() && data.hubs.isEmpty()
        val load = when {
            data.onDeckLoad == DiscoverLoad.ERROR -> LoadState.ERROR
            data.isLoading && nothing -> LoadState.LOADING
            !data.isLoading && !data.areHubsLoading && nothing -> LoadState.EMPTY
            else -> LoadState.CONTENT
        }
        return HomeUiState(
            load = load,
            continueWatching = continueWatching,
            hubs = hubs,
            hubsLoading = data.areHubsLoading && hubs.isEmpty(),
            error = if (load == LoadState.ERROR) T.errors.unableToLoad(T.discover.title) else null,
            loadingShape = if (options.episodePosterMode == EpisodePosterMode.EPISODE_THUMBNAIL) CardShape.WIDE else CardShape.POSTER,
        )
    }

    private fun continueWatchingRow(onDeck: List<MediaItem>, more: Boolean, options: CardOptions): HubUi? {
        if (onDeck.isEmpty()) return null
        val mixed = options.copy(mixedHub = isMixedHub(onDeck, options.episodePosterMode))
        val cards = onDeck.map { it.toCardUi(client(it), mixed) }
        return HubUi(
            id = CONTINUE_WATCHING_ID,
            title = T.discover.continueWatching,
            items = cards,
            shape = hubShape(cards.map { it.shape }, options.episodePosterMode == EpisodePosterMode.EPISODE_THUMBNAIL),
            more = more,
            continueWatching = true,
        )
    }

    private fun client(item: MediaItem): MediaBackend? = ServerId.tryParse(item.serverId)?.let(clients)

    companion object {
        /** Continue Watching's row id: its View all route and focus memory. */
        const val CONTINUE_WATCHING_ID = "continue_watching"

        private const val TAG = "Home"

        /** Continue Watching as a hub ([HubDetailStore]'s preview): mixed kinds, more when the row had more. */
        fun continueWatchingHub(onDeck: List<MediaItem>, more: Boolean): MediaHub = MediaHub(
            id = CONTINUE_WATCHING_ID,
            title = T.discover.continueWatching,
            type = "mixed",
            items = onDeck,
            identifier = "_continue_watching_",
            size = onDeck.size + if (more) 1 else 0,
            more = more,
        )
    }
}

/** This state with [items] in its rows' places: Continue Watching's first, then each hub's in turn. */
private fun DiscoverState.withItems(items: List<MediaItem>): DiscoverState {
    var start = onDeck.size
    return copy(
        onDeck = items.subList(0, start),
        hubs = hubs.map { hub -> hub.copy(items = items.subList(start, start + hub.items.size)).also { start += hub.items.size } },
    )
}

/** Badges and spotlight facts use the same version ranking as playback, never the server's first Media entry. */
internal fun MediaCardUi.withPlaybackVersion(item: MediaItem, highest: Boolean): MediaCardUi {
    val versions = item.mediaVersions.orEmpty()
    val index = (if (highest) MediaVersion.highestQualityIndex(versions) else MediaVersion.lowestQualityIndex(versions)) ?: 0
    val quality = mediaQualityLabels(item, index)
    return copy(
        spotlightMetadata = detailMetadataParts(item) + listOfNotNull(item.editionTitle?.takeIf { item.backend == BackendKind.PLEX && it.isNotBlank() }) + quality + item.genres.orEmpty().take(3),
        qualityLabels = if (qualityLabels.isEmpty()) emptyList() else quality,
    )
}
