#if DEBUG
import SwiftUI
import UIComponents
import UIKit
import WalletContext
import WalletCore

/// A bubble over every screen of a debug build that opens the demo menu, where the states of Futures, of long
/// operations and of the end of a confirmed action play on sample data. It can be dragged anywhere and rests at the
/// nearer side. It is off until the debug menu turns it on, so it covers nothing in other debug builds and their tests.
@MainActor enum DemoBubble {
    static let userDefaultsKey = "debug_demoBubble"

    private static var window: DemoBubbleWindow?
    private static var sceneActivationObserver: (any NSObjectProtocol)?

    static var isEnabled: Bool {
        UserDefaults.standard.bool(forKey: userDefaultsKey)
    }

    static func start() {
        setEnabled(isEnabled)
    }

    static func setEnabled(_ enabled: Bool) {
        guard enabled else {
            window?.isHidden = true
            return
        }
        if let window {
            window.isHidden = false
            return
        }
        // A cold launch starts it before its scene is in the foreground, so it attaches on activation
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        guard let scene = scenes.first(where: { $0.activationState == .foregroundActive })
            ?? scenes.first(where: { $0.activationState == .foregroundInactive }) else {
            attachOnSceneActivation()
            return
        }
        window = DemoBubbleWindow(windowScene: scene)
    }

    fileprivate static func openMenu() {
        guard let presenter = topViewController(), !(presenter is DemoMenuHostingController) else { return }
        let menu = DemoMenuHostingController(rootView: DemoMenuView())
        // A sheet raises what it shows, which swaps the grouped colors of its lists and, at its medium height, makes it
        // glass: the menu keeps the colors of a screen and stays opaque
        if #available(iOS 17.0, *) {
            menu.traitOverrides.userInterfaceLevel = .base
        }
        menu.view.backgroundColor = .systemGroupedBackground
        if let sheet = menu.sheetPresentationController {
            sheet.detents = [.medium(), .large()]
            sheet.prefersGrabberVisible = true
        }
        presenter.present(menu, animated: true)
    }

    private static func attachOnSceneActivation() {
        guard sceneActivationObserver == nil else { return }
        sceneActivationObserver = NotificationCenter.default.addObserver(
            forName: UIScene.didActivateNotification,
            object: nil,
            queue: .main
        ) { _ in
            Task { @MainActor in
                guard let observer = sceneActivationObserver else { return }
                NotificationCenter.default.removeObserver(observer)
                sceneActivationObserver = nil
                if isEnabled {
                    setEnabled(true)
                }
            }
        }
    }
}

private final class DemoMenuHostingController: UIHostingController<DemoMenuView> {}

extension View {
    /// A list of the demo menu, opaque in the colors of a screen's grouped list
    func demoMenuList() -> some View {
        listStyle(.insetGrouped)
            .scrollContentBackground(.hidden)
            .background(Color(uiColor: .systemGroupedBackground))
    }
}

private struct DemoMenuView: View {
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                FuturesDemoSection()
                Section {
                    NavigationLink("End of an action") {
                        SuccessToastSamplesView()
                    }
                    NavigationLink("Long operations") {
                        LongOperationDemosView()
                    }
                } header: {
                    Text("After the passcode")
                } footer: {
                    Text("Sample data over the current screen; nothing is sent.")
                }
            }
            .demoMenuList()
            .navigationTitle(Text("Demo"))
            .navigationBarTitleDisplayMode(.inline)
            .navigationBarItems(trailing: Button("", systemImage: "xmark", action: { dismiss() }))
        }
    }
}

/// A long operation from start to end on sample data: its banners, its marks in Activity and its toast at the end
private struct LongOperationDemosView: View {
    var body: some View {
        List {
            Section {
                play("Open that completes") { OperationSamples.startPerpsOrder(isClose: false, isFailing: false) }
                play("Open that fails") { OperationSamples.startPerpsOrder(isClose: false, isFailing: true) }
                play("Close and withdrawal") { OperationSamples.startPerpsOrder(isClose: true, isFailing: false) }
                play("Close that waits for confirmation") { OperationSamples.startPerpsOrder(isClose: true, isFailing: true) }
                play("Open paid by your latest transfer") { OperationSamples.runPerpsOrderOnLatestTransfer(isFailing: false) }
            } header: {
                Text("Futures")
            } footer: {
                Text("Each plays its steps from the passcode on, followed by the toast. The last one, without the toast, "
                    + "shows a clock on your latest transfer in Activity while it runs.")
            }
            Section {
                play("Waiting for its deposit") { OperationSamples.leavePerpsOrder(.waiting) }
                play("Waiting for confirmation") { OperationSamples.leavePerpsOrder(.needsConfirmation) }
                play("Stopped") { OperationSamples.leavePerpsOrder(.stopped) }
            } header: {
                Text("Futures order left in one state")
            } footer: {
                Text("For its banner and its status; it stays until removed.")
            }
            let addonSamples = DebugMenuAddons.hooks.all.flatMap(\.operationSamples)
            if !addonSamples.isEmpty {
                Section {
                    ForEach(Array(addonSamples.enumerated()), id: \.offset) { _, sample in
                        play(sample.title) { sample.start() }
                    }
                } header: {
                    Text("Add-ons")
                }
            }
            Section {
                Button("Remove the samples", role: .destructive) {
                    OperationSamples.clear()
                }
            } footer: {
                Text("Removes every sample here and the orders of the sample positions from the banners and Activity.")
            }
        }
        .demoMenuList()
        .navigationTitle("Long operations")
        .navigationBarTitleDisplayMode(.inline)
    }

