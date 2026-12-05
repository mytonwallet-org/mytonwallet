import Combine
import SwiftUI
import WalletContext
import WalletCore

public struct TokenHeroView: View {
    public static func showsDiamond(for token: ApiToken) -> Bool {
        showsDiamond(for: token, isGramWallet: IS_GRAM_WALLET, rendererAvailable: TelegramDiamondView.isAvailable)
    }

    static func showsDiamond(for token: ApiToken, isGramWallet: Bool, rendererAvailable: Bool) -> Bool {
        isGramWallet && token.tokenId == TONCOIN_TOKEN_ID && rendererAvailable
    }

    private let token: ApiToken
    private let size: CGFloat
    private let shouldShowChain: Bool
    private let allowsDiamond: Bool

    public init(token: ApiToken, size: CGFloat = 60, shouldShowChain: Bool = true, allowsDiamond: Bool = true) {
        self.token = token
        self.size = size
        self.shouldShowChain = shouldShowChain
        self.allowsDiamond = allowsDiamond
    }

    @Environment(\.confirmationAssetFlight) private var flight

    public var body: some View {
        if allowsDiamond && Self.showsDiamond(for: token) {
            TelegramDiamondView(size: size)
        } else if shouldShowChain, !token.isNative, !token.isVenueToken, token.tokenId != STAKED_TON_TOKEN_ID, let flight {
            // As the icon shows a chain
            TokenHeroFlyingIcon(token: token, size: size, flight: flight)
        } else {
            Self.makeIcon(token: token, size: size, showsChain: shouldShowChain)
        }
    }

    fileprivate static let chainSize: CGFloat = 22
    fileprivate static let chainBorderWidth: CGFloat = 1.5
    fileprivate static let chainOffset = CGSize(width: 6, height: 2)

    fileprivate static func makeIcon(token: ApiToken, size: CGFloat, showsChain: Bool) -> some View {
        WUIIconViewToken(token: token, isWalletView: false, showldShowChain: showsChain,
            size: size, chainSize: chainSize, chainBorderWidth: chainBorderWidth,
            chainHorizontalOffset: chainOffset.width, chainVerticalOffset: chainOffset.height)
            .frame(width: size, height: size)
    }
}

/// The icon in a confirmation's header flying into the toast after the action: its chain flies off with it as an
/// attachment and fades on the way, as the toast's picture shows no chain
private struct TokenHeroFlyingIcon: View {
    @Environment(\.layoutDirection) private var layoutDirection
    let token: ApiToken
    let size: CGFloat
    @ObservedObject var flight: ConfirmationAssetFlight

    var body: some View {
        TokenHeroView.makeIcon(token: token, size: size, showsChain: !flight.areAttachmentsLifted)
            .overlay(alignment: .bottomTrailing) {
                // Where the icon draws its chain, past its corner
                let side = TokenHeroView.chainSize + TokenHeroView.chainBorderWidth * 2
                Color.clear
                    .frame(width: side, height: side)
                    .confirmationAssetAttachment()
                    .offset(x: TokenHeroView.chainOffset.width * (layoutDirection == .rightToLeft ? -1 : 1),
                            y: TokenHeroView.chainOffset.height)
            }
    }
}

/// UIKit counterpart for the scrolling token header.
public final class TokenHeroIconView: UIView {
    private let icon: IconView
    private let diamond: TelegramDiamondContainerView
    private var observations: Set<AnyCancellable> = []
    private var showsDiamond = false
    private var renderingVisible = true

    public init(size: CGFloat) {
        icon = IconView(size: size)
        diamond = TelegramDiamondContainerView(size: size)
        super.init(frame: .zero)
        translatesAutoresizingMaskIntoConstraints = false
        addSubview(icon)
        addSubview(diamond)
        icon.setChainSize(24, borderWidth: 1.5, horizontalOffset: 5, verticalOffset: 1.5)
        NSLayoutConstraint.activate([
            widthAnchor.constraint(equalToConstant: size),
            heightAnchor.constraint(equalToConstant: size),
        ])
        let environment = CardBackgroundAnimationEnvironment.shared
        environment.objectWillChange.sink { [weak self] in
            DispatchQueue.main.async { self?.updatePlayback() }
        }.store(in: &observations)
        environment.willSuspend.sink { [weak self] in
            self?.diamond.configure(active: false)
        }.store(in: &observations)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    public override func layoutSubviews() {
        super.layoutSubviews()
        icon.frame = bounds
        diamond.frame = bounds
    }

    public override func didMoveToWindow() {
        super.didMoveToWindow()
        updatePlayback()
    }

    public func configure(token: ApiToken) {
        showsDiamond = TokenHeroView.showsDiamond(for: token)
        isUserInteractionEnabled = showsDiamond
        icon.config(with: token, isStaking: false, isWalletView: false, shouldShowChain: true)
        icon.isHidden = showsDiamond
        diamond.isHidden = !showsDiamond
        updatePlayback()
    }

    public func setRenderingVisible(_ visible: Bool) {
        renderingVisible = visible
        updatePlayback()
    }

    private func updatePlayback() {
        let environment = CardBackgroundAnimationEnvironment.shared
        diamond.configure(active: showsDiamond && renderingVisible && window != nil && environment.applicationActive,
            animated: environment.diamondAnimationsEnabled)
    }
}
