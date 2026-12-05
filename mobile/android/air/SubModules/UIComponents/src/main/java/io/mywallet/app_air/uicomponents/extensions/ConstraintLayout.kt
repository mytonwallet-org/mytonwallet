package io.mywallet.app_air.uicomponents.extensions

import androidx.constraintlayout.widget.ConstraintLayout
import io.mywallet.app_air.uicomponents.widgets.WConstraintSet

fun ConstraintLayout.constraintSet(): WConstraintSet = WConstraintSet(this)

fun ConstraintLayout.setConstraints(block: WConstraintSet.() -> Unit) {
    constraintSet().apply(block).layout()
}
