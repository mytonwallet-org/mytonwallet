//
//  MPair.swift
//  WalletCore
//
//  Created by Sina on 5/10/24.
//

import Foundation

public struct MPair: Equatable, Hashable, Codable, Sendable {

    public let symbol: String
    public let tokenId: String
    public let contract: String?
    public let isReverseProhibited: Bool?
}
