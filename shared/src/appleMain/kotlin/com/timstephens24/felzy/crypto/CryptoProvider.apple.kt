package com.timstephens24.felzy.crypto

import dev.whyoleg.cryptography.CryptographyProvider

internal actual fun platformCryptoProvider(): CryptographyProvider = CryptographyProvider.Default
