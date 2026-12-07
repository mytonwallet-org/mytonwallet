import Kingfisher
import Perception
import SwiftUI
import UIComponents
import WalletContext
import WalletCore

// MARK: - Dapp Folders Grid

/// The folder whose plate the folder transition hides while it draws the plate itself. Each folder reads it on its own,
/// so a change redraws the folders and not the whole Explore screen.
@Perceptible
final class DappFolderHiding {
    var categoryId: Int?
}

struct ExploreScreenDappFoldersView: View {
    let folders: [ExploreScreenDappFolderVM]
    let hiding: DappFolderHiding
    let onTapDapp: (_ site: ApiSite) -> Void
    let onTapMore: (_ categoryId: Int) -> Void

    private let spacingBetweenRows: Double = 20
    private let spacingBetweenColumns: Double = 16

    private var columns: [GridItem] {
        [GridItem(.adaptive(minimum: 160), spacing: spacingBetweenColumns)]
    }

    var body: some View {
        LazyVGrid(columns: columns, spacing: spacingBetweenRows) {
            ForEach(folders, id: \.categoryName) { folderVM in
                DappFolderView(vm: folderVM, hiding: hiding, onTapDapp: onTapDapp, onTapMore: onTapMore)
                    .shadow(style: .light)
            }
        }
    }
}

// MARK: - FolderView

struct DappFolderView: View {
    let vm: ExploreScreenDappFolderVM
    let hiding: DappFolderHiding
    let onTapDapp: (ApiSite) -> Void
    let onTapMore: (_ categoryId: Int) -> Void

    static let plateCornerRadius: CGFloat = 26

    private let edgesInset: Double = 12
    private let interItemSpacing: Double = 14
    private let pressedScale: Double = 0.85
    private let pressedSpring = Animation.spring(response: 0.3, dampingFraction: 0.7)
    /// The center of the "more" icons, which the folder sinks toward while they are pressed
    private let pressedAnchor = UnitPoint(x: 0.75, y: 0.75)

    @State private var isMorePressed = false

    var body: some View {
        WithPerceptionTracking {
            VStack(spacing: 0) {
                // MARK: Folder icons

                Grid(horizontalSpacing: interItemSpacing, verticalSpacing: interItemSpacing) {
                    switch vm.dapps {
                    case let .one(site):
                        dappsRow(site, nil)
                        emptyDappsRow()
                    case let .two(site1, site2):
                        dappsRow(site1, site2)
                        emptyDappsRow()
                    case let .three(site1, site2, site3):
                        dappsRow(site1, site2)
                        dappsRow(site3, nil)
                    case let .four(site1, site2, site3, lastItemVariant):
                        dappsRow(site1, site2)
                        additionalDappsRow(thirdSite: site3, lastItemVariant: lastItemVariant)
                    }
                }
                .padding(edgesInset)
                .aspectRatio(1, contentMode: .fit)
                .background { Color.air.folderFill }
                .innerStrokeOverlay(Color.air.groupedItem, cornerRadius: Self.plateCornerRadius, lineWidth: 1, clipToStroke: true)
                .background(DappFolderAnchor(categoryId: vm.categoryId, part: .plate))
                .scaleEffect(isMorePressed ? pressedScale : 1, anchor: pressedAnchor)
                .animation(pressedSpring, value: isMorePressed)
                .opacity(hiding.categoryId == vm.categoryId ? 0 : 1)

                Spacer().frame(height: 6)

                // MARK: Folder name

                Text(vm.categoryName)
                    .textStyle(.captionEmphasized)
                    .frame(height: 12)
            }
        }
    }

    private func dappsRow(_ site1: ApiSite, _ site2: ApiSite?) -> some View {
        GridRow {
            dappImage(site1)

            if let site2 {
                dappImage(site2)
            } else {
                GridCellPlaceholder()
            }
        }
    }

    private func emptyDappsRow() -> some View {
        GridRow { GridCellPlaceholder(); GridCellPlaceholder() }
    }

