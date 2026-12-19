import SwiftUI
import WalletContext
import WalletCore

/// What an action moves, as its confirmation and its toast picture it
public enum ConfirmationAsset {
    case token(ApiToken)
    /// An NFT, or nil for one a dapp names without its data
    case nft(ApiNft?)
}

extension EnvironmentValues {
    /// The confirmation's header is flying into the toast after its action, and its assets spin, ending after this long;
    /// nil while they stand still
    @Entry public var confirmationAssetsSpin: TimeInterval? = nil
    /// Where the header's assets stand, for the transition after the action to fly them into its toast
    @Entry public var confirmationAssetFlight: ConfirmationAssetFlight? = nil
    /// The place in the header's row of the asset a view is in, which its attachments belong to
    @Entry public var confirmationAssetIndex = 0
}

/// The assets of a confirmation's header on their way into the toast after the action, as Telegram's gift flies from its
/// sheet into the chat: where each stands in the header, and whether they have left it, copies of them flying on in their
/// place
@MainActor
public final class ConfirmationAssetFlight: ObservableObject {
    /// The name of the coordinate space of the view that hosts the header, which the frames are in
    public nonisolated static let coordinateSpace = "confirmationAssetFlight"
    /// Each asset's frame by its place in the header's row
    public fileprivate(set) var frames: [Int: CGRect] = [:]
    /// Each asset's corner radius by its place, as a row of overlapping assets tells it, so each keeps its shape apart from
    /// the others as it changes into its shape in the toast
    public fileprivate(set) var cornerRadii: [Int: CGFloat] = [:]
    /// What stands on an asset without spinning with it, such as a position's leverage, which flies off with it and fades
    /// on the way, by the asset's place
    public fileprivate(set) var attachments: [Int: CGRect] = [:]
    @Published public var isLifted = false
    /// The attachments have left the header a moment before the assets, so the stills of the assets show them alone
    @Published public var areAttachmentsLifted = false

    public init() {}
}

public extension View {
    /// Spins about its upright axis while the confirmation's header it is in flies into the toast after the action:
    /// `turns` times, as a coin three times and an NFT once, turning like a card, setting off `index` steps after the
    /// first of a row of them, so a row spins in a wave, and all ending together. A row of overlapping assets gives each
    /// one's `cornerRadius`, for the flight to keep its shape apart from the others.
    func confirmationAssetSpin(turns: Double, index: Int = 0, cornerRadius: CGFloat? = nil) -> some View {
        modifier(ConfirmationAssetSpin(turns: turns, index: index, cornerRadius: cornerRadius))
    }

    /// Stands on the asset at `index`, or on the asset it is in, without spinning with it, as a position's leverage on
    /// its coin or a token's chain: it flies off with the asset into the toast after the action and fades on the way
    func confirmationAssetAttachment(of index: Int? = nil) -> some View {
        modifier(ConfirmationAssetAttachment(index: index))
    }
}

private struct ConfirmationAssetAttachment: ViewModifier {
    @Environment(\.confirmationAssetFlight) private var flight
    @Environment(\.confirmationAssetIndex) private var assetIndex
    let index: Int?

    func body(content: Content) -> some View {
        if let flight {
            content.modifier(ConfirmationAssetLift(flight: flight, index: index ?? assetIndex, isAttachment: true))
        } else {
            content
        }
    }
}

private struct ConfirmationAssetSpin: ViewModifier {
    @Environment(\.confirmationAssetsSpin) private var spin
    @Environment(\.confirmationAssetFlight) private var flight
    let turns: Double
    let index: Int
    let cornerRadius: CGFloat?

