package com.timstephens24.felzy.cast

import java.net.NetworkInterface

/** The desktop uses the mobile transport only while its pairing screen is open. */
fun main() {
    val exchange = ProfileExchange(preferredPort = 48641)
    val reader = System.`in`.bufferedReader(Charsets.UTF_8)
    while (true) {
        val request = reader.readLine() ?: break
        val addresses = NetworkInterface.getNetworkInterfaces()?.toList().orEmpty()
            .filter { it.isUp && !it.isLoopback }
            .flatMap { it.inetAddresses.toList() }
            .mapNotNull { it.hostAddress }.joinToString(",")
        println(exchange.request(request, addresses))
    }
    exchange.request("""{"action":"cancel"}""", "")
}
