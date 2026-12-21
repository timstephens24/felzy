package com.timstephens24.felzy

/** Only this status and a service id cross the settings boundary, never session credentials. */
enum class ServiceConnection(val id: String) {
    CONNECTED("connected"),
    DISCONNECTED("disconnected"),
    EXPIRED("expired"),
}
