package io.mywallet.app_air.uisend.send

import android.content.Context
import android.graphics.Color
import android.text.TextUtils
import android.text.method.LinkMovementMethod
import android.text.style.URLSpan
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.LinearLayout
import androidx.core.net.toUri
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.base.WWindow
import io.mywallet.app_air.uicomponents.commonViews.CheckboxItemView
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.uicomponents.widgets.dialog.WDialog
import io.mywallet.app_air.uicomponents.widgets.dialog.WDialogButton
import io.mywallet.app_air.uiinappbrowser.CustomTabsBrowser
import io.mywallet.app_air.walletbasecontext.R as BaseR
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.localization.WLanguage
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletcontext.globalStorage.ProviderTerms
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.helpers.SpanHelpers

/** The documents of a third-party provider that performs an operation for the user */
data class ProviderDocuments(
    val providerName: String,
    val termsOfUseUrl: String?,
    val privacyPolicyUrl: String?,
    val amlKycPolicyUrl: String?,
    val isAmlScreeningOnly: Boolean = false,
    /** Where the consent is kept, and so which other providers it covers */
    val terms: ProviderTerms = ProviderTerms.THIRD_PARTY_PROVIDERS
) {
    companion object {
        val MOONPAY = ProviderDocuments(
            providerName = "MoonPay",
            // MoonPay serves the terms of the reader's region at this address
            termsOfUseUrl = "https://www.moonpay.com/legal/terms_of_use",
            privacyPolicyUrl = "https://www.moonpay.com/legal/privacy_policy",
            amlKycPolicyUrl = "https://support.moonpay.com/en/articles/" +
                "383332-how-to-verify-your-moonpay-account"
        )

        // AvanChange publishes its documents in Russian and English
        fun avanchange(): ProviderDocuments {
            val locale = if (LocaleController.activeLanguage == WLanguage.RUSSIAN) "ru" else "en"
            val baseUrl = "https://avanchange.com/$locale/pages"
            return ProviderDocuments(
                providerName = "AvanChange",
                termsOfUseUrl = "$baseUrl/terms.html",
                privacyPolicyUrl = "$baseUrl/privacy.html",
                amlKycPolicyUrl = "$baseUrl/aml-kyc.html"
            )
        }
    }
}

private val WEB_SCHEMES = setOf("http", "https")

/**
 * Asks for consent to a provider's documents before an operation it performs. "Don't show again" is
 * on by default and then accepts, for all wallets, the documents of every provider under the same [ProviderTerms].
 */
object ProviderTermsConsent {
    /** [onCancel] runs when the dialog closes without Continue */
    fun request(
        caller: WViewController,
        documents: ProviderDocuments,
        onCancel: () -> Unit = {},
        onContinue: () -> Unit
    ) {
        if (WGlobalStorage.getAreProviderTermsAccepted(documents.terms)) {
            onContinue()
            return
        }

        val context = caller.context
        val checkbox = CheckboxItemView(
            context,
            isEnabledInitially = true,
            horizontalGapDp = 22f,
            labelGapDp = 12f
        ).apply {
            isChecked = true
            setText(LocaleController.getString("Don't show again"))
            setOnClickListener { isChecked = !isChecked }
        }
        val consent = buildConsentText(context)
        val content = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            addView(
                buildLabel(context, buildLegalMessage(documents), 14f, WColor.PrimaryText),
                LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply {
                    marginStart = 24.dp
                    marginEnd = 24.dp
                }
            )
            addView(
                checkbox,
                LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply {
                    topMargin = 12.dp
                }
            )
            addView(
                buildLabel(context, consent, 13f, WColor.SecondaryText),
                LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply {
                    marginStart = 56.dp
                    marginEnd = 24.dp
                }
            )
        }