    private func additionalDappsRow(thirdSite: ApiSite,
                                    lastItemVariant: ExploreScreenDappFolderVM.LastItemVariant) -> some View {
        GridRow {
            dappImage(thirdSite)

            switch lastItemVariant {
            case let .singleDapp(fourthSite):
                dappImage(fourthSite)

            case let .moreDapps(moreDapps):
                MoreDappsView(sites: [moreDapps.first, moreDapps.second] + moreDapps.rest,
                              categoryId: vm.categoryId,
                              isPressed: $isMorePressed,
                              onTap: { onTapMore(vm.categoryId) })
                    .padding(3)
            }
        }
    }

    private func dappImage(_ site: ApiSite) -> some View {
        DappImageView(site: site, categoryId: vm.categoryId, onTap: { onTapDapp(site) })
    }
}

// MARK: - More Dapps View

extension DappFolderView {
    private struct DappImageView: View {
        let site: ApiSite
        let categoryId: Int
        let onTap: @MainActor () -> Void

        private let cornerRadius: CGFloat = 18

        var body: some View {
            if let url = URL(string: site.icon) {
                KFImage(url).resizable()
                    .loadDiskFileSynchronously(false)
                    .aspectRatio(contentMode: .fill)
                    .onTapWithHighlightInScroll(action: onTap)
                    .clipShape(.rect(cornerRadius: cornerRadius))
                    .background(DappFolderAnchor(categoryId: categoryId,
                                                 part: .icon(siteURL: site.url, cornerRadius: cornerRadius)))
            } else {
                GridCellPlaceholder()
            }
        }
    }

    /// Show 4x4 grid of images for 2-4 Dapps
    private struct MoreDappsView: View {
        let sites: [ApiSite]
        let categoryId: Int
        @Binding var isPressed: Bool
        let onTap: @MainActor () -> Void

        private let interItemSpacing: Double = 6
        private let iconCornerRadius: CGFloat = 7

        var body: some View {
            Grid(horizontalSpacing: interItemSpacing, verticalSpacing: interItemSpacing) {
                GridRow {
                    siteImage(sites[at: 0])
                    siteImage(sites[at: 1])
                }
                GridRow {
                    siteImage(sites[at: 2])
                    siteImage(sites[at: 3])
                }
            }
            .onTap(isPressedBinding: $isPressed, action: onTap)
            .accessibilityElement(children: .ignore)
            .accessibilityAddTraits(.isButton)
            .accessibilityLabel(lang("More"))
            .accessibilityIdentifier("explore_category_more")
        }

        @ViewBuilder private func siteImage(_ site: ApiSite?) -> some View {
            if let site, let url = URL(string: site.icon) {
                KFImage(url).resizable()
                    .loadDiskFileSynchronously(false)
                    .aspectRatio(contentMode: .fill)
                    .highlightOverlay(isPressed)
                    .clipShape(.rect(cornerRadius: iconCornerRadius))
                    .background(DappFolderAnchor(categoryId: categoryId,
                                                 part: .icon(siteURL: site.url, cornerRadius: iconCornerRadius)))
            } else {
                GridCellPlaceholder()
            }
        }
    }
}

// MARK: - Anchors

/// Where a folder's plate or one of its icons is on screen, for the transition that opens the folder into its list
final class DappFolderAnchorView: UIView {
    enum Part {
        case plate
        /// An icon, rounded as the folder draws it
        case icon(siteURL: String, cornerRadius: CGFloat)
    }

    fileprivate(set) var categoryId = 0
    fileprivate(set) var part = Part.plate
}

private struct DappFolderAnchor: UIViewRepresentable {
    let categoryId: Int
    let part: DappFolderAnchorView.Part

    func makeUIView(context: Context) -> DappFolderAnchorView {
        let view = DappFolderAnchorView()
        view.isUserInteractionEnabled = false
        return view
    }

    func updateUIView(_ view: DappFolderAnchorView, context: Context) {
        view.categoryId = categoryId
        view.part = part
    }
}
