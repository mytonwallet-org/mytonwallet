import SwiftUI
import UIKit
import WalletContext

public final class TradingDisclosureVC: WViewController, UISheetPresentationControllerDelegate {
    public enum Market {
        case futures
        case provider(ProviderDisclosure)
    }

    public struct ProviderDisclosure {
        public let documents: ProviderDocuments
        public let acceptStatement: String
        /// Starts the accessibility identifiers of the sheet's controls
        public let identifierPrefix: String

        public init(documents: ProviderDocuments, acceptStatement: String, identifierPrefix: String) {
            self.documents = documents
            self.acceptStatement = acceptStatement
            self.identifierPrefix = identifierPrefix
        }
    }

    private let market: Market
    private let onFinish: (Bool) -> Void
    private var contentHeight: CGFloat = 0
    private var isFinished = false
    private var currentSheetPresentationController: UISheetPresentationController? {
        navigationController?.sheetPresentationController ?? sheetPresentationController
    }

    public init(market: Market, onFinish: @escaping (Bool) -> Void) {
        self.market = market
        self.onFinish = onFinish
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    public required init?(coder: NSCoder) { nil }

    public override func viewDidLoad() {
        super.viewDidLoad()
        title = switch market {
        case .futures: lang("PerpsRiskDisclosure")
        case .provider(let disclosure): L10n.serviceProvidedByProvider(provider: disclosure.documents.providerName)
        }
        configureNavigationItemWithTransparentBackground()
        navigationItem.rightBarButtonItem = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { [weak self] _ in
            self?.close(isAccepted: false)
        })
        navigationItem.rightBarButtonItem?.accessibilityIdentifier = "nav_close"
        configureSheetWithOpaqueBackground(color: .air.sheetBackground)
        currentSheetPresentationController?.delegate = self
        let content = TradingDisclosureView(market: market, onHeightChange: { [weak self] height in
            self?.updateSheetHeight(height)
        }, onContinue: { [weak self] in self?.close(isAccepted: true) })
        addHostingController(content, constraints: .fill).sizingOptions = .preferredContentSize
    }

    public override var keyCommands: [UIKeyCommand]? {
        [UIKeyCommand(input: UIKeyCommand.inputEscape, modifierFlags: [], action: #selector(escape))]
    }

    public override func accessibilityPerformEscape() -> Bool {
        close(isAccepted: false)
        return true
    }

    public func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        finish(isAccepted: false)
    }

    @objc private func escape() {
        close(isAccepted: false)
    }

    /// The content's height under the header, which the sheet takes up to the screen's
    private func updateSheetHeight(_ height: CGFloat) {
        guard height > 0, abs(contentHeight - height) > 0.5, let sheet = currentSheetPresentationController else { return }
        contentHeight = height
        let headerHeight = navigationController?.navigationBar.frame.maxY ?? 0
        sheet.animateChanges {
            sheet.detents = [.custom(identifier: .init("tradingDisclosure")) { context in
                min(height + headerHeight, context.maximumDetentValue)
            }]
        }
    }

    private func close(isAccepted: Bool) {
        guard !isFinished else { return }
        (navigationController ?? self).dismiss(animated: true) { self.finish(isAccepted: isAccepted) }
    }

    private func finish(isAccepted: Bool) {
        guard !isFinished else { return }
        isFinished = true
        onFinish(isAccepted)
    }
}

private struct TradingDisclosureView: View {
    let market: TradingDisclosureVC.Market
    let onHeightChange: (CGFloat) -> Void
    let onContinue: () -> Void
    @State private var hasAcceptedStatement = false
    @State private var isNotUSPerson = false

    private var identifierPrefix: String {
        switch market {
        case .futures: "futures_risk_disclosure"
        case .provider(let disclosure): disclosure.identifierPrefix
        }
    }

    private var acceptStatement: (text: String, identifier: String) {
        switch market {
        case .futures: (lang("PerpsRiskDisclosureUnderstand"), "futures_risk_disclosure_risks")
        case .provider(let disclosure): (disclosure.acceptStatement, "\(disclosure.identifierPrefix)_accept")
        }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                description
                VStack(alignment: .leading, spacing: 0) {
                    statement(acceptStatement.text, isOn: $hasAcceptedStatement, identifier: acceptStatement.identifier)
                    Divider().padding(.leading, 46)
                    statement(lang("PerpsRiskDisclosureUSPerson"), isOn: $isNotUSPerson,
                              identifier: "\(identifierPrefix)_us_person")
                }
                .background(Color.air.groupedItem, in: .rect(cornerRadius: 16))
                Button(lang("Continue"), action: onContinue)
                    .buttonStyle(.airPrimary)
                    .disabled(!hasAcceptedStatement || !isNotUSPerson)
                    .accessibilityIdentifier("\(identifierPrefix)_continue")
            }
            .padding(.horizontal, 20)
            .padding(.top, 8)
            .padding(.bottom, 16)
            .frame(maxWidth: 580)
            .frame(maxWidth: .infinity)
            .onGeometryChange(for: CGFloat.self, of: \.size.height) { onHeightChange($0) }
        }
        .backportScrollBounceBehaviorBasedOnSize()
    }

    @ViewBuilder private var description: some View {
        switch market {
        case .futures:
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: "exclamationmark.triangle.fill")
                    .foregroundStyle(.orange)
                    .accessibilityHidden(true)
                Text(lang("PerpsRiskDisclosureDescription"))
                    .foregroundStyle(Color.air.primaryLabel)
                    .fixedSize(horizontal: false, vertical: true)
            }
        case .provider(let disclosure):
            ProviderLegalText(markdown: "\(disclosure.documents.legalMessage) \(ProviderDocuments.extendedTermsMessage)")
                .foregroundStyle(Color.air.primaryLabel)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private func statement(_ text: String, isOn: Binding<Bool>, identifier: String) -> some View {
        Button {
            withAnimation(.easeInOut(duration: 0.2)) { isOn.wrappedValue.toggle() }
        } label: {
            HStack(alignment: .top, spacing: 14) {
                Checkmark(isOn: isOn.wrappedValue)
                Text(text)
                    .foregroundStyle(Color.air.primaryLabel)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 14)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isOn.wrappedValue ? .isSelected : [])
        .accessibilityIdentifier(identifier)
    }
}
