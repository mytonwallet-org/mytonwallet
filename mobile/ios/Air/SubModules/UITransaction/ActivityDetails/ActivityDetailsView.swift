
import SwiftUI
import UIKit
import UIComponents
import WalletContext
import WalletCore
import Dependencies
import Perception

private let RESERVE_KEY_ML_HASH_LABEL = "ML-DSA hash"
private let RESERVE_KEY_SLH_HASH_LABEL = "SLH-DSA hash"
private let RESERVE_KEY_INFO_BUTTON_OFFSET = CGSize(width: 0, height: 1.333)

struct ActivityDetailsView: View {

    var model: ActivityDetailsViewModel
    var onDecryptComment: () -> ()
    var onTokenTapped: ((ApiToken) -> Void)?
    var decryptedComment: String?
    var isSensitiveDataHidden: Bool

    @Namespace private var ns
    
    @State private var detailsOpacity: CGFloat = 0
    @State private var scrollToTopTrigger: UUID? = nil

    var activity: ApiActivity { model.activity }
    var neverUseProgressiveExpand: Bool {
        if let comment = activity.transaction?.comment {
            return activity.transaction?.nft != nil && comment.count > 20
        }
        return false
    }
    
    @Dependency(\.tokenStore) private var tokens
    
    var token: ApiToken? { tokens[activity.tokenId] }

    private var chain: ApiChain {
        token?.chain ?? FALLBACK_CHAIN
    }

    var body: some View {
        WithPerceptionTracking {
            @Perception.Bindable var model = model
            InsetList(spacing: 16, scrollToTopTrigger: scrollToTopTrigger) {
                
                VStack(spacing: 20) {
                    if activity.transaction?.nft != nil {
                        nftHeader
                    } else {
                        header
                            .padding(.horizontal, 16)
                    }
                    
                    commentSection
                    
                    encryptedCommentSection
                    
                    actionsRow
                }
                .onGeometryChange(for: CGFloat.self, of: { [ns] in $0.frame(in: .named(ns)).height }, action: { maxY in
                    model.collapsedHeight = maxY + 24
                    model.onHeightChange()
                })
                .onGeometryChange(for: CGFloat.self, of: { $0.frame(in: .global).maxY }, action: { maxY in
                    let y = maxY - screenHeight + 32.0
                    detailsOpacity = clamp(-y / 70, to: 0...1)
                })
                .padding(.bottom, -8)
                
                transactionDetailsSection
                
                Color.clear.frame(width: 0, height: 0)
                    .padding(.bottom, 34 - 16)
                    .onGeometryChange(for: CGFloat.self, of: { [ns] in $0.frame(in: .named(ns)).maxY }, action: { maxY in
                        model.expandedHeight = maxY
                        model.onHeightChange()
                    })
            }
            .environment(\.insetListContext, .elevated)
            .coordinateSpace(name: ns)
            .animation(.default, value: activity)
            .animation(.default, value: decryptedComment)
            .scrollDisabled(model.scrollingDisabled)
            .backportScrollClipDisabled()
            .onChange(of: model.detailsExpanded) { expanded in
                if !expanded {
                    scrollToTopTrigger = UUID()
                }
            }
        }
    }

