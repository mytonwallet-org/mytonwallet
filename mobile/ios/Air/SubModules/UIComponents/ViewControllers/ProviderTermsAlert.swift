import SwiftUI
import UIKit
import WalletContext
import WalletCore

/// The documents of a third-party provider that performs an operation for the user
public struct ProviderDocuments: Sendable {
    public let providerName: String
    public let termsOfUseUrl: URL?
    public let privacyPolicyUrl: URL?
    public let amlKycPolicyUrl: URL?
    public let isAmlScreeningOnly: Bool
    /// Where the consent is kept, and so which other providers it covers
    public let terms: ProviderTerms

    public init(
        providerName: String,
        termsOfUseUrl: URL?,
        privacyPolicyUrl: URL?,
        amlKycPolicyUrl: URL?,
        isAmlScreeningOnly: Bool = false,
        terms: ProviderTerms = .thirdPartyProviders
    ) {
        self.providerName = providerName
        self.termsOfUseUrl = termsOfUseUrl
        self.privacyPolicyUrl = privacyPolicyUrl
        self.amlKycPolicyUrl = amlKycPolicyUrl
        self.isAmlScreeningOnly = isAmlScreeningOnly
        self.terms = terms
    }

    public static let moonpay = ProviderDocuments(
        providerName: "MoonPay",
        // MoonPay serves the terms of the reader's region at this address
        termsOfUseUrl: URL(string: "https://www.moonpay.com/legal/terms_of_use"),
        privacyPolicyUrl: URL(string: "https://www.moonpay.com/legal/privacy_policy"),
        amlKycPolicyUrl: URL(string: "https://support.moonpay.com/en/articles/383332-how-to-verify-your-moonpay-account")
    )

    /// AvanChange publishes its documents in Russian and English
    public static var avanchange: ProviderDocuments {
        let baseUrl = "https://avanchange.com/\(Language.current == .ru ? "ru" : "en")/pages"
        return ProviderDocuments(
            providerName: "AvanChange",
            termsOfUseUrl: URL(string: "\(baseUrl)/terms.html"),
            privacyPolicyUrl: URL(string: "\(baseUrl)/privacy.html"),
            amlKycPolicyUrl: URL(string: "\(baseUrl)/aml-kyc.html")
        )
    }
}

/// Asks for consent to a provider's documents before an operation it performs. "Don't show again" is on by default
/// and then accepts, for all wallets, the documents of every provider under the same `ProviderTerms`.
@MainActor
public func makeProviderTermsAlert(
    documents: ProviderDocuments,
    onContinue: @escaping () -> Void,
    onCancel: @escaping () -> Void
) -> WAlertController {
    let choice = ProviderTermsChoice()
    return WAlertController(
        title: L10n.serviceProvidedByProvider(provider: documents.providerName),
        configuration: .init(dismissOnOutsideTap: false),
        actions: [
            WAlertAction(title: lang("Cancel"), handler: onCancel),
            WAlertAction(title: lang("Continue"), style: .primary) {
                if choice.shouldNotShowAgain {
                    AppStorageHelper.acceptProviderTerms(documents.terms)
                }
                onContinue()
            },
        ]
    ) {
        ProviderTermsAlertContent(documents: documents, choice: choice)
    }
}

private final class ProviderTermsChoice: ObservableObject {
    @Published var shouldNotShowAgain = true
}

private struct ProviderTermsAlertContent: View {
    let documents: ProviderDocuments
    @ObservedObject var choice: ProviderTermsChoice

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            ProviderLegalText(markdown: documents.legalMessage)
            VStack(alignment: .leading, spacing: 4) {
                Button {
                    withAnimation(.easeInOut(duration: 0.2)) {
                        choice.shouldNotShowAgain.toggle()
                    }
                } label: {
                    HStack(spacing: 10) {
                        Checkmark(isOn: choice.shouldNotShowAgain)
                        Text(lang("Don't show again"))
                            .foregroundStyle(Color.air.primaryLabel)
                    }
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(choice.shouldNotShowAgain ? .isSelected : [])
                ProviderLegalText(markdown: ProviderDocuments.extendedTermsMessage)
                    .textStyle(.footnote, scaling: .dynamic)
                    .foregroundStyle(Color.air.secondaryLabel)
                    .padding(.leading, 30)
            }
        }
    }
}

struct ProviderLegalText: View {
    let markdown: String

    var body: some View {
        Text(LocalizedStringKey(markdown))
            .environment(\.openURL, OpenURLAction { url in
                AppActions.openInBrowser(url, title: nil, injectDappConnect: false)
                return .handled
            })
    }
}

extension ProviderDocuments {
    static var extendedTermsMessage: String {
        L10n.providerTermsConsent(terms: markdownLink(text: lang("$provider_terms_extended"), url: URL(string: APP_THIRD_PARTY_PROVIDERS_URL)))
    }

    var legalMessage: String {
        let terms = Self.markdownLink(text: lang("$swap_cex_terms_of_use"), url: termsOfUseUrl)
        let policy = Self.markdownLink(text: lang("$swap_cex_privacy_policy"), url: privacyPolicyUrl)
        let amlUrl = amlKycPolicyUrl
        // Address screening is disclosed even without its document, while the KYC policy is named only when known
        if amlUrl == nil && !isAmlScreeningOnly {
            return L10n.swapCexLegalMessage(terms: terms, policy: policy)
        }
        if isAmlScreeningOnly {
            let aml = Self.markdownLink(text: L10n.swapCexAmlScreeningWithProvider(provider: providerName), url: amlUrl)
            return L10n.swapCexLegalMessageWithAmlScreening(terms: terms, policy: policy, aml: aml)
        }
        let aml = Self.markdownLink(text: L10n.swapCexAmlKycPolicyWithProvider(provider: providerName), url: amlUrl)
        return L10n.swapCexLegalMessageWithAml(terms: terms, policy: policy, aml: aml)
    }

    /// A document without a known address is named as plain text
    private static func markdownLink(text: String, url: URL?) -> String {
        guard let url else { return text }
        return "[\(text)](\(url.absoluteString))"
    }
}
