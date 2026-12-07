//
//  AboutView.swift
//  UICreateWallet
//
//  Created by nikstar on 05.09.2025.
//

import UIKit
import SwiftUI
import UIComponents
import WalletContext

struct UseResponsiblyView: View {

    var body: some View {
        InsetList(topPadding: 0) {
            header
            longDescription
            links
                .padding(.bottom, 32)
        }
        .backportScrollBounceBehaviorBasedOnSize()
    }
    
    @ViewBuilder
    var header: some View {
        VStack(spacing: 24) {
            WUIAnimatedSticker("animation_snitch", size: 96, loop: false)
                .frame(width: 96, height: 96)
            Text(lang("Use Responsibly"))
                .textStyle(.screenTitle)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("use_responsibly_title")
        }
        .environment(\.openURL, OpenURLAction { url in
            UIApplication.shared.open(url)
            return .handled
        })
        .padding(.horizontal, 16)
    }
    
    @ViewBuilder
    var longDescription: some View {
        let text = [
            L10n.authResponsiblyDescription1(appName: APP_NAME),
            lang("$auth_responsibly_description2"),
            L10n.authResponsiblyDescription3(appName: APP_NAME),
            lang("$auth_responsibly_description4"),
        ].joined(separator: "\n\n")
        InsetSection {
            InsetCell {
                Text(LocalizedStringKey(text))
            }
        }
    }
    
    var links: some View {
        InsetSection(dividersInset: 46) {
            Item(
                icon: "TermsIcon",
                text: lang("Terms of Use"),
                onTap: onTerms
            )
            .accessibilityIdentifier("use_responsibly_terms")
            Item(
                icon: "PolicyIcon",
                text: lang("Privacy Policy"),
                onTap: onPrivacyPolicy
            )
            .accessibilityIdentifier("use_responsibly_privacy_policy")
            Item(
                icon: "ThirdPartyIcon",
                text: lang("Third-Party Provider Terms"),
                onTap: onThirdPartyProviders
            )
            .accessibilityIdentifier("use_responsibly_third_party_providers")
        }
    }

    func onTerms() {
        open(APP_TERMS_OF_USE_URL)
    }

    func onPrivacyPolicy() {
        open(APP_PRIVACY_POLICY_URL)
    }

    func onThirdPartyProviders() {
        open(APP_THIRD_PARTY_PROVIDERS_URL)
    }
    
    func open(_ string: String) {
        let url = URL(string: string)!
        UIApplication.shared.open(url)
    }
}


private struct Item: View {
    
    var icon: String
    var text: String
    var onTap: () -> ()
    
    var body: some View {
        InsetButtonCell(verticalPadding: 8, action: onTap) {
            HStack(spacing: 16) {
                Image.airBundle(icon)
                    .clipShape(.rect(cornerRadius: 8))
                Text(text)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Image.airBundle("RightArrowIcon")
            }
            .foregroundStyle(Color.air.primaryLabel)
            .backportGeometryGroup()
        }
    }
}