    @ViewBuilder
    var nftHeader: some View {
        if let tx = activity.transaction, let activityNft = tx.nft {
            let nft = nftWithStoredTelegramGiftLottie(activityNft)
            VStack(spacing: 16) {
                Button {
                    showNft(nft, isExpanded: true)
                } label: {
                    NftMedia(
                        nft: nft,
                        playAnimationOnce: true,
                        mediaContentMode: .scaleAspectFill,
                        animationRenderingConfiguration: .nftDetailsHeaderDefault
                    )
                    .frame(width: 120, height: 120)
                    .clipShape(.rect(cornerRadius: 16))
                }
                .buttonStyle(.plain)
                .accessibilityLabel(nft.name?.nilIfEmpty ?? "NFT")

                VStack(spacing: 12) {
                    Button {
                        showNft(nft, isExpanded: false)
                    } label: {
                        Text(nft.name?.nilIfEmpty ?? "NFT")
                            .textStyle(.prominentTitle)
                            .multilineTextAlignment(.center)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .buttonStyle(.plain)

                    if activity.shouldShowTransactionAddress(in: .details) {
                        TappableAddressLine(
                            title: tx.isIncoming ? lang("Received from") : lang("Sent to"),
                            account: model.accountContext,
                            model: .fromTransaction(tx, chain: chain, addressKind: .peer)
                        )
                        .multilineTextAlignment(.center)
                    }
                }
            }
            .frame(maxWidth: 420)
            .frame(maxWidth: .infinity)
            .padding(.horizontal, 16)
        }
    }

    private func nftWithStoredTelegramGiftLottie(_ nft: ApiNft) -> ApiNft {
        NftStore.nftWithStoredTelegramGiftLottie(accountId: model.accountContext.accountId, nft: nft)
    }
    
    private func showNft(_ nft: ApiNft, isExpanded: Bool) {
        AppActions.showNft(accountContext: model.accountContext, nft: nft, isExpanded: isExpanded)
    }

    @ViewBuilder
    var header: some View {
        switch activity {
        case .transaction(let tx):
            if let token {
                ActivityDetailsTransactionHeader(
                    account: model.accountContext,
                    transaction: tx,
                    token: token,
                    amountDisplayMode: activity.amountDisplayMode,
                    onTokenTapped: onTokenTapped,
                    isTransactionConfirmation: model.context.isTransactionConfirmation,
                )
            }
        case .swap(let swap):
            SwapOverviewView(
                fromAmount: swap.displayFromAmount,
                toAmount: swap.displayToAmount,
                onTokenTapped: onTokenTapped
            )
            .padding(.top, 16)
        case .perps:
            // A perps operation is shown by the Futures receipt, never here
            EmptyView()
        }
    }

    @ViewBuilder
    var commentSection: some View {
        if let comment = activity.transaction?.comment {
            SBubbleView(content: .comment(comment), direction: activity.transaction?.isIncoming == true ? .incoming : .outgoing, isError: activity.transaction?.status == .failed)
                .padding(.horizontal, 44)
        }
    }

    @ViewBuilder
    var encryptedCommentSection: some View {
        
        let canDecrypt = model.accountContext.account.type == .mnemonic
        
        if activity.transaction?.encryptedComment != nil {
            if let decryptedComment {
                SBubbleView(content: .comment(decryptedComment), direction: activity.transaction?.isIncoming == true ? .incoming : .outgoing, isError: activity.transaction?.status == .failed)
                    .padding(.horizontal, 44)
                    .transition(.opacity.combined(with: .scale(scale: 0.7)))
            } else {
                Button(action: onDecryptComment) {
                    VStack(spacing: 0) {
                        SBubbleView(content: .encryptedComment, direction: activity.transaction?.isIncoming == true ? .incoming : .outgoing, isError: activity.transaction?.status == .failed)
                            .padding(.horizontal, 44)
                        if canDecrypt {
                            Text(lang("Tap to reveal"))
                                .textStyle(.micro)
                                .foregroundStyle(Color.air.secondaryLabel)
                        }
                    }
                    .contentShape(.rect)
                }
                .allowsHitTesting(canDecrypt)
                .transition(.asymmetric(insertion: .identity, removal: .opacity.combined(with: .scale(scale: 0.7))))
            }
        }
    }

    var actionsRow: some View {
        ActivityDetailsActionsRow(model: model)
    }
    
    @ViewBuilder
    var transactionDetailsSection: some View {
        Group {
            if model.context == .external {
                senderAddress
                recipientAddress
            } else {
                peerAddress
            }
            InsetSection {
                nftCollection
                // The record of reserve keys moves no money, so it lists no amount
                if activity.transaction?.nft == nil, !isReserveKeyRecord {
                    amountCell
                }
                cexPaymentAddress
                cexMemo
                swapRate
                estimatedTime
                fee
                swapTransactionIds
                perpsDepositSwapId
                transactionId
                reserveKeyHashes
                swapProviderId
            } header: {
                Text(lang("Details"))
                    .padding(.bottom, 1)
            } footer: {
                if let swap = activity.swap, swap.cex != nil {
                    CexActivityDetailsFooter(swap: swap, date: model.currentDate)
                }
            }
            .padding(.bottom, isReserveKeyRecord ? 0 : 5 + 16)
            .fixedSize(horizontal: false, vertical: true)
            if isReserveKeyRecord {
                QuantumProtectionArticleLink()
                    .frame(maxWidth: .infinity)
                    .padding(.bottom, 5 + 16)
            }
        }
        .opacity(model.progressiveRevealEnabled && !neverUseProgressiveExpand ? detailsOpacity : model.detailsExpanded ? 1 : 0)
        .animation(.spring, value: model.detailsExpanded)
    }
    
    private var isReserveKeyRecord: Bool {
        activity.transaction?.reserveKeyRegistration != nil
    }

    @ViewBuilder
    private func addressSection(activity: ApiActivity, address: ApiTransactionActivity.AddressKind, title: String) -> some View {
        if case .transaction(let tx) = activity,
           nil != tx.getAddress(for: address),
           address == .from || activity.shouldShowTransactionAddress(in: .details) {
            let chain = getChainByTokenId(tx.tokenId) ?? FALLBACK_CHAIN
            InsetSection {
                InsetCell {
                    TappableAddressFull(accountContext: model.accountContext, model: .fromTransaction(tx, chain: chain, addressKind: address))
                        .accessibilityIdentifier(addressRowIdentifier(address))
                }
            } header: {
                Text(title)
            }
        }
    }

    // An external sheet shows both addresses, so each needs its own id
    private func addressRowIdentifier(_ address: ApiTransactionActivity.AddressKind) -> String {
        switch address {
        case .from: return "transaction_sender_row"
        case .to: return "transaction_recipient_row"
        case .peer: return "transaction_address_row"
        }
    }

    @ViewBuilder
    var senderAddress: some View {
        addressSection(
            activity: activity,
            address: .from,
            title: activity.type == .approval ? lang("Owner") : lang("Sender")
        )
    }

    @ViewBuilder
    var recipientAddress: some View {
        addressSection(
            activity: activity,
            address: .to,
            title: activity.type == .approval ? lang("Spender") : lang("Recipient")
        )
    }

    @ViewBuilder
    var peerAddress: some View {
        if case .transaction(let tx) = activity {
            let title = tx.type == .approval
                ? (tx.isIncoming ? lang("Owner") : lang("Spender"))
                : (tx.isIncoming ? lang("Sender") : lang("Recipient"))
            addressSection(activity: activity, address: .peer, title: title)
        }
    }

    @ViewBuilder
    var nftCollection: some View {
        if let nft = activity.transaction?.nft {
            InsetDetailCell {
                Text(lang("Collection"))
                    .font17h22()
                    .foregroundStyle(Color.air.secondaryLabel)
            } value: {
                if let name = nft.collectionName?.nilIfEmpty, let _ = nft.collectionAddress {
                    Button(action: onNftCollectionTap) {
                        Text(name)
                            .foregroundStyle(.tint)
                            .font17h22()
                    }
                } else {
                    Text(lang("Standalone NFT"))
                        .font17h22()
                }
            }
        }
    }

    func onNftCollectionTap() {
        let accountContext = model.accountContext
        let accountId = accountContext.accountId
        if let nft = activity.transaction?.nft, let name = nft.collectionName?.nilIfEmpty, let address = nft.collectionAddress {
            if NftStore.accountOwnsCollection(accountId: accountId, address: address, chain: nft.chain) {
                let collectionFilter = NftCollectionFilter.collection(.init(chain: nft.chain, address: address, name: name))
                AppActions.showAssets(
                    accountSource: accountContext.source,
                    selectedTab: .nftCollectionFilter(collectionFilter),
                    collectionsFilter: collectionFilter
                )
            } else {
                AppActions.openInBrowser(ExplorerHelper.nftCollectionUrl(nft))
            }
        }
    }

    @ViewBuilder
    var cexPaymentAddress: some View {
        if let swap = activity.swap,
           let cex = swap.cex,
           !isInternalSwap(swap) {
            let isToWallet = getSwapType(from: swap.from, to: swap.to, accountChains: model.accountContext.account.supportedChains) == .crosschainToWallet
            let token = isToWallet ? swap.displayFromToken : swap.displayToToken
            let address = isToWallet ? cex.payinAddress : cex.payoutAddress
            if !address.isEmpty {
                InsetDetailCell {
                    Text(isToWallet ? lang("Payment Address") : L10n.yourBlockchainAddress(blockchain: token.name))
                        .foregroundStyle(Color.air.secondaryLabel)
                } value: {
                    CopyableAddressText(
                        address: address,
                        copyToastMessage: L10n.chainAddressCopied(chain: token.chain.title)
                    )
                }
            }
        }
    }

    @ViewBuilder
    var cexMemo: some View {
        if let swap = activity.swap,
           !isInternalSwap(swap),
           getSwapType(from: swap.from, to: swap.to, accountChains: model.accountContext.account.supportedChains) == .crosschainToWallet,
           let memo = swap.cex?.payinExtraId?.nilIfEmpty {
            InsetDetailCell {
                Text(lang("Memo"))
                    .foregroundStyle(Color.air.secondaryLabel)
            } value: {
                Button {
                    UIPasteboard.general.string = memo
                    AppActions.showToast(icon: .animatedCopy, message: lang("Memo Copied"))
                    Haptics.play(.lightTap)
                } label: {
                    Text(memo)
                        .textStyle(.body, content: .technical)
                }
            }
        }
    }

    private func isInternalSwap(_ swap: ApiSwapActivity) -> Bool {
        let fromChain = swap.displayFromToken.chain
        let toChain = swap.displayToToken.chain
        if fromChain == toChain && fromChain.isOnchainSwapSupported { return true }
        let account = model.accountContext.account
        return account.supports(chain: fromChain)
            && swap.cex?.payoutAddress.nilIfEmpty != nil
            && account.getAddress(chain: toChain) == swap.cex?.payoutAddress
    }

    @ViewBuilder
    var amountCell: some View {
        if let transaction = activity.transaction, let token {
            InsetDetailCell {
                Text(lang(transaction.type == .approval ? "Allowance" : "Amount"))
                    .foregroundStyle(Color.air.secondaryLabel)
            } value: {
                let amount = TokenAmount(transaction.amount, token)
                let inToken = transaction.type == .approval
                    ? transaction.formatApprovalAmount(token: token)
                    : amount.formatted(.defaultAdaptive, showMinus: false)
                let curr = TokenStore.baseCurrency
                let token = TokenStore.getToken(tokenId: activity.tokenId)
                let shouldShowEquivalent = transaction.type != .approval && token?.price != nil
                Text(shouldShowEquivalent ? "\(inToken) (\(amount.convertTo(curr, exchangeRate: token!.price!).formatted(.baseCurrencyEquivalent, showMinus: false)))" : inToken)
                    .textStyle(
                        .body,
                        content: .technical,
                        scaling: .dynamic
                    )
                    .sensitiveDataInPlace(cols: 10, rows: 2, cellSize: 9, theme: .adaptive, cornerRadius: 5)
            }
        }
    }

    @ViewBuilder
    var swapRate: some View {
        if let swap = activity.swap, let ex = ExchangeRateHelpers.getSwapRate(fromAmount: swap.fromAmount.value, toAmount: swap.toAmount.value, fromToken: swap.fromToken, toToken: swap.toToken) {
            InsetDetailCell {
                Text(lang("Exchange Rate"))
                    .foregroundStyle(Color.air.secondaryLabel)
            } value: {
                let exchangeAmount = TokenAmount.fromDouble(ex.price, ex.fromToken)
                let exchangeRateString = exchangeAmount.formatted(.compact,
                    roundHalfUp: false,
                    precision: swap.displayStatus().isPending ? .approximate : .exact
                )
                Text("\(ex.toToken.symbol) = \(exchangeRateString)")
                    .textStyle(
                        .body,
                        content: .technical,
                        scaling: .dynamic
                    )
            }
        }
    }

    /// A gasless fee is in the activity's token: the transferred one, or the sold one of a swap
    static func computeDisplayFee(of activity: ApiActivity, token: ApiToken, nativeToken: ApiToken) -> MFee? {
        let isGasless = activity.extra?.isGasless == true
        switch activity {
        case .transaction(let transaction):
            let fee = transaction.fee
            if fee > 0 {
                return MFee(
                    precision: getIsActivityPending(activity) ? .approximate : .exact,
                    terms: isGasless ? .init(token: fee, native: nil, stars: nil) : .init(token: nil, native: fee, stars: nil),
                    nativeSum: nil
                )
            }
        case .swap(let swap):
            let feeToken = isGasless ? token : nativeToken
            if let amount = (swap.networkFee?.value).flatMap({ doubleToBigInt($0, decimals: feeToken.decimals) }) {
                if amount <= 0 {
                    return nil
                }
                let terms: MFee.FeeTerms = isGasless
                    ? .init(token: amount, native: nil, stars: nil)
                    : .init(token: nil, native: amount, stars: nil)

                let fee = MFee(
                    precision: swap.displayStatus().isPending ? .approximate : .exact,
                    terms: terms,
                    nativeSum: nil
                )
                return fee
            }
        case .perps:
            break
        }
        return nil
    }

    @ViewBuilder
    var estimatedTime: some View {
        if case .transaction(let transaction) = activity,
           transaction.status != .completed,
           let etaSeconds = transaction.etaSeconds,
           etaSeconds > 0 {
            InsetDetailCell {
                Text(lang("Estimated Time"))
                    .foregroundStyle(Color.air.secondaryLabel)
            } value: {
                Text(L10n.utxoEstimatedTime(duration: formatUtxoEtaSeconds(etaSeconds)))
                    .textStyle(
                        .body,
                        content: .technical,
                        scaling: .dynamic
                    )
            }
        }
    }

    @ViewBuilder
    var fee: some View {
        if let token {
            let chain = token.chain
            let nativeToken = tokens[chain.nativeToken.tokenId] ?? chain.nativeToken
            let isLoading = model.isLoadingDetails
            let fee = Self.computeDisplayFee(of: activity, token: token, nativeToken: nativeToken)
            if chain.isSupported, isLoading || fee != nil {
                InsetDetailCell {
                    Text(lang("Fee"))
                        .foregroundStyle(Color.air.secondaryLabel)
                } value: {
                    FeeView(
                        token: token,
                        nativeToken: nativeToken,
                        fee: fee,
                        explainedTransferFee: nil,
                        includeLabel: false,
                        isLoading: isLoading
                    )
                }
            }
        }
    }


    @ViewBuilder
    var swapTransactionIds: some View {
        if let swap = activity.swap {
            let transactionIds = swap.displayTransactionIds
            let outgoing = transactionIds.outgoing
            let incoming = transactionIds.incoming
            if let outgoing, let incoming, outgoing.hash != incoming.hash {
                swapTransactionIdCell(label: lang("Outgoing Transaction ID"), transactionId: outgoing)
                swapTransactionIdCell(label: lang("Incoming Transaction ID"), transactionId: incoming)
            } else if let transactionId = outgoing ?? incoming {
                swapTransactionIdCell(label: lang("Transaction ID"), transactionId: transactionId)
            }
        }
    }

    @ViewBuilder
    private func swapTransactionIdCell(label: String, transactionId: ApiSwapTransactionRef) -> some View {
        InsetDetailCell {
            Text(label)
                .foregroundStyle(Color.air.secondaryLabel)
                .fixedSize()
        } value: {
            TappableTransactionId(
                chain: transactionId.chain,
                txId: transactionId.hash,
                isTraceId: transactionId.hash == activity.swap?.traceId
            )
                .fixedSize()
        }
    }

    @ViewBuilder
    var transactionId: some View {
        let traceId = activity.transaction?.traceId
        let txId = traceId ?? activity.parsedTxId.hash
        if activity.transaction != nil && activity.hasTransactionHash && txId.count > 20 {
            InsetDetailCell {
                Text(lang("Transaction ID"))
                    .foregroundStyle(Color.air.secondaryLabel)
                    .fixedSize()
            } value: {
                TappableTransactionId(chain: self.chain, txId: txId, isTraceId: traceId != nil)
                    .fixedSize()
                    .accessibilityIdentifier("transaction_id")
            }
        }
    }

    @ViewBuilder
    var reserveKeyHashes: some View {
        if let registration = activity.transaction?.reserveKeyRegistration {
            reserveKeyHashCell(label: RESERVE_KEY_ML_HASH_LABEL, info: lang("$qp_ml_hash_info"), hash: registration.mlHash)
            reserveKeyHashCell(label: RESERVE_KEY_SLH_HASH_LABEL, info: lang("$qp_slh_hash_info"), hash: registration.slhHash)
        }
    }

    private func reserveKeyHashCell(label: String, info: String, hash: String) -> some View {
        InsetDetailCell {
            HStack(alignment: .firstTextBaseline, spacing: 4) {
                Text(label)
                    .fixedSize(horizontal: false, vertical: true)
                InfoButton(title: label, message: info, offset: RESERVE_KEY_INFO_BUTTON_OFFSET)
                    .fixedSize()
            }
            .foregroundStyle(Color.air.secondaryLabel)
        } value: {
            SwapProviderTransactionId(id: hash, copyTitle: lang("Copy"), copiedMessage: lang("Copied"))
                .fixedSize()
        }
    }

    @ViewBuilder
    var perpsDepositSwapId: some View {
        if let perpsDeposit = activity.transaction?.extra?.perpsDeposit {
            InsetDetailCell {
                Text(L10n.swapIdForProvider(provider: ApiSwapCexLabel.nearIntents.providerName))
                    .foregroundStyle(Color.air.secondaryLabel)
                    .fixedSize(horizontal: false, vertical: true)
            } value: {
                SwapProviderTransactionId(id: perpsDeposit.swapId, trackingUrl: perpsDeposit.explorerUrl)
                    .fixedSize()
            }
        }
    }

    @ViewBuilder
    var swapProviderId: some View {
        if let swap = activity.swap,
           let cex = swap.cex,
           let transactionId = cex.transactionId.nilIfEmpty {
            let providerName = cex.providerName?.nilIfEmpty
            InsetDetailCell {
                Text(providerName.map { L10n.swapIdForProvider(provider: $0) } ?? lang("Swap ID"))
                    .foregroundStyle(Color.air.secondaryLabel)
                    .fixedSize(horizontal: false, vertical: true)
            } value: {
                SwapProviderTransactionId(
                    id: transactionId,
                    trackingUrl: swapProviderTrackingUrl(swap: swap, transactionId: transactionId)
                )
                    .fixedSize()
            }
        }
    }

    private func swapProviderTrackingUrl(swap: ApiSwapActivity, transactionId: String) -> URL? {
        guard swap.cexLabel.isChangellyOrLegacy,
              let encodedId = transactionId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) else {
            return nil
        }
        return URL(string: "https://changelly.com/track/\(encodedId)")
    }

}

private func formatUtxoEtaSeconds(_ etaSeconds: Int) -> String {
    let seconds = max(0, etaSeconds)
    if seconds < 60 { return L10n.second(count: seconds) }

    let minutes = seconds / 60 + (seconds % 60 == 0 ? 0 : 1)
    if minutes < 60 { return L10n.durationMinutes(count: minutes) }

    let hours = (minutes + 59) / 60
    if hours < 24 { return L10n.hour(count: hours) }

    let days = (hours + 23) / 24
    return L10n.day(count: days)
}
