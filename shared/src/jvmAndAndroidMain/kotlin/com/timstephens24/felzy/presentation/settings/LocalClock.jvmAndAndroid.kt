package com.timstephens24.felzy.presentation.settings

import java.util.TimeZone

internal actual fun localUtcOffsetMillis(epochMillis: Long): Long = TimeZone.getDefault().getOffset(epochMillis).toLong()
