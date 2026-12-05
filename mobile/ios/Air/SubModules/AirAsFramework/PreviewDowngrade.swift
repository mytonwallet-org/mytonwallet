import LocalAuthentication
import SwiftUI
import UIKit
import WalletContext
import WalletKeychain

enum PreviewDowngrade {
    enum Phase: String {
        case requested, moving, prepared
    }

    static let preference = "qa.prepareFor26_11_11"

    static var isAvailable: Bool {
        Bundle.main.bundleIdentifier == "org.mytonwallet.app.preview" && appVersion == "26.11.12" && IS_DEBUG_OR_TESTFLIGHT_DEFAULT
    }

    static func shouldLaunchMaintenance(defaults: UserDefaults) -> Bool {
        guard let phase = defaults.string(forKey: preference) else { return false }
        // 26.11.11 records its launch before opening the wallet
        if phase == Phase.prepared.rawValue && defaults.string(forKey: "lastLaunchVersion") == "26.11.11" {
            defaults.removeObject(forKey: preference)
            return false
        }
        return true
    }

    static func setPhase(_ phase: Phase?) throws {
        let defaults = UserDefaults.standard
        defaults.set(phase?.rawValue, forKey: preference)
        guard defaults.synchronize() else { throw WalletKeychainMigrationError.verificationFailed }
    }
}

struct PreviewDowngradeSection: View {
    @AppStorage(PreviewDowngrade.preference) private var phase: String?
    @State private var isConfirming = false
    @State private var errorMessage: String?

    var body: some View {
        Section {
            Button("Prepare for 26.11.11") { isConfirming = true }
                .disabled(!WalletKeychainMigration.canPreparePreviewDowngrade || phase != nil)
                .alert("Prepare this test wallet for 26.11.11?", isPresented: $isConfirming) {
                    Button("Prepare") {
                        do { try PreviewDowngrade.setPhase(.requested) }
                        catch { errorMessage = error.localizedDescription }
                    }
                    Button("Cancel", role: .cancel) {}
                } message: {
                    Text("After confirming, close Preview from the app switcher and reopen it to prepare the Keychain.")
                }
        } footer: {
            if let errorMessage { Text(errorMessage) }
            if phase != nil {
                Text("Close Preview from the app switcher and reopen it to continue.")
            } else if !WalletKeychainMigration.canPreparePreviewDowngrade {
                Text("Requires a completed Keychain migration from the 26.11.11 Preview group with no conflicts.")
            }
        }
    }
}

/// This delegate runs in a fresh process without the wallet SDK, watch bridge or push handlers
@MainActor public final class PreviewDowngradeAppDelegate: UIResponder, UIApplicationDelegate {
    private var maintenanceWindow: UIWindow?

    nonisolated public static var shouldLaunch: Bool {
        PreviewDowngrade.isAvailable && PreviewDowngrade.shouldLaunchMaintenance(defaults: .standard)
    }

    public func present(in scene: UIWindowScene) {
        scene.delegate = nil
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: PreviewDowngradeView())
        maintenanceWindow = window
        window.makeKeyAndVisible()
    }
}

private struct PreviewDowngradeView: View {
    @State private var isPreparing = false
    @State private var didVerify = false
    @State private var errorMessage: String?
    @AppStorage(PreviewDowngrade.preference) private var phase: String?

    var body: some View {
        VStack(spacing: 20) {
            Text("Prepare for 26.11.11").font(.title2.bold())
            if phase == PreviewDowngrade.Phase.prepared.rawValue && didVerify {
                Text("Ready. Install Preview 26.11.11 build 10000660 over this app in TestFlight, then open it.")
            } else if phase == nil {
                Text("Close Preview from the app switcher and reopen it to return to your wallet.")
            } else {
                Text("Authenticate to move the test wallet’s Keychain records back to the group used by Preview 26.11.11.")
                Button("Authenticate and prepare") {
                    isPreparing = true
                    Task { await prepare() }
                }
                .buttonStyle(.borderedProminent)
                .disabled(isPreparing)
            }
            if let errorMessage { Text(errorMessage) }
            if phase != nil {
                Button("Return to 26.11.12") {
                    do { try PreviewDowngrade.setPhase(nil) }
                    catch { errorMessage = error.localizedDescription }
                }
                .disabled(isPreparing)
            }
        }
        .multilineTextAlignment(.center)
        .padding()
    }

    @MainActor private func prepare() async {
        defer { isPreparing = false }
        errorMessage = nil
        do {
            let isResuming = phase == PreviewDowngrade.Phase.moving.rawValue || phase == PreviewDowngrade.Phase.prepared.rawValue
            try await Task.detached(priority: .userInitiated) {
                let context = LAContext()
                defer { context.invalidate() }
                guard try await context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: "Prepare this test wallet for 26.11.11") else {
                    throw LAError(.authenticationFailed)
                }
                context.interactionNotAllowed = true
                try WalletKeychainMigration.preparePreviewDowngrade(
                    credentialsServer: NATIVE_BIOMETRICS_SERVER, context: context, isResuming: isResuming
                ) {
                    try PreviewDowngrade.setPhase(.moving)
                }
            }.value
            try PreviewDowngrade.setPhase(.prepared)
            didVerify = true
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}
