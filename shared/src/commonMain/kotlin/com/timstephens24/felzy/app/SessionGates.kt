package com.timstephens24.felzy.app

import kotlin.time.Duration
import kotlin.time.Duration.Companion.minutes
import kotlin.time.TimeMark
import kotlin.time.TimeSource

/**
 * What a return to the foreground asks of the app ([AppGraph.foreground]: the platform reports a real backgrounding
 * only, never a system overlay over the app, so an overlay never counts).
 *
 * - [staleRefresh]: the app was in the background at least [staleAfter] (counted from the first time it went, however
 *   often it went again meanwhile): the content tabs load again, since a TV launcher resumes the resident process hours
 *   later instead of starting it.
 *
 * The cold start's first foreground is no return ([resumed] is null).
 */
internal class ResumeGate(private val timeSource: TimeSource = TimeSource.Monotonic, private val staleAfter: Duration = STALE_AFTER) {
    private var backgroundedAt: TimeMark? = null

    /** What the last [resumed] found. */
    data class Resume(val staleRefresh: Boolean)

    /**
     * The app went to the background; the earliest time is kept until the next [resumed].
     */
    fun backgrounded() {
        if (backgroundedAt == null) backgroundedAt = timeSource.markNow()
    }

    /** The app came back to the foreground: what to do, once per backgrounding; null when it wasn't in the background. */
    fun resumed(): Resume? {
        val at = backgroundedAt ?: return null
        backgroundedAt = null
        return Resume(staleRefresh = at.elapsedNow() >= staleAfter)
    }

    companion object {
        /** How long in the background makes the shown content stale. */
        val STALE_AFTER: Duration = 5.minutes
    }
}

/**
 * Whether a bind settling invalidates the screens: a rebind of the profile already bound settling (a borrowed or
 * removed connection rebinds it). The start's bind and the first bind after a switch don't: the screens were made for
 * them ([AppSession.profileSession]). Feed it every (active id, binding) change.
 */
internal class RebindSettles {
    private var settledId: String? = null
    private var wasBinding = false

    /** The active profile is [id] and [binding]; true when this settles a rebind of the profile bound before. */
    fun onState(id: String?, binding: Boolean): Boolean {
        val settled = wasBinding && !binding
        wasBinding = binding
        if (!settled) return false
        val rebind = id != null && id == settledId
        settledId = id
        return rebind
    }
}
