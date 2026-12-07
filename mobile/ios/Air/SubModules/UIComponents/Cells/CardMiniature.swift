//
//  CardMiniature.swift
//  MyWalletAir
//
//  Created by nikstar on 24.11.2025.
//

import UIKit
import WalletCore
import WalletContext
import SwiftUI
import Dependencies
import Perception
import OrderedCollections
import Kingfisher

public struct CardMiniature: View {
    
    let accountContext: AccountContext
    
    private let cardPreviewSize = CGSize(width: 22, height: 14)

    public init(accountContext: AccountContext) {
        self.accountContext = accountContext
    }
    
    public var body: some View {
        WithPerceptionTracking {
            if let imageUrl = accountContext.nft?.metadata?.mwCardBackgroundUrl {
                ZStack {
                    Color.clear
                    KFImage(source: .network(imageUrl))
                        .resizable()
                        .fade(duration: 0.15)
                        .loadDiskFileSynchronously(false)
                        .aspectRatio(contentMode: .fill)
                        .transition(.opacity.animation(.smooth(duration: 0.15)))
                }
                .frame(width: cardPreviewSize.width, height: cardPreviewSize.height)
                .clipShape(RoundedRectangle(cornerRadius: 3))
                .overlay {
                    MwCardMiniPlaceholders()
                        .sourceAtop { MwCardInverseCenteredGradient(nft: accountContext.nft) }
                        .scaleEffect(0.8)
                }
                .accessibilityHidden(true)
            }
        }
    }
}
