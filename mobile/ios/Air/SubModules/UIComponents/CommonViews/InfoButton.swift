import SwiftUI
import WalletContext

public struct InfoButton: View {
    private let title: String
    private let message: String
    private let offset: CGSize
    private let identifier: String?

    public init(title: String, message: String, offset: CGSize = CGSize(width: 22, height: 1.333), identifier: String? = nil) {
        self.title = title
        self.message = message
        self.offset = offset
        self.identifier = identifier
    }

    public var body: some View {
        Button(action: showInfo) {
            Image.airBundle("InfoIcon")
                .renderingMode(.template)
                .foregroundStyle(Color(.air.secondaryLabel.withAlphaComponent(0.3)))
                .padding(4)
                .contentShape(.circle)
        }
        .padding(-4)
        .buttonStyle(.plain)
        .offset(offset)
        .accessibilityLabel(title)
        .accessibilityHint(lang("Shows more information"))
        .accessibilityIdentifier(ifPresent: identifier)
    }

    private func showInfo() {
        topWViewController()?.showTip(title: title, message: message)
    }
}
