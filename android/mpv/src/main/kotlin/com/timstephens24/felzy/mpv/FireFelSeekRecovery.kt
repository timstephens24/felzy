package com.timstephens24.felzy.mpv

/** Executor-confined stop -> fresh Surface -> reload gate. Repeated remote presses keep only the latest target. */
internal class FireFelSeekRecovery<T> {
    private var generation = 0L
    private var waitingForStop = false
    private var waitingForSurface = false
    private var pending: T? = null

    /** True only when the caller needs to issue stop. */
    fun request(value: T): Boolean {
        pending = value
        if (waitingForStop || waitingForSurface) return false
        generation++
        waitingForStop = true
        return true
    }

    fun stopped(): Long? {
        if (!waitingForStop) return null
        waitingForStop = false
        waitingForSurface = true
        return generation
    }

    fun surfaceReady(ticket: Long): T? {
        if (ticket != generation || !waitingForSurface) return null
        waitingForSurface = false
        return pending.also { pending = null }
    }

    fun cancel() {
        generation++
        waitingForStop = false
        waitingForSurface = false
        pending = null
    }
}
