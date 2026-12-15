import SwiftUI
import WalletContext
import WalletCore

private let BLOG_HOST = "https://mywallet.io"
private let BLOG_ARTICLE_SLUG = "quantum-protection-backup-keys-for-ton-wallets"
// The article is written in these languages; the rest read it in English
private let BLOG_ARTICLE_LANGUAGES: Set = ["en", "ru"]

/// The link to the article about Quantum Readiness, as its screen and its record in Activity show it
public struct QuantumProtectionArticleLink: View {
    public init() {}

    public var body: some View {
        Button(action: onOpen) {
            Label(lang("$qp_blog"), systemImage: "arrow.up.right")
                .labelStyle(TrailingIconLabelStyle())
                .textStyle(.callout, scaling: .dynamic)
                .foregroundStyle(.tint)
                .frame(minHeight: 44)
        }
    }

    private func onOpen() {
        let language = BLOG_ARTICLE_LANGUAGES.contains(Language.current.langCode) ? Language.current.langCode : "en"
        guard let url = URL(string: "\(BLOG_HOST)/\(language)/blog/\(BLOG_ARTICLE_SLUG)/") else { return }
        AppActions.openInBrowser(url, title: nil, injectDappConnect: false)
    }
}

private struct TrailingIconLabelStyle: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 6) {
            configuration.title
            configuration.icon
        }
    }
}
