package io.mywallet.uihome.wallets.cells

interface IWalletCardCell {
    var isShowingPopup: Boolean
    fun notifyBalanceChange()
}
