package com.timstephens24.felzy.model

import java.text.Normalizer

internal actual fun normalizeNfkc(value: String): String = Normalizer.normalize(value, Normalizer.Form.NFKC)
