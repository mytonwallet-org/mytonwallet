import Foundation
import os

/// Hooks that add-ons compiled into some builds install at launch. Shared code calls whatever is installed and works
/// the same with none, so a build without an add-on needs no code that names it.
public final class AddonHooks<Hook: Sendable>: Sendable {
    private let storage = OSAllocatedUnfairLock<[Hook]>(initialState: [])

    public init() {}

    public func install(_ hook: Hook) {
        storage.withLock { $0.append(hook) }
    }

    public var all: [Hook] {
        storage.withLock { $0 }
    }

    public func first<T>(_ answer: (Hook) -> T?) -> T? {
        for hook in all {
            if let value = answer(hook) { return value }
        }
        return nil
    }
}

/// Installs the add-ons this build carries through the Objective-C class named `bundledAddonsClassName`, whose `install`
/// installs their hooks. A build without them finds no class and runs without them.
@MainActor public enum AddonLoader {
    public static let bundledAddonsClassName = "AirBundledAddons"
    private static var isInstalled = false

    public static func installBundledAddons() {
        guard !isInstalled else { return }
        isInstalled = true
        guard let addons: AnyObject = NSClassFromString(bundledAddonsClassName) else {
            StartupTrace.mark("addonLoader.bundledAddons", details: "result=absent")
            return
        }
        _ = addons.perform(NSSelectorFromString("install"))
        StartupTrace.mark("addonLoader.bundledAddons", details: "result=installed")
    }
}
