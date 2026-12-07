package io.mywallet.app_air.uicomponents.extensions

import android.util.TypedValue
import io.mywallet.app_air.walletbasecontext.utils.ApplicationContextHolder
import kotlin.math.roundToInt

val Int.dp get() = (this * ApplicationContextHolder.density).roundToInt()
val Float.dp get() = this * ApplicationContextHolder.density
val Float.sp
    get() = TypedValue.applyDimension(
        TypedValue.COMPLEX_UNIT_SP,
        this,
        ApplicationContextHolder.applicationContext.resources.displayMetrics
    )
