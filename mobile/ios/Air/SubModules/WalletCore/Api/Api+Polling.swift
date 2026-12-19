
import Foundation
import WalletContext

extension Api {
    /// Polls the active account config after a short random delay, instead of waiting for the next
    /// scheduled poll. The delay keeps the clients whose mint countdown ends together from all asking at once.
    /// While the poll fails or the sale still looks closed, the SDK polls again a few times with a growing delay.
    /// A call while these polls run joins them. Does nothing if the active account has no config polling.
    public static func pollAccountConfigAtMintStart() async throws {
        try await bridge.callApiVoid("pollAccountConfigAtMintStart")
    }
}