    func body(content: Content) -> some View {
        let delay = Double(index) * 0.1
        let spinning = content
            .environment(\.confirmationAssetIndex, index)
            .rotation3DEffect(.degrees(spin == nil ? 0 : 360 * turns), axis: (x: 0, y: 1, z: 0), perspective: 0.5)
            // Picking up speed gently, then slowing into place
            .animation(.timingCurve(0.45, 0, 0.25, 1, duration: max((spin ?? 1) - delay, 0.3)).delay(delay),
                       value: spin == nil)
        if let flight {
            spinning.modifier(
                ConfirmationAssetLift(flight: flight, index: index, isAttachment: false, cornerRadius: cornerRadius)
            )
        } else {
            spinning
        }
    }
}

/// Tells the flight where the asset stands, outside its spin, and hides it once a copy flies on in its place
private struct ConfirmationAssetLift: ViewModifier {
    @ObservedObject var flight: ConfirmationAssetFlight
    let index: Int
    let isAttachment: Bool
    var cornerRadius: CGFloat?

    func body(content: Content) -> some View {
        content
            .onGeometryChange(for: CGRect.self, of: { $0.frame(in: .named(ConfirmationAssetFlight.coordinateSpace)) }) {
                if isAttachment {
                    flight.attachments[index] = $0
                } else {
                    flight.frames[index] = $0
                    flight.cornerRadii[index] = cornerRadius
                }
            }
            .opacity((isAttachment ? flight.areAttachmentsLifted : flight.isLifted) ? 0 : 1)
    }
}

/// The top of a confirmation above the passcode, as a dapp's transfer has it: an icon, a large title, and a line under
/// it, such as where the assets go
public struct ConfirmationHero<Icon: View, Title: View, Caption: View>: View {
    private let icon: Icon
    private let title: Title
    private let caption: Caption

    public init(
        @ViewBuilder icon: () -> Icon,
        @ViewBuilder title: () -> Title,
        @ViewBuilder caption: () -> Caption
    ) {
        self.icon = icon()
        self.title = title()
        self.caption = caption()
    }

    public var body: some View {
        VStack(spacing: 16) {
            icon
                .zIndex(1)
            VStack(spacing: 12) {
                title
                    .frame(minHeight: 42)
                caption
            }
        }
        .frame(maxWidth: .infinity)
        .frame(minHeight: 172)
        .padding(.horizontal, 16)
        .padding(.vertical, 33)
        .multilineTextAlignment(.center)
    }
}

public extension ConfirmationHero where Caption == EmptyView {
    init(@ViewBuilder icon: () -> Icon, @ViewBuilder title: () -> Title) {
        self.init(icon: icon, title: title, caption: { EmptyView() })
    }
}

/// The assets an action moves at 80 pt: one alone, Gram as Telegram's diamond, and up to ten overlapping, each ringed
/// in the sheet's background and closer together when there are more than three
public struct ConfirmationAssetIcons: View {
    private static let size: CGFloat = 80
    /// The ring of the sheet's color around each of several assets, which sets one apart from the one under it
    static let ringWidth: CGFloat = 2

    private let assets: [ConfirmationAsset]

    public init(_ assets: [ConfirmationAsset]) {
        self.assets = Array(assets.prefix(10))
    }

    public var body: some View {
        GeometryReader { geometry in
            let preferredStep: CGFloat = assets.count > 3 ? 28 : 56
            let step = min(preferredStep, max(0, (geometry.size.width - Self.size) / CGFloat(max(assets.count - 1, 1))))
            HStack(spacing: step - Self.size) {
                ForEach(assets.indices, id: \.self) { index in
                    makeIcon(assets[index], allowsDiamond: assets.count == 1)
                        .accessibilityHidden(!(assets.count == 1 && isDiamond(assets[index])))
                        .overlay {
                            if assets.count > 1 {
                                RoundedRectangle(cornerRadius: getCornerRadius(for: assets[index]))
                                    .strokeBorder(Color.air.sheetBackground, lineWidth: Self.ringWidth)
                            }
                        }
                        .confirmationAssetSpin(turns: isNft(assets[index]) ? 1 : 3, index: index,
                                               cornerRadius: getCornerRadius(for: assets[index]))
                }
            }
            .frame(maxWidth: .infinity)
        }
        .frame(height: Self.size)
    }

