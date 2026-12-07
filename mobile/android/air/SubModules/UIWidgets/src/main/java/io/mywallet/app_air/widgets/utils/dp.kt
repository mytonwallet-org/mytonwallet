@file:Suppress("ktlint:standard:filename")

package io.mywallet.app_air.widgets.utils

import io.mywallet.app_air.walletbasecontext.utils.ApplicationContextHolder
import kotlin.math.roundToInt

val Int.dp get() = (this * ApplicationContextHolder.density).roundToInt()
val Float.dp get() = this * ApplicationContextHolder.density