    /// Closes the menu first, so what the sample shows is in sight
    @MainActor private func play(_ title: String, _ start: @escaping @MainActor () -> Void) -> some View {
        Button(title) {
            topViewController()?.dismiss(animated: true) {
                start()
            }
        }
    }
}

private final class DemoBubbleWindow: UIWindow {
    private static let size: CGFloat = 48
    private static let margin: CGFloat = 8

    private let bubble = UIView()
    private var restingCenter: CGPoint?

    /// A tap would otherwise make it key, and the app finds the screens to present on through the key window
    override var canBecomeKey: Bool { false }

    override init(windowScene: UIWindowScene) {
        super.init(windowScene: windowScene)
        // Over the app, its sheets and the toasts
        windowLevel = UIWindow.Level(rawValue: UIWindow.Level.normal.rawValue + 3)
        backgroundColor = .clear
        frame = windowScene.coordinateSpace.bounds

        bubble.bounds.size = CGSize(width: Self.size, height: Self.size)
        bubble.layer.cornerRadius = Self.size / 2
        bubble.backgroundColor = UIColor.black.withAlphaComponent(0.7)
        bubble.layer.shadowOpacity = 0.25
        bubble.layer.shadowRadius = 8
        bubble.layer.shadowOffset = CGSize(width: 0, height: 2)
        bubble.accessibilityLabel = "Demo"
        bubble.accessibilityTraits = .button
        bubble.isAccessibilityElement = true
        let icon = UIImageView(image: UIImage(systemName: "slider.horizontal.3"))
        icon.tintColor = .white
        icon.contentMode = .center
        icon.frame = bubble.bounds
        bubble.addSubview(icon)
        bubble.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(handleTap)))
        bubble.addGestureRecognizer(UIPanGestureRecognizer(target: self, action: #selector(handlePan)))
        addSubview(bubble)
        isHidden = false
    }

    @available(*, unavailable) required init?(coder: NSCoder) { nil }

    /// Only the bubble takes touches; the app under it takes the rest
    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        let hit = super.hitTest(point, with: event)
        return hit?.isDescendant(of: bubble) == true ? hit : nil
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        // A turn or a resize keeps it inside the window, at its side
        bubble.center = resting(near: restingCenter ?? CGPoint(x: .greatestFiniteMagnitude, y: bounds.midY))
        restingCenter = bubble.center
    }

    @objc private func handleTap() {
        DemoBubble.openMenu()
    }

    @objc private func handlePan(_ pan: UIPanGestureRecognizer) {
        let translation = pan.translation(in: self)
        bubble.center = CGPoint(x: bubble.center.x + translation.x, y: bubble.center.y + translation.y)
        pan.setTranslation(.zero, in: self)
        guard pan.state == .ended || pan.state == .cancelled else { return }
        let center = resting(near: bubble.center)
        restingCenter = center
        UIView.animate(withDuration: 0.3, delay: 0, usingSpringWithDamping: 0.8, initialSpringVelocity: 0) {
            self.bubble.center = center
        }
    }

    /// The nearest place at the left or the right side inside the safe area
    private func resting(near point: CGPoint) -> CGPoint {
        let area = bounds.inset(by: safeAreaInsets).insetBy(dx: Self.margin + Self.size / 2, dy: Self.margin + Self.size / 2)
        guard !area.isEmpty else { return CGPoint(x: bounds.midX, y: bounds.midY) }
        return CGPoint(x: point.x < bounds.midX ? area.minX : area.maxX, y: min(max(point.y, area.minY), area.maxY))
    }
}
#endif