    private func isNft(_ asset: ConfirmationAsset) -> Bool {
        if case .nft = asset { return true }
        return false
    }

    private func isDiamond(_ asset: ConfirmationAsset) -> Bool {
        if case .token(let token) = asset { return TokenHeroView.showsDiamond(for: token) }
        return false
    }

    @ViewBuilder
    private func makeIcon(_ asset: ConfirmationAsset, allowsDiamond: Bool) -> some View {
        switch asset {
        case .token(let token):
            TokenHeroView(token: token, size: Self.size, shouldShowChain: false, allowsDiamond: allowsDiamond)
        case .nft(let nft):
            ConfirmationNftImage(nft: nft)
                .frame(width: Self.size, height: Self.size)
                .clipShape(.rect(cornerRadius: getCornerRadius(for: asset)))
        }
    }

    private func getCornerRadius(for asset: ConfirmationAsset) -> CGFloat {
        switch asset {
        case .token: Self.size / 2
        case .nft: 16
        }
    }
}

/// An NFT's picture filling a square, or the picture of a missing one
struct ConfirmationNftImage: View {
    let nft: ApiNft?

    var body: some View {
        if let nft {
            NftImage(nft: nft, animateIfPossible: false, contentMode: .fill)
        } else {
            Image.airBundle("NoNftImage2")
                .resizable()
                .scaledToFill()
        }
    }
}

/// A confirmation's large title: in full, or with `emphasized` set off in it and the rest smaller in gray, as the
/// count in "2 transfers"
public struct ConfirmationTitle: View {
    private let title: String
    private let emphasized: String?

    public init(_ title: String, emphasized: String? = nil) {
        self.title = title
        self.emphasized = emphasized
    }

    /// An NFT's name, with its number after "#" in gray
    public init(nftName name: String) {
        let suffixRange = name.range(of: #"\s+#[0-9]+$"#, options: .regularExpression)
        self.init(name, emphasized: suffixRange.map { String(name[..<$0.lowerBound]) })
    }

    public var body: some View {
        var attributed = AttributedString(title)
        attributed.font = .system(size: emphasized == nil ? 30 : 24, weight: .bold)
        attributed.foregroundColor = emphasized == nil ? Color.primary : Color.air.secondaryLabel
        if let emphasized, let range = attributed.range(of: emphasized) {
            attributed[range].font = .system(size: 30, weight: .bold)
            attributed[range].foregroundColor = .primary
        }
        return Text(attributed)
            .lineLimit(2)
            .minimumScaleFactor(0.7)
    }
}

/// An amount as a confirmation's large title, its fraction and symbol in gray
public struct ConfirmationAmountTitle: View {
    private let amount: TokenAmount
    private let shouldShowPlus: Bool
    private let shouldShowMinus: Bool
    private let preset: AdaptivePreset<ApiToken>?

    public init(_ amount: TokenAmount, shouldShowPlus: Bool = false, shouldShowMinus: Bool = false, preset: AdaptivePreset<ApiToken>? = .defaultAdaptive) {
        self.amount = amount
        self.shouldShowPlus = shouldShowPlus
        self.shouldShowMinus = shouldShowMinus
        self.preset = preset
    }

    public var body: some View {
        AmountText(
            amount: amount,
            format: .init(preset: preset, showPlus: shouldShowPlus, showMinus: shouldShowMinus, roundHalfUp: false),
            integerFont: .compactRounded(ofSize: 34, weight: .bold),
            fractionFont: .compactRounded(ofSize: 28, weight: .bold),
            symbolFont: .compactRounded(ofSize: 28, weight: .bold),
            integerColor: .label,
            fractionColor: .air.secondaryLabel,
            symbolColor: .air.secondaryLabel
        )
        .lineLimit(1)
        .minimumScaleFactor(0.6)
    }
}
