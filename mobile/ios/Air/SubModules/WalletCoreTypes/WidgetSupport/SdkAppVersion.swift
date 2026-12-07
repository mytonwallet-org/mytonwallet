import Foundation
import WalletContext

/// The SDK version the app reports to the backend as `X-App-Version`, which differs from the bundle marketing
/// version. Extensions that call the backend themselves read the one the app stored.
public enum SdkAppVersion {
    private static let key = "sdkAppVersion"

    public static func current(defaults: UserDefaults? = .appGroup) -> String? {
        defaults?.string(forKey: key)?.nilIfEmpty
    }

    /// The first SDK version the backend answers in token IDs (`NEW_BACKEND_ID_API_MIN_APP_VERSION`); an older one
    /// gets slugs, which this build no longer reads.
    public static let tokenIdApiMinimum = "26.12.0"

    /// The version an extension declares: the stored one, but never below the token ID API. Before the app has run, or
    /// after an update until it runs again, the stored version is missing or older than this build.
    public static func forTokenIdApi(defaults: UserDefaults? = .appGroup) -> String {
        guard let version = current(defaults: defaults),
              version.compare(tokenIdApiMinimum, options: .numeric) != .orderedAscending else {
            return tokenIdApiMinimum
        }
        return version
    }

    public static func save(_ version: String, defaults: UserDefaults? = .appGroup) {
        guard !version.isEmpty, version != "undefined" else { return }
        defaults?.set(version, forKey: key)
    }
}
