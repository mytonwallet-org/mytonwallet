#if DEBUG
import Foundation
import Perception

private let QUOTE_LIFETIME: TimeInterval = 5

/// States the debug menu's Futures Demo puts the Futures screens in, until they are turned off or the app restarts. The
/// adapters read them over the SDK's data, which stays as it is, and open screens follow a change at once.
@Perceptible @MainActor public final class PerpsDemo {
    public static let shared = PerpsDemo()
    /// Every position shows as near liquidation
    public var isLiquidationRiskForced: Bool = false
    /// The Futures home shows its positions as saved after reads failed, until Retry
    public var isDataOutdatedForced: Bool = false
    /// A Review quote expires `QUOTE_LIFETIME` after it arrives, so the review asks for a new one soon
    public var shouldExpireQuotesSoon: Bool = false

    private init() {}

    /// `quote` as a review keeps it, expiring `QUOTE_LIFETIME` from now at the latest while `shouldExpireQuotesSoon`
    public func shortenExpiry(of quote: ApiPerpsQuote) -> ApiPerpsQuote {
        guard shouldExpireQuotesSoon else { return quote }
        var quote = quote
        quote.expiresAt = min(quote.expiresAt, Int64((Date().timeIntervalSince1970 + QUOTE_LIFETIME) * 1_000))
        return quote
    }
}
#endif
