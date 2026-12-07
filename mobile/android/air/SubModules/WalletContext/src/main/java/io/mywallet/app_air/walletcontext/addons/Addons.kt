package io.mywallet.app_air.walletcontext.addons

import java.util.ServiceLoader

/**
 * Finds what optional modules register in `META-INF/services`. The shared code names no addon, so a tree
 * shipped without an addon's folder builds and runs without it.
 */
object Addons {
    fun <T : Any> load(type: Class<T>): List<T> =
        ServiceLoader.load(type, type.classLoader).toList()
}
