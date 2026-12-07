package io.mywallet.app_air.uipasscode.viewControllers.activateBiometric

import android.annotation.SuppressLint
import android.content.Context
import android.view.View
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.FrameLayout
import androidx.core.view.isGone
import io.mywallet.app_air.icons.R
import io.mywallet.app_air.native_enclave.auth.AuthType
import io.mywallet.app_air.uicomponents.AnimationConstants
import io.mywallet.app_air.uicomponents.base.WNavigationBar
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.base.WWindow
import io.mywallet.app_air.uicomponents.commonViews.HeaderAndActionsView
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.widgets.WButton
import io.mywallet.app_air.uicomponents.widgets.fadeIn
import io.mywallet.app_air.uicomponents.widgets.fadeOut
import io.mywallet.app_air.uicomponents.widgets.particles.ParticleConfig
import io.mywallet.app_air.uicomponents.widgets.particles.ParticleView
import io.mywallet.app_air.uicomponents.widgets.pulseView
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.toProcessedSpannableStringBuilder
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.api.enclaveMigrateAuth
import io.mywallet.app_air.walletcore.models.MBridgeError
import io.mywallet.app_air.walletcore.stores.AuthSessionLifetime

@SuppressLint("ViewConstructor")
class ActivateBiometricVC(
    context: Context,
    private val enclaveToken: String,
    onCompletion: (activatedToken: String?) -> Unit
) : WViewController(context) {
    @Suppress("PropertyName")
    override val TAG = "ActivateBiometric"

    override val shouldDisplayTopBar = false

    private val particleParams = ParticleConfig(
        particleCount = 35,
        centerShift = floatArrayOf(0f, 32f),
        distanceLimit = 0.45f,
        color = ParticleConfig.Companion.PARTICLE_COLORS.GREEN
    )

    var particlesCleaner: (() -> Unit)? = null
    val greenParticlesView = ParticleView(context).apply {
        id = View.generateViewId()
        isGone = true
    }

    private val headerView: HeaderAndActionsView by lazy {
        val v = HeaderAndActionsView(
            context,
            HeaderAndActionsView.Media.Image(
                image = R.drawable.ic_fingerprint_green,
                tintedImage = false,
                onClick = {
                    headerView.pulseView(0.98f, AnimationConstants.VERY_VERY_QUICK_ANIMATION)
                    greenParticlesView.addParticleSystem(
                        ParticleConfig.particleBurstParams(
                            ParticleConfig.Companion.PARTICLE_COLORS.GREEN
                        )
                    )
                }
            ),
            title = LocaleController.getString("enclave_use_biometrics"),
            subtitle = LocaleController.getString("\$auth_biometric_info")
                .toProcessedSpannableStringBuilder()
        )
        v
    }

    private val connectButton = WButton(context, WButton.Type.PRIMARY).apply {
        text = LocaleController.getString("Connect Biometrics")
        setOnClickListener {
            val window = window ?: return@setOnClickListener
            WalletCore.enclaveMigrateAuth(
                window,
                enclaveToken,
                AuthType.BIOMETRIC,
                null,
                false,
                // The new token is spent only once the bridge is up and the SDK has imported the wallet.
                sessionLifetime = AuthSessionLifetime.USER_PACED_FLOW
            ) { token, err ->
                if (err == null) {
                    isLoading = true
                    view.lockView()
                    onCompletion(token)
                } else if (err.type != MBridgeError.Type.CANCELED_BY_THE_USER) {
                    // Saying nothing leaves the button looking broken on the one screen the user
                    // cannot get past, since this is the last step before the wallet exists.
                    showError(err)
                }
            }
        }
    }

    private val skipButton = WButton(context, WButton.Type.SECONDARY).apply {
        text = LocaleController.getString("Not Now")
        setOnClickListener {
            isLoading = true
            view.lockView()
            onCompletion(null)
        }
    }

    override fun setupViews() {
        super.setupViews()

        setupNavBar(true)
        setTopBlur(visible = false, animated = false)

        view.addView(greenParticlesView, FrameLayout.LayoutParams(0, WRAP_CONTENT))
        view.addView(headerView)
        view.addView(connectButton, ViewGroup.LayoutParams(0, WRAP_CONTENT))
        view.addView(skipButton, ViewGroup.LayoutParams(0, WRAP_CONTENT))

        view.setConstraints {
            toTopPx(
                headerView,
                WNavigationBar.DEFAULT_HEIGHT.dp +
                    (navigationController?.getSystemBars()?.top ?: 0)
            )
            toCenterX(headerView)
            constrainMaxWidth(headerView.id, WWindow.WIDE_LAYOUT_INNER_WIDTH_DP.dp)
            topToTop(greenParticlesView, headerView, -59f)
            toCenterX(greenParticlesView)
            constrainMaxWidth(greenParticlesView.id, WWindow.WIDE_LAYOUT_INNER_WIDTH_DP.dp)
            toBottomPx(skipButton, 32.dp + (navigationController?.getSystemBars()?.bottom ?: 0))
            toCenterX(skipButton, 32f)
            constrainMaxWidth(skipButton.id, WWindow.WIDE_LAYOUT_INNER_WIDTH_DP.dp)
            bottomToTop(connectButton, skipButton, 16f)
            toCenterX(connectButton, 32f)
            constrainMaxWidth(connectButton.id, WWindow.WIDE_LAYOUT_INNER_WIDTH_DP.dp)
        }

        updateTheme()
    }

    override fun insetsUpdated() {
        super.insetsUpdated()
        view.setConstraints {
            toTopPx(
                headerView,
                WNavigationBar.DEFAULT_HEIGHT.dp +
                    (navigationController?.getSystemBars()?.top ?: 0)
            )
            toBottomPx(skipButton, 32.dp + (navigationController?.getSystemBars()?.bottom ?: 0))
        }
    }

    override fun updateTheme() {
        super.updateTheme()

        val backgroundColor = WColor.Background.color
        view.setBackgroundColor(backgroundColor)
        greenParticlesView.setParticleBackgroundColor(backgroundColor)
    }

    override fun viewDidAppear() {
        super.viewDidAppear()

        if (particlesCleaner == null) {
            particlesCleaner = greenParticlesView.addParticleSystem(particleParams)
            greenParticlesView.isGone = false
        }
        greenParticlesView.fadeIn()
    }

    override fun viewWillDisappear() {
        super.viewWillDisappear()
        greenParticlesView.fadeOut()
    }

    override fun onDestroy() {
        super.onDestroy()
        particlesCleaner?.invoke()
    }

    override fun showError(error: MBridgeError?) {
        super.showError(error)
        connectButton.isLoading = false
        skipButton.isLoading = false
        view.unlockView()
    }
}
