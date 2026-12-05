package io.mywallet.app_air.uiagent.viewControllers.news

import android.animation.ValueAnimator
import android.os.Build
import io.mywallet.app_air.walletbasecontext.DEBUG_MODE
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage

/** Whether motion that runs on its own clock, such as a scroll's settling, may run now */
internal val canAgentNewsAnimate: Boolean
    get() = WGlobalStorage.getAreAnimationsActive() &&
        (
            !DEBUG_MODE ||
                Build.VERSION.SDK_INT < Build.VERSION_CODES.O ||
                ValueAnimator.areAnimatorsEnabled()
            )
