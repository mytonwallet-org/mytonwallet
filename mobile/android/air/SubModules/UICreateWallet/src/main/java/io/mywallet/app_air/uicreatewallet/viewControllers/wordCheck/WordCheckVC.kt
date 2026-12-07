package io.mywallet.app_air.uicreatewallet.viewControllers.wordCheck

import android.annotation.SuppressLint
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import androidx.constraintlayout.widget.ConstraintLayout
import io.mywallet.app_air.uicomponents.AnimationConstants
import io.mywallet.app_air.uicomponents.R
import io.mywallet.app_air.uicomponents.base.WNavigationBar
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.base.WWindow
import io.mywallet.app_air.uicomponents.commonViews.HeaderAndActionsView
import io.mywallet.app_air.uicomponents.commonViews.WordCheckerView
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.ToastHelper
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.helpers.adaptiveFontSize
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WScrollView
import io.mywallet.app_air.uicomponents.widgets.WView
import io.mywallet.app_air.uicomponents.widgets.fadeIn
import io.mywallet.app_air.uicomponents.widgets.fadeOut
import io.mywallet.app_air.uicreatewallet.helpers.askPasscodeAgain
import io.mywallet.app_air.uicreatewallet.viewControllers.walletAdded.WalletAddedVC
import io.mywallet.app_air.uipasscode.viewControllers.setPasscode.SetPasscodeVC
import io.mywallet.app_air.walletbasecontext.DEBUG_MODE
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.toProcessedSpannableStringBuilder
import io.mywallet.app_air.walletbasecontext.utils.withLocalizedNumbers
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.helpers.WordCheckMode
import io.mywallet.app_air.walletcontext.models.MBlockchainNetwork
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.api.isEnclaveSessionUsable
import io.mywallet.app_air.walletcore.helpers.WalletCreationVM
import io.mywallet.app_air.walletcore.models.MAccount
import io.mywallet.app_air.walletcore.models.MBridgeError
import io.mywallet.app_air.walletcore.stores.EnvironmentStore
import java.lang.ref.WeakReference
import kotlin.math.max

