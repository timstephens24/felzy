package com.timstephens24.felzy.plex

import java.text.Normalizer

internal actual fun canonicalDecomposition(value: String): String = Normalizer.normalize(value, Normalizer.Form.NFD)
