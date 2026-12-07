import SwiftUI
import WalletContext
import WalletCore

public extension WTextStyle {
    /// The text of the toast after a confirmed action, and its emphasized parts such as amounts and names
    static var successToast: WTextStyle { .supporting }
    static var successToastEmphasized: WTextStyle { .supportingStrong }
}

extension EnvironmentValues {
    /// What the action did, the first line of its toast
    @Entry var successToastTitle: String? = nil
    /// A tap on the toast opens the details of what it tells, and a chevron ends it
    @Entry var successToastOpensDetails = false
    /// Where the toast's picture stands, for the header's assets to fly into it
    @Entry var successToastPicture: SuccessToastPicture? = nil
}

/// The toast's picture as the header's assets fly into it: where it stands and each asset in it, and whether it shows
/// yet, as it waits for the assets to land, and the text, as it waits for the toast to open
@MainActor
final class SuccessToastPicture: ObservableObject {
    /// The name of the coordinate space of the view that hosts the toast, which the frames are in
    nonisolated static let coordinateSpace = "successToastPicture"
    var frame: CGRect?
    /// Each asset's frame by its place in the picture
    var assetFrames: [Int: CGRect] = [:]
    /// Each asset's corner radius by its place in the picture
    var assetCornerRadii: [Int: CGFloat] = [:]
    @Published var isHidden = false
    @Published var isTextHidden = false
}

/// What the toast after a confirmed action says, laid out as the Agent's overlay toast with a picture: the picture 16 pt
/// in, the text 16 pt after it in 14 pt white, and 24 pt to the end, or a chevron 16 pt from it when a tap opens the
/// details. As Telegram's toast with a title, what the action did comes first in bold and `message`, set in
/// `.successToast`, on the line under it; without a title the message takes both lines.
public struct SuccessToastSummary<Picture: View>: View {
    @Environment(\.successToastTitle) private var title
    @Environment(\.successToastOpensDetails) private var opensDetails
    private let message: Text
    private let picture: Picture

    public init(_ message: Text, @ViewBuilder picture: () -> Picture) {
        self.message = message
        self.picture = picture()
    }

    public var body: some View {
        HStack(spacing: 16) {
            picture
                .modifier(SuccessToastPictureSlot(index: nil))
            HStack(spacing: ToastChevron.spacing) {
                VStack(alignment: .leading, spacing: 0) {
                    if let title {
                        Text(title)
                            .textStyle(.successToastEmphasized)
                            .lineLimit(1)
                    }
                    message
                        .textStyle(.successToast)
                        .lineLimit(title == nil ? 2 : 1)
                        .truncationMode(.middle)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .foregroundStyle(.white)
                .frame(maxWidth: .infinity, alignment: .leading)
                if opensDetails {
                    Image(systemName: "chevron.forward")
                        .font(.system(size: ToastChevron.pointSize, weight: .semibold))
                        .foregroundStyle(.white.opacity(ToastChevron.opacity))
                }
            }
            .modifier(SuccessToastTextReveal())
        }
        .padding(.leading, 16)
        .padding(.trailing, opensDetails ? ToastChevron.trailingInset : 24)
        // Two lines get a little more room than the toast's least height leaves them
        .padding(.vertical, 10)
        .frame(minHeight: 50)
        .accessibilityElement(children: .combine)
    }
}

/// The picture of what an action moves: a token's round icon or an NFT's rounded image, as Telegram's toast with an
/// image draws it, and for several assets up to three of them overlapping, each cut away around the next as the
/// confirmation's header draws them
public struct SuccessToastAssets: View {
    private static let size: CGFloat = 26
    /// Between the left edges of overlapping assets
    private static let step: CGFloat = 14
    static let gap: CGFloat = 1.5

    private let assets: [ConfirmationAsset]

    public init(_ assets: [ConfirmationAsset]) {
        self.assets = Array(assets.prefix(3))
    }

    public var body: some View {
        HStack(spacing: Self.step - Self.size) {
            ForEach(assets.indices, id: \.self) { index in
                makeImage(assets[index])
                    .frame(width: Self.size, height: Self.size)
                    .modifier(SuccessToastPictureSlot(index: index, cornerRadius: getCornerRadius(assets[index])))
                    .clipShape(makeShape(assets[index], inset: 0))
                    .mask {
                        if index + 1 < assets.count {
                            Rectangle()
                                .overlay(alignment: .leading) {
                                    makeShape(assets[index + 1], inset: -Self.gap)
                                        .frame(width: Self.size + Self.gap * 2, height: Self.size + Self.gap * 2)
                                        .offset(x: Self.step - Self.gap)
                                        .blendMode(.destinationOut)
                                }
                                .compositingGroup()
                        } else {
                            Rectangle()
                        }
                    }
            }
        }
        .accessibilityHidden(true)
    }

    @ViewBuilder
    private func makeImage(_ asset: ConfirmationAsset) -> some View {
        switch asset {
        case .token(let token):
            WUIIconViewToken(token: token, isWalletView: false, showldShowChain: false, size: Self.size, chainSize: 0,
                             chainBorderWidth: 0, chainHorizontalOffset: 0, chainVerticalOffset: 0)
        case .nft(let nft):
            ConfirmationNftImage(nft: nft)
        }
    }

    /// Round for a token, and rounded by 8 pt for an NFT, as the image of Telegram's toast
    private func makeShape(_ asset: ConfirmationAsset, inset: CGFloat) -> RoundedRectangle {
        switch asset {
        case .token: RoundedRectangle(cornerRadius: getCornerRadius(asset) - inset, style: .circular)
        case .nft: RoundedRectangle(cornerRadius: getCornerRadius(asset) - inset, style: .continuous)
        }
    }

    private func getCornerRadius(_ asset: ConfirmationAsset) -> CGFloat {
        switch asset {
        case .token: Self.size / 2
        case .nft: 8
        }
    }
}

/// Tells the toast's picture where the picture, or one asset in it, stands, and keeps the picture hidden while the
/// header's assets fly into it
private struct SuccessToastPictureSlot: ViewModifier {
    @Environment(\.successToastPicture) private var picture
    /// The asset's place in the picture, or nil for the whole picture
    let index: Int?
    var cornerRadius: CGFloat?

    func body(content: Content) -> some View {
        if let picture {
            content.modifier(SuccessToastPictureTracking(picture: picture, index: index, cornerRadius: cornerRadius))
        } else {
            content
        }
    }
}

private struct SuccessToastPictureTracking: ViewModifier {
    @ObservedObject var picture: SuccessToastPicture
    let index: Int?
    let cornerRadius: CGFloat?

    func body(content: Content) -> some View {
        content
            .onGeometryChange(for: CGRect.self, of: { $0.frame(in: .named(SuccessToastPicture.coordinateSpace)) }) { frame in
                if let index {
                    picture.assetFrames[index] = frame
                    picture.assetCornerRadii[index] = cornerRadius
                } else {
                    picture.frame = frame
                }
            }
            .opacity(index == nil && picture.isHidden ? 0 : 1)
    }
}

/// Keeps the toast's text hidden while the toast opens
private struct SuccessToastTextReveal: ViewModifier {
    @Environment(\.successToastPicture) private var picture

    func body(content: Content) -> some View {
        if let picture {
            content.modifier(SuccessToastTextTracking(picture: picture))
        } else {
            content
        }
    }
}

private struct SuccessToastTextTracking: ViewModifier {
    @ObservedObject var picture: SuccessToastPicture

    func body(content: Content) -> some View {
        content.opacity(picture.isTextHidden ? 0 : 1)
    }
}
