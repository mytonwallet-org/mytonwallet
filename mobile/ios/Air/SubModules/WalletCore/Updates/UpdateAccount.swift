//
//  UpdateAccount.swift
//  MyWalletAir
//
//  Created by nikstar on 27.11.2025.
//

import Foundation
import WalletCoreTypes

//accountId: string;
//chain: ApiChain;
//address?: string;
///** `false` means that the account has no domain; `undefined` means that the domain has not changed */
//domain?: string | false;
//isMultisig?: boolean;
//derivation?: ApiDerivation;

extension ApiUpdate {
    
    public struct UpdateAccount: Equatable, Hashable, Decodable, Sendable {
        public var type = "updateAccount"
        public var accountId: String
        public var chain: ApiChain?
        public var accountType: AccountType?
        public var address: String?
        public var domain: Domain
        public var isMultisig: Bool?
        public var derivation: ApiDerivation?
        public var mfa: Mfa
        public var mfaRecovery: ApiMfaRecoveryState?
        public var isMfaRecoveryCleared: Bool

        public enum Domain: Equatable, Hashable, Decodable, Sendable {
            case unchanged
            case changed(String)
            case removed

            public init(from decoder: Decoder) throws {
                let container = try decoder.singleValueContainer()
                if let value = try? container.decode(String.self) {
                    self = .changed(value)
                } else if (try? container.decode(Bool.self)) == false {
                    self = .removed
                } else {
                    self = .unchanged
                }
            }
        }

        public enum Mfa: Equatable, Hashable, Decodable, Sendable {
            case unchanged
            case changed(AccountMfa)
            case removed

            public init(from decoder: Decoder) throws {
                let container = try decoder.singleValueContainer()
                if let value = try? container.decode(AccountMfa.self) {
                    self = .changed(value)
                } else if (try? container.decode(Bool.self)) == false {
                    self = .removed
                } else {
                    self = .unchanged
                }
            }
        }

        private enum CodingKeys: CodingKey {
            case type
            case accountId
            case chain
            case accountType
            case address
            case domain
            case isMultisig
            case derivation
            case mfa
            case mfaRecovery
        }

        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            self.type = try container.decode(String.self, forKey: .type)
            self.accountId = try container.decode(String.self, forKey: .accountId)
            self.chain = try container.decodeIfPresent(ApiChain.self, forKey: .chain)
            self.accountType = try container.decodeIfPresent(AccountType.self, forKey: .accountType)
            self.address = try container.decodeIfPresent(String.self, forKey: .address)
            self.domain = try container.decodeIfPresent(Domain.self, forKey: .domain) ?? .unchanged
            self.isMultisig = try container.decodeIfPresent(Bool.self, forKey: .isMultisig)
            self.derivation = try container.decodeIfPresent(ApiDerivation.self, forKey: .derivation)
            self.mfa = try container.decodeIfPresent(Mfa.self, forKey: .mfa) ?? .unchanged
            self.mfaRecovery = try? container.decode(ApiMfaRecoveryState.self, forKey: .mfaRecovery)
            self.isMfaRecoveryCleared = (try? container.decode(Bool.self, forKey: .mfaRecovery)) == false
        }
    }
}
