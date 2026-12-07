import UIKit
import UIPasscode
import UIComponents
import WalletCore
import WalletContext

@MainActor
final class AirAppLockCoordinator: NSObject {
    private enum LockMode: Equatable {
        case launch
        case app
    }

    private let rootStateCoordinator: RootStateCoordinator
    private weak var unlockViewController: UnlockVC?
    private var lockMode: LockMode?
    private var canAuthorizeLaunchUnlock = false
    private var canTryBiometrics = false

    private var didResolveUnlockPresentationDecision = false
    private var didPresentLaunchUnlock = false
    private var didRequestLaunchUnlockBiometric = false
    private var didAuthorizeLaunchUnlock = false
    private var isInitialRouteReady = false
    private var pendingLaunchPresentationCompletions: [() -> Void] = []

    var onUnlock: (() -> Void)?

    private(set) var isAppUnlocked = false

    init(rootStateCoordinator: RootStateCoordinator = .shared) {
        self.rootStateCoordinator = rootStateCoordinator
        super.init()
        NotificationCenter.default.addObserver(self, selector: #selector(willEnterForeground), name: UIApplication.willEnterForegroundNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(appDidBecomeActive), name: UIApplication.didBecomeActiveNotification, object: nil)
    }

    // UI tests: mtw://e2e-unlock (Deeplink.e2eUnlock, parsed in DEBUG builds only).
    // The passcode is entered as if typed once the lock screen takes input, within
    // 30 s of the link. A link that arrives while the app is unlocked is dropped, and
    // a pending one is dropped on unlock, so it never opens a later lock screen.
    #if DEBUG
    private var e2ePasscode: (value: String, receivedAt: Date)?
    #endif

    func e2eUnlock(passcode: String) {
        #if DEBUG
        guard !isAppUnlocked else { return }
        e2ePasscode = (passcode, Date())
        applyE2EPasscode()
        #endif
    }

    private func applyE2EPasscode() {
        #if DEBUG
        guard let pending = e2ePasscode else { return }
        guard !isAppUnlocked, Date().timeIntervalSince(pending.receivedAt) <= 30 else {
            e2ePasscode = nil
            return
        }
        if unlockViewController?.passcodeScreenView?.enterPasscodeForUITests(pending.value) == true {
            e2ePasscode = nil
        }
        #endif
    }

    private func dropE2EPasscode() {
        #if DEBUG
        e2ePasscode = nil
        #endif
    }

    func beginLaunchUnlockIfNeeded() {
        canAuthorizeLaunchUnlock = false
        isAppUnlocked = false
        isInitialRouteReady = false
        didResolveUnlockPresentationDecision = false
        didPresentLaunchUnlock = false
        didRequestLaunchUnlockBiometric = false
        didAuthorizeLaunchUnlock = false
        lockMode = nil
        unlockViewController = nil
        pendingLaunchPresentationCompletions.removeAll()

        if DebugBypassLockscreen.isEnabled {
            resolveUnlockPresentationDecision(mark: "splash.afterUnlock.skipLock", result: "debugBypass")
            isAppUnlocked = true
            rootStateCoordinator.hideUnlockState()
            return
        }

        let supportsAppLock = AuthSupport.accountsSupportAppLock
        let needsAccountUpgrade = supportsAppLock && AuthSupport.hasPendingMultichainUpgrade
        guard supportsAppLock,
              AppStorageHelper.autolockOption != .never || needsAccountUpgrade else {
            resolveUnlockPresentationDecision(mark: "splash.afterUnlock.skipLock", result: "lockDisabled")
            isAppUnlocked = true
            rootStateCoordinator.hideUnlockState()
            return
        }

        resolveUnlockPresentationDecision(mark: "splash.afterUnlock.presentUnlock", result: "presentUnlock")
        rootStateCoordinator.transition(to: .unlock, animationDuration: nil)
        lockMode = .launch
        canAuthorizeLaunchUnlock = !needsAccountUpgrade

        let unlockVC = AppLockUnlockVC(
            mode: .launch,
            onDone: { [weak self] _ in
                guard let self else { return }
                self.didAuthorizeLaunchUnlock = true
                self.completeLaunchUnlockIfPossible()
            },
            onSignOutRequested: { [weak self] in
                guard let self else { return }
                try await self.removeAllWalletsFromLockScreen()
            },
        )
        unlockVC.modalPresentationStyle = .overFullScreen
        unlockVC.modalTransitionStyle = .crossDissolve
        unlockVC.modalPresentationCapturesStatusBarAppearance = true
        unlockVC.loadViewIfNeeded()
        unlockVC.passcodeScreenView.isUserInteractionEnabled = false
        unlockViewController = unlockVC
        present(unlockVC, animated: true) {
            self.didPresentLaunchUnlock = true
            #if DEBUG
            StartupTrace.mark("splash.unlock.presented")
            #endif
            let pendingLaunchPresentationCompletions = self.pendingLaunchPresentationCompletions
            self.pendingLaunchPresentationCompletions.removeAll()
            pendingLaunchPresentationCompletions.forEach { $0() }
            self.enableLaunchUnlockIfPossible()
        }
    }

    func bridgeDidBecomeReady() {
        canAuthorizeLaunchUnlock = true
        enableLaunchUnlockIfPossible()
    }

    func markInitialRouteReady() {
        isInitialRouteReady = true
        completeLaunchUnlockIfPossible()
    }

    func performAfterLaunchUnlockPresentation(_ action: @escaping () -> Void) {
        guard lockMode == .launch, !didPresentLaunchUnlock else {
            action()
            return
        }
        pendingLaunchPresentationCompletions.append(action)
    }

    func lockApp(animated: Bool) {
        if DebugBypassLockscreen.isEnabled {
            unlockViewController?.dismiss(animated: false)
            unlockViewController = nil
            lockMode = nil
            isAppUnlocked = true
            rootStateCoordinator.hideUnlockState()
            return
        }

        guard AuthSupport.accountsSupportAppLock else { return }
        guard lockMode == nil else { return }

        isAppUnlocked = false
        lockMode = .app
        // The window of the toast after a confirmation is above the lock screen, and the banners show the operation after
        // unlocking
        SuccessToastOverlay.dismiss()
        OperationToastController.shared.hide(animated: false)
        rootStateCoordinator.transition(to: .unlock, animationDuration: nil)

        // Separate, so a slow SDK can't hold back the lock screen
        Task { await WalletCoreAddons.appDidLock() }
        Task { [weak self] in
            await AuthSupport.invalidateSessions()
            guard let self, self.lockMode == .app else { return }
            self.presentAppUnlock(animated: animated)
        }
    }

    private func presentAppUnlock(animated: Bool) {
        let unlockVC = AppLockUnlockVC(
            mode: .app,
            onDone: { [weak self] _ in
                guard let self else { return }
                self.unlockViewController = nil
                self.lockMode = nil
                self.rootStateCoordinator.hideUnlockState()
                self.isAppUnlocked = true
                self.dropE2EPasscode()
                self.onUnlock?()
            },
            onSignOutRequested: { [weak self] in
                guard let self else { return }
                try await self.removeAllWalletsFromLockScreen()
            }
        )
        unlockVC.modalPresentationStyle = .overFullScreen
        unlockVC.modalTransitionStyle = .crossDissolve
        unlockVC.modalPresentationCapturesStatusBarAppearance = true
        unlockVC.loadViewIfNeeded()
        unlockViewController = unlockVC

        present(unlockVC, animated: animated) {
            self.tryBiometricsIfPossible()
            self.applyE2EPasscode()
        }
    }

    func reset() {
        unlockViewController?.dismiss(animated: false)
        unlockViewController = nil
        lockMode = nil
        canAuthorizeLaunchUnlock = false
        canTryBiometrics = false
        didResolveUnlockPresentationDecision = false
        didPresentLaunchUnlock = false
        didRequestLaunchUnlockBiometric = false
        didAuthorizeLaunchUnlock = false
        isInitialRouteReady = false
        pendingLaunchPresentationCompletions.removeAll()
        isAppUnlocked = false
        dropE2EPasscode()
        rootStateCoordinator.hideUnlockState()
    }

    private func removeAllWalletsFromLockScreen() async throws {
        try await AccountStore.resetAccounts()
        reset()
        // With no wallets left there is nothing to lock; the next wallet's deeplinks and dapp requests need this to flow
        isAppUnlocked = true
    }

    private func completeLaunchUnlockIfPossible() {
        guard lockMode == .launch else { return }
        guard didAuthorizeLaunchUnlock, isInitialRouteReady else { return }

        StartupTrace.mark("splash.afterUnlock.completed")
        isAppUnlocked = true
        dropE2EPasscode()
        lockMode = nil
        didPresentLaunchUnlock = false
        didRequestLaunchUnlockBiometric = false
        didAuthorizeLaunchUnlock = false
        rootStateCoordinator.hideUnlockState()

        let dismissingUnlockViewController = unlockViewController
        unlockViewController = nil
        dismissingUnlockViewController?.dismiss(animated: true) {
            self.onUnlock?()
        }
    }

    private func resolveUnlockPresentationDecision(mark: String, result: String) {
        guard !didResolveUnlockPresentationDecision else { return }
        didResolveUnlockPresentationDecision = true
        StartupTrace.mark(mark)
        StartupTrace.endInterval("startup.toPresentUnlock", details: "result=\(result)")
    }

    private func enableLaunchUnlockIfPossible() {
        #if DEBUG
        // A launch whose keypad never takes taps stops at one of the guards below, so the log names the state each one checks
        let checkState = [
            "lockMode=\(String(describing: lockMode))",
            "requested=\(didRequestLaunchUnlockBiometric)",
            "presented=\(didPresentLaunchUnlock)",
            "canAuthorize=\(canAuthorizeLaunchUnlock)",
            "hasUnlockVC=\(unlockViewController != nil)",
            "unlocked=\(isAppUnlocked)",
            "appState=\(UIApplication.shared.applicationState.rawValue)",
        ]
        StartupTrace.mark("splash.unlock.enableCheck", details: checkState.joined(separator: " "))
        #endif
        guard lockMode == .launch else { return }
        guard !didRequestLaunchUnlockBiometric else { return }
        guard didPresentLaunchUnlock, canAuthorizeLaunchUnlock else { return }
        guard let unlockViewController, !isAppUnlocked else { return }
        didRequestLaunchUnlockBiometric = true
        unlockViewController.passcodeScreenView.isUserInteractionEnabled = true
        applyE2EPasscode()
        StartupTrace.markOnce("splash.biometric.begin")
        unlockViewController.tryBiometric()
    }

    private func present(_ unlockViewController: UnlockVC, animated: Bool, completion: @escaping () -> Void) {
        let presenter = topViewController() ?? rootStateCoordinator.rootHostViewController
        if presenter is UIActivityViewController, let presentingViewController = presenter.presentingViewController {
            presentingViewController.dismiss(animated: false) {
                self.present(unlockViewController, animated: animated, completion: completion)
            }
            return
        }

        presenter.present(unlockViewController, animated: animated, completion: completion)
    }

    private func tryBiometricsIfPossible() {
        guard lockMode == .app else { return }
        guard canTryBiometrics else { return }
        guard unlockViewController != nil else { return }

        canTryBiometrics = false
        unlockViewController?.tryBiometric()
    }

    @objc
    private func appDidBecomeActive() {
        tryBiometricsIfPossible()
    }

    @objc
    private func willEnterForeground() {
        canTryBiometrics = true
        if lockMode == .app {
            unlockViewController?.passcodeScreenView?.fadeIn()
        }
    }
}
