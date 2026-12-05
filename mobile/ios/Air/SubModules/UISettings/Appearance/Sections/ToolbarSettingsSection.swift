import Perception
import SwiftUI
import UIComponents
import WalletContext
import WalletCore

/// The home screen's top bar, the actions under the wallet card and the toolbar as they are, to arrange by tapping
/// and dragging
struct ToolbarSettingsSection: View {
    private static let layoutAnimation = Animation.spring(response: 0.42, dampingFraction: 0.8)

    @State private var configuration = ToolbarSettings.configuration()
    @State private var areTabsCustomized = AppTabsArrangement.arranger.areTabsCustomized
    /// Changes when the preview needs another height
    @State private var previewLayout = 0

    var body: some View {
        WithPerceptionTracking {
            InsetSection(dividersTrailingInset: IOS_26_MODE_ENABLED ? 16 : 0) {
                InsetCell(horizontalPadding: 0, verticalPadding: 0) {
                    ToolbarsPreview(
                        configuration: configuration,
                        account: AccountStore.account,
                        layout: previewLayout
                    ) {
                        withAnimation(Self.layoutAnimation) {
                            previewLayout += 1
                        }
                    }
                }
                if configuration != HomeToolbarConfiguration() || areTabsCustomized {
                    InsetButtonCell(horizontalPadding: 16, verticalPadding: 0, action: reset) {
                        Text(lang("Reset"))
                            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    }
                    .accessibilityIdentifier("appearance.toolbar.reset")
                }
            } header: {
                Text(lang("Toolbars and Buttons"))
            } footer: {
                Text(lang("$toolbar_settings_hint"))
            }
            .onReceive(NotificationCenter.default.publisher(for: ToolbarSettings.didChangeNotification)) { _ in
                withAnimation(Self.layoutAnimation) {
                    configuration = ToolbarSettings.configuration()
                }
            }
            .onReceive(NotificationCenter.default.publisher(for: AppTabsArrangement.didChangeNotification)) { _ in
                withAnimation(Self.layoutAnimation) {
                    areTabsCustomized = AppTabsArrangement.arranger.areTabsCustomized
                }
            }
        }
    }

    /// Puts the buttons, the toolbar and the tabs back as the app has them
    private func reset() {
        ToolbarSettings.setConfiguration(HomeToolbarConfiguration())
        AppTabsArrangement.arranger.resetTabs()
    }
}

private struct ToolbarsPreview: UIViewRepresentable {
    var configuration: HomeToolbarConfiguration
    var account: MAccount?
    var layout: Int
    var onHeightChange: () -> Void

    func makeUIView(context: Context) -> ToolbarsPreviewView {
        ToolbarsPreviewView()
    }

    func updateUIView(_ view: ToolbarsPreviewView, context: Context) {
        view.onHeightChange = onHeightChange
        view.configure(account: account)
        view.setConfiguration(configuration, animated: view.window != nil)
    }

    static func dismantleUIView(_ view: ToolbarsPreviewView, coordinator: ()) {
        view.onHeightChange = nil
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView: ToolbarsPreviewView, context: Context) -> CGSize? {
        guard let width = proposal.width else { return nil }
        return CGSize(width: width, height: uiView.getPreferredHeight(width: width))
    }
}
