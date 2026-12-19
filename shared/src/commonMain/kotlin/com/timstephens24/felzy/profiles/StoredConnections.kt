package com.timstephens24.felzy.profiles

import com.timstephens24.felzy.backend.Connection
import com.timstephens24.felzy.data.connections.StoredConnection
import com.timstephens24.felzy.jellyfin.JellyfinConnection
import com.timstephens24.felzy.model.BackendKind
import com.timstephens24.felzy.plex.tv.PlexAccountConnection

/** The Plex account this row stores, or null for a Jellyfin/Emby row. */
fun StoredConnection.plexAccount(): PlexAccountConnection? =
    if (kind == BackendKind.PLEX) PlexAccountConnection.fromConfigJson(id, config, createdAt, lastAuthenticatedAt) else null

/** The Jellyfin/Emby user this row stores (its dialect from the row's kind), or null for a Plex row. */
fun StoredConnection.mediaBrowser(): JellyfinConnection? =
    kind.dialect?.let { JellyfinConnection.fromConfigJson(id, config, createdAt, lastAuthenticatedAt, it) }

/** [this] as a row to store. */
fun Connection.stored(): StoredConnection = StoredConnection(id, kind, toConfigJson(), createdAt, lastAuthenticatedAt)
