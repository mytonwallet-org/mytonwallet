import Foundation
import WalletContext
import WalletCoreTypes

// Generated based on TypeScript definition. Do not edit manually.
public struct ApiNftCollection: Equatable, Hashable, Codable, Sendable {
    public var chain: ApiChain
    public var address: String

    public init(chain: ApiChain, address: String) {
        self.chain = chain
        self.address = address
    }
}

extension ApiNftCollection {
    public static let mwCardsCollection = ApiNftCollection(chain: .ton, address: MW_CARDS_COLLECTION)
}