@SuppressLint("ViewConstructor")
class WordCheckVC(
    context: Context,
    val network: MBlockchainNetwork,
    val words: Array<String>,
    private val initialWordIndices: List<Int>,
    private val mode: WordCheckMode
) : WViewController(context),
    WalletCreationVM.Delegate {
    @Suppress("PropertyName")
    override val TAG = "WordCheck"

    override val isContentWidthCapped = true

    private val walletCreationVM by lazy {
        WalletCreationVM(this)
    }

    override val isSwipeBackAllowed: Boolean
        get() {
            return !isKeyboardOpen && (DEBUG_MODE || EnvironmentStore.isBeta)
        }

    override val shouldDisplayTopBar = false
    override val shouldDisplayBottomBar = true
    override val ignoreSideGuttering = true

    private val headerView: HeaderAndActionsView by lazy {
        val v = HeaderAndActionsView(
            context,
            HeaderAndActionsView.Media.Animation(
                animation = R.raw.animation_bill,
                repeat = true
            ),
            title = LocaleController.getString("Let's Check!"),
            subtitle = (
                LocaleController.getString("\$check_words_description") + "\n" +
                    LocaleController.getStringWithKeyValues(
                        "\$mnemonic_check_words_list",
                        listOf(
                            Pair(
                                "%word_numbers%",
                                "**${currentWordIndices.joinToString(", ") {
                                    it.withLocalizedNumbers
                                }}**"
                            )
                        )
                    )
                ).toProcessedSpannableStringBuilder(),
            onStarted = {
                scrollView.fadeIn()
            }
        )
        v
    }

    private val wordsDoNotMatchLabel = WLabel(context).apply {
        setStyle(adaptiveFontSize(), WFont.Medium)
        text = LocaleController.getString("Words don’t match, please try again.")
        gravity = Gravity.CENTER
        setTextColor(WColor.Red)
        alpha = 0f
    }

    private var wordCheckerViews = ArrayList<WordCheckerView>()
    private var currentWordIndices = initialWordIndices.toMutableList()

    private val scrollingContentView: WView by lazy {
        val v = WView(context)
        v.layoutDirection = View.LAYOUT_DIRECTION_LTR
        v.addView(headerView, ViewGroup.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        v.addView(wordsDoNotMatchLabel, ViewGroup.LayoutParams(0, WRAP_CONTENT))
        initialWordIndices.forEachIndexed { viewIndex, wordNumber ->
            val wordCheckerView = WordCheckerView(context, this::onWordSelected)
            wordCheckerView.config(
                index = wordNumber,
                word = words[wordNumber - 1],
                animated = false
            )
            v.addView(wordCheckerView)
            wordCheckerViews.add(wordCheckerView)
        }
        v.setConstraints {
            toTopPx(
                headerView,
                (WNavigationBar.DEFAULT_HEIGHT - 6).dp +
                    (navigationController?.getSystemBars()?.top ?: 0)
            )
            toCenterX(headerView)
            var prevWordCheckerView: WordCheckerView? = null
            for (wordCheckerView in wordCheckerViews) {
                topToBottom(
                    wordCheckerView,
                    prevWordCheckerView ?: headerView,
                    if (prevWordCheckerView == null) 40f else 24f
                )
                toCenterX(wordCheckerView, 32f)
                prevWordCheckerView = wordCheckerView
            }
            topToBottom(wordsDoNotMatchLabel, prevWordCheckerView ?: headerView, 40f)
            toCenterX(wordsDoNotMatchLabel, 32f)
            toBottomPx(
                wordsDoNotMatchLabel,
                32.dp + (navigationController?.getSystemBars()?.bottom ?: 0)
            )
        }
        v
    }

    private val scrollView: WScrollView by lazy {
        val sv = WScrollView(WeakReference(this))
        sv.addView(scrollingContentView, ViewGroup.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        sv
    }

    override fun setupViews() {
        super.setupViews()

        setNavTitle("")
        setupNavBar(true)
        if ((mode as? WordCheckMode.CheckAndImport)?.isFirstWalletToAdd == false) {
            navigationBar?.addCloseButton()
        }

        scrollView.alpha = 0f
        view.addView(
            scrollView,
            ConstraintLayout.LayoutParams(0, 0).apply {
                matchConstraintMaxWidth = WWindow.WIDE_LAYOUT_INNER_WIDTH_DP.dp
            }
        )
        view.setConstraints {
            allEdges(scrollView)
        }

        val scrollOffsetToShowNav = (WNavigationBar.DEFAULT_HEIGHT + 135).dp
        scrollView.onScrollChange = { y ->
            if (y > scrollOffsetToShowNav) {
                setNavTitle(LocaleController.getString("Let's Check!"))
                setTopBlur(visible = true, animated = true)
            } else {
                setNavTitle("")
                setTopBlur(visible = false, animated = true)
            }
        }

        updateTheme()
    }

    override fun updateTheme() {
        super.updateTheme()
        view.setBackgroundColor(WColor.SecondaryBackground.color)
    }

    override fun insetsUpdated() {
        super.insetsUpdated()
        scrollView.setPaddingRelative(systemBarStartInset, 0, systemBarEndInset, 0)
        scrollingContentView.setConstraints {
            toTopPx(
                headerView,
                (WNavigationBar.DEFAULT_HEIGHT - 6).dp +
                    (navigationController?.getSystemBars()?.top ?: 0)
            )
            toBottomPx(
                wordsDoNotMatchLabel,
                48.dp + max(
                    (
                        navigationController?.getSystemBars()?.bottom
                            ?: 0
                        ),
                    (
                        navigationController?.imeInsetBottom
                            ?: 0
                        )
                )
            )
        }
    }

    private fun checkPressed() {
        var allValid = true
        val validIndices = mutableListOf<Int>()
        wordCheckerViews.forEachIndexed { index, wordChecker ->
            if (!wordChecker.validate()) {
                allValid = false
            } else {
                validIndices.add(index)
            }
        }
        view.lockView()
        if (!allValid) {
            Handler(Looper.getMainLooper()).postDelayed({
                view.unlockView()
                val usedIndices = currentWordIndices.toMutableSet()
                validIndices.forEach { validIndex ->
                    val availableIndices = (1..words.size).filter { it !in usedIndices }
                    val newWordIndex = availableIndices.random()
                    usedIndices.remove(currentWordIndices[validIndex])
                    usedIndices.add(newWordIndex)
                    currentWordIndices[validIndex] = newWordIndex
                }
                currentWordIndices.sort()
                wordCheckerViews.forEachIndexed { index, wordCheckerView ->
                    val wordNumber = currentWordIndices[index]
                    wordCheckerView.config(
                        index = wordNumber,
                        word = words[wordNumber - 1],
                        animated = true
                    )
                }
                Handler(Looper.getMainLooper()).postDelayed({
                    wordsDoNotMatchLabel.fadeIn()
                }, AnimationConstants.VERY_QUICK_ANIMATION)
                updateHeaderDescription()
            }, 1000)
            return
        }
        Handler(Looper.getMainLooper()).postDelayed({
            val window = window ?: return@postDelayed
            when (mode) {
                WordCheckMode.Check -> {
                    pop()
                }

                is WordCheckMode.CheckAndImport -> {
                    view.unlockView()
                    if (mode.isFirstPasscodeProtectedWallet) {
                        push(
                            SetPasscodeVC(context, true, null) {
                                    enclaveToken,
                                    biometricsActivated
                                ->
                                walletCreationVM.finalizeAccount(
                                    window,
                                    network,
                                    words,
                                    0,
                                    enclaveToken
                                )
                            },
                            onCompletion = {
                                navigationController?.removePrevViewControllers()
                            }
                        )
                    } else {
                        val finish = { enclaveToken: String ->
                            walletCreationVM.finalizeAccount(
                                window,
                                network,
                                words,
                                0,
                                enclaveToken
                            )
                        }
                        val enclaveToken = mode.passedEnclaveToken ?: ""
                        if (WalletCore.isEnclaveSessionUsable(enclaveToken)) {
                            view.lockView()
                            finish(enclaveToken)
                        } else {
                            askPasscodeAgain(
                                LocaleController.getString("Create New Wallet"),
                                finish
                            )
                        }
                    }
                }
            }
        }, 1000)
    }

    override fun finalizedCreation(createdAccount: MAccount, importedAccountsCount: Int) {
        if (WGlobalStorage.accountIds().size <= importedAccountsCount) {
            push(WalletAddedVC(context, true, importedAccountsCount), {
                navigationController?.removePrevViewControllers()
            })
        } else {
            WalletCore.notifyEvent(WalletEvent.AddNewWalletCompletion)
            ToastHelper.notifyWalletCreated(
                viewController = this,
                account = createdAccount
            )
            window?.dismissLastNav()
        }
    }

    override fun showError(error: MBridgeError?) {
        if (navigationController?.viewControllers?.lastOrNull() != this) {
            navigationController?.viewControllers?.lastOrNull()?.showError(error)
            return
        }
        super.showError(error)
        view.unlockView()
    }

    private fun onWordSelected() {
        val allSelected = wordCheckerViews.all {
            it.isWordSelected && !it.isValidatedAndWrong
        }
        wordsDoNotMatchLabel.fadeOut()
        if (allSelected) checkPressed()
    }

    private fun updateHeaderDescription() {
        val newDescription = (
            LocaleController.getString("\$check_words_description") + "\n" +
                LocaleController.getStringWithKeyValues(
                    "\$mnemonic_check_words_list",
                    listOf(
                        Pair(
                            "%word_numbers%",
                            "**${currentWordIndices.joinToString(", ") {
                                it.withLocalizedNumbers
                            }}**"
                        )
                    )
                )
            ).toProcessedSpannableStringBuilder()
        headerView.setSubtitleText(newDescription)
    }
}
