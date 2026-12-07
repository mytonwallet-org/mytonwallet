package io.mywallet.app_air.uicomponents.widgets

import io.mywallet.app_air.uicomponents.widgets.menu.WMenuPopup
import io.mywallet.app_air.uicomponents.widgets.menu.WMenuPopupView

interface INavigationPopup : IPopup {
    fun push(
        nextPopupView: WMenuPopupView,
        animated: Boolean = true,
        onCompletion: (() -> Unit)? = null,
        transition: WMenuPopup.SubmenuTransition = WMenuPopup.SubmenuTransition.PAGE,
        sourceItemIndex: Int? = null
    )

    fun pop(animated: Boolean = true, onCompletion: (() -> Unit)? = null)
}
