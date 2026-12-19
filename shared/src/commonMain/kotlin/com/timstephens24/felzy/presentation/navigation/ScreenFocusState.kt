package com.timstephens24.felzy.presentation.navigation

/**
 * One screen's focus history. Renderers own native handles and report actual focus changes.
 * A late blur from a former view must not clear the new selection.
 */
class ScreenFocusState(initial: String? = null) {
    var lastFocused: String? = initial
        private set
    var focusedKey: String? = null
        private set
    var placedKey: String? = null
        private set

    fun changed(key: String, focused: Boolean) {
        if (focused) {
            lastFocused = key
            focusedKey = key
        } else {
            if (focusedKey == key) focusedKey = null
            if (placedKey == key) placedKey = null
        }
    }

    /** A user gesture ends automatic placement even if the focused control stays put. */
    fun endPlacement() {
        placedKey = null
    }

    fun place(key: String, request: (String) -> Boolean): Boolean {
        if (!request(key)) return false
        placedKey = key
        return true
    }

    fun restore(fallback: String?, remembered: (String) -> Boolean, request: (String) -> Boolean): Boolean {
        val last = lastFocused
        if (last != null && remembered(last) && request(last)) return true
        return fallback != null && place(fallback, request)
    }
}

/** Duration zero removes that animation layer. TV fades only the moving screen. */
data class ScreenMotion(val enterMillis: Int, val exitMillis: Int) {
    companion object {
        const val ENTER_MILLIS = 220
        const val EXIT_MILLIS = 180

        fun of(tv: Boolean, popping: Boolean, immediate: Boolean): ScreenMotion = when {
            immediate -> ScreenMotion(0, 0)
            !tv -> ScreenMotion(ENTER_MILLIS, EXIT_MILLIS)
            popping -> ScreenMotion(0, EXIT_MILLIS)
            else -> ScreenMotion(ENTER_MILLIS, 0)
        }
    }
}
