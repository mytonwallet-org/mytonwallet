
import UIKit
import SwiftUI
import WalletContext
import Perception
import Dependencies
import SwiftNavigation
import WalletCoreTypes

/// Provides token for `tokenId`. If token with that tokenId is deleted, falls back to native token.
@propertyWrapper @Perceptible @MainActor
public final class TokenProvider {
    
    public var tokenId: String
    public var token: ApiToken {
        get {
            _token
        }
        set {
            tokenId = newValue.tokenId
            _token = newValue
        }
    }
    
    private var _token: ApiToken!
    
    private let tokenStore: _TokenStore
    
    @PerceptionIgnored
    private var observeToken: ObserveToken?
    
    public init(tokenId initialTokenId: String) {
        
        @Dependency(\.tokenStore) var tokenStore
        self.tokenStore = tokenStore

        self.tokenId = initialTokenId
        
        observeToken = observe { [weak self] in
            guard let self else { return }
            if let token = self.tokenStore[self.tokenId] {
                self.token = token
            } else if self._token == nil {
                let chain = getChainByTokenId(self.tokenId) ?? FALLBACK_CHAIN
                let nativeToken = chain.nativeToken
                self.tokenId = nativeToken.tokenId
                self.token = nativeToken
            }
        }
    }
    
    public var wrappedValue: ApiToken {
        get { token }
        set { token = newValue }
    }
    public var projectedValue: TokenProvider { self }
}
