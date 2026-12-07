#if DEBUG
import Foundation

/// UI tests: the text that the next `QRScanVC` returns as its scan, set by `mtw://e2e-scan-result`
@MainActor
public enum E2EScanInjection {
    public static var pendingText: String?

    static func takePendingText() -> String? {
        defer { pendingText = nil }
        return pendingText
    }
}
#endif