        var isContinued = false
        val dialog = WDialog(
            content,
            WDialog.Config(
                title = LocaleController.getStringWithKeyValues(
                    "Service provided by %provider%",
                    listOf("%provider%" to documents.providerName)
                ),
                actionButton = WDialogButton.Config(
                    title = LocaleController.getString("Continue"),
                    onTap = {
                        isContinued = true
                        if (checkbox.isChecked) {
                            WGlobalStorage.acceptProviderTerms(documents.terms)
                        }
                        onContinue()
                    },
                    style = WDialogButton.Config.Style.PREFERRED
                ),
                secondaryButton = WDialogButton.Config(
                    title = LocaleController.getString("Cancel"),
                    onTap = null,
                    style = WDialogButton.Config.Style.NORMAL
                )
            )
        )
        dialog.setOnDismissListener { if (!isContinued) onCancel() }
        // A caller that has left the screen cannot host the dialog, so it opens over the screen on
        // top instead
        if (!dialog.presentOn(caller)) {
            (context as? WWindow)?.topViewController?.let { dialog.presentOn(it) }
        }
    }

    private fun buildLegalMessage(documents: ProviderDocuments): CharSequence {
        val replacements = mutableListOf(
            "%terms%" to buildDocument(
                LocaleController.getString("\$swap_cex_terms_of_use"),
                documents.termsOfUseUrl
            ),
            "%policy%" to buildDocument(
                LocaleController.getString("\$swap_cex_privacy_policy"),
                documents.privacyPolicyUrl
            )
        )
        val amlKycPolicyUrl = documents.amlKycPolicyUrl
        // Address screening is disclosed even without its document, while the KYC policy is named only when known
        if (amlKycPolicyUrl == null && !documents.isAmlScreeningOnly) {
            return LocaleController.getSpannableStringWithKeyValues(
                "\$swap_cex_legal_message",
                replacements
            )
        }
        val (amlTitleKey, messageKey) = if (documents.isAmlScreeningOnly) {
            Pair(
                "\$swap_cex_aml_screening_with_provider",
                "\$swap_cex_legal_message_with_aml_screening"
            )
        } else {
            Pair("\$swap_cex_aml_kyc_policy_with_provider", "\$swap_cex_legal_message_with_aml")
        }
        replacements += "%aml%" to buildDocument(
            LocaleController.getStringWithKeyValues(
                amlTitleKey,
                listOf("%provider%" to documents.providerName)
            ),
            amlKycPolicyUrl
        )
        return LocaleController.getSpannableStringWithKeyValues(messageKey, replacements)
    }

    /** The provider's documents and the wallet's extended terms as one text with links, for a consent of its own */
    fun legalDescription(context: Context, documents: ProviderDocuments): CharSequence =
        TextUtils.concat(buildLegalMessage(documents), " ", buildConsentText(context))

    // Keeps the terms of every provider at hand once the consent stops showing
    fun openThirdPartyProviders(context: Context) {
        CustomTabsBrowser.open(
            context,
            context.getString(BaseR.string.app_third_party_providers_url)
        )
    }

    private fun buildConsentText(context: Context): CharSequence =
        LocaleController.getSpannableStringWithKeyValues(
            "\$provider_terms_consent",
            listOf(
                "%terms%" to buildDocument(
                    LocaleController.getString("\$provider_terms_extended"),
                    context.getString(BaseR.string.app_third_party_providers_url)
                )
            )
        )

    // A document without a web address is named as plain text
    private fun buildDocument(title: String, url: String?): CharSequence =
        url?.takeIf { it.toUri().scheme in WEB_SCHEMES }?.let {
            SpanHelpers.buildSpannable(title, CustomTabsUrlSpan(it))
        } ?: title

    // A Custom Tab opens over the app, so the dialog stays up, and it has no wallet bridges
    private class CustomTabsUrlSpan(url: String) : URLSpan(url) {
        override fun onClick(widget: View) {
            CustomTabsBrowser.open(widget.context, url)
        }
    }

    private fun buildLabel(
        context: Context,
        content: CharSequence,
        fontSize: Float,
        contentColor: WColor
    ): WLabel = object : WLabel(context), WThemedView {
        init {
            movementMethod = LinkMovementMethod.getInstance()
            highlightColor = Color.TRANSPARENT
            setStyle(fontSize)
            text = content
            updateTheme()
        }

        override fun updateTheme() {
            super.updateTheme()
            setTextColor(contentColor.color)
            setLinkTextColor(WColor.Tint.color)
        }
    }
}
