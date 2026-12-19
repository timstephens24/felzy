package com.timstephens24.felzy.app

import com.timstephens24.felzy.model.MediaItem

/** Continue Watching as the system's shelves take it ([AppSession.continueWatching]): [items] of profile [profileId]. */
data class ContinueWatchingShelf(val profileId: String, val items: List<MediaItem>)
