
import SwiftUI
import WalletContext
import WalletCore
import Perception

@Perceptible @MainActor
final class ActivityDetailsViewModel {
    var activity: ApiActivity {
        didSet {
            refreshScamStatus()
            refreshWearableNft()
            scheduleCexDeadlineRefresh()
        }
    }
    var currentDate: Date = .now
    var isScam: Bool = false
    private(set) var wearableNft: ApiNft?
    var detailsExpanded: Bool
    var detailsCollapseEnabled: Bool = true
    var scrollingDisabled: Bool = true
    var collapsedHeight: CGFloat = 0
    var expandedHeight: CGFloat = 0
    var progressiveRevealEnabled = true
    var isLoadingDetails = false

    @PerceptionIgnored
    private var detailsFetchTask: Task<Void, Never>?
    @PerceptionIgnored
    private var cexDeadlineTask: Task<Void, Never>?
    @PerceptionIgnored
    private var loadingDetailsActivityId: String?
    @PerceptionIgnored
    private var attemptedDetailsActivityIds = Set<String>()
    
    @PerceptionIgnored
    var onHeightChange: () -> () = { }
    @PerceptionIgnored
    var onDetailsExpandedChanged: () -> () = { }
    
    let accountContext: AccountContext
    let context: ActivityDetailsContext

    init(activity: ApiActivity, accountSource: AccountSource, detailsExpanded: Bool, scrollingDisabled: Bool, context: ActivityDetailsContext) {
        self.activity = activity
        self.accountContext = AccountContext(source: accountSource)
        self.detailsExpanded = detailsExpanded
        self.scrollingDisabled = scrollingDisabled
        self.context = context
        refreshScamStatus()
        refreshWearableNft()
        scheduleCexDeadlineRefresh()
    }

    deinit {
        detailsFetchTask?.cancel()
        cexDeadlineTask?.cancel()
    }

    private func scheduleCexDeadlineRefresh() {
        cexDeadlineTask?.cancel()
        currentDate = .now
        guard let swap = activity.swap, swap.cex != nil else { return }
        let delay = swap.cexWaitingDeadline.timeIntervalSince(currentDate)
        guard delay > 0 else { return }
        cexDeadlineTask = Task { [weak self] in
            do {
                try await Task.sleep(for: .seconds(delay))
            } catch {
                return
            }
            self?.currentDate = .now
        }
    }
    
    func onDetailsExpanded() {
        guard detailsCollapseEnabled else { return }
        self.detailsExpanded.toggle()
        onDetailsExpandedChanged()
    }

    @discardableResult
    func updateActivity(_ newActivity: ApiActivity) -> Bool {
        guard !shouldIgnoreDetailsRegression(newActivity) else {
            return false
        }
        guard activity != newActivity else {
            fetchDetailsIfNeeded()
            return false
        }
        activity = newActivity
        fetchDetailsIfNeeded()
        return true
    }

    func fetchDetailsIfNeeded() {
        guard activity.shouldLoadDetails == true else {
            if isLoadingDetails {
                isLoadingDetails = false
            }
            return
        }

        let activity = activity
        let activityId = activity.id
        guard loadingDetailsActivityId != activityId else { return }
        guard !attemptedDetailsActivityIds.contains(activityId) else { return }

        if let detailsFetchTask {
            detailsFetchTask.cancel()
            self.detailsFetchTask = nil
            loadingDetailsActivityId = nil
            isLoadingDetails = false
        }

        attemptedDetailsActivityIds.insert(activityId)
        loadingDetailsActivityId = activityId
        isLoadingDetails = true

        detailsFetchTask = Task { [weak self] in
            guard let self else { return }
            do {
                let detailedActivity = try await ActivityStore.fetchActivityDetails(
                    accountId: self.accountContext.accountId,
                    activity: activity
                )
                guard !Task.isCancelled else { return }
                guard self.activity.id == activityId else {
                    self.finishDetailsFetch(activityId: activityId)
                    return
                }
                self.activity = detailedActivity
                self.finishDetailsFetch(activityId: activityId)
            } catch {
                self.finishDetailsFetch(activityId: activityId)
            }
        }
    }

    private func finishDetailsFetch(activityId: String) {
        guard loadingDetailsActivityId == activityId else { return }
        loadingDetailsActivityId = nil
        detailsFetchTask = nil
        isLoadingDetails = false
    }

    private func shouldIgnoreDetailsRegression(_ newActivity: ApiActivity) -> Bool {
        activity.id == newActivity.id
        && attemptedDetailsActivityIds.contains(activity.id)
        && activity.shouldLoadDetails != true
        && newActivity.shouldLoadDetails == true
    }

    func refreshWearableNft() {
        wearableNft = ownedReceivedCard
    }

    private var ownedReceivedCard: ApiNft? {
        guard let transaction = activity.transaction,
              transaction.isIncoming,
              let activityNft = transaction.nft,
              let nft = NftStore.getNft(accountId: accountContext.accountId, nftId: activityNft.id)?.nft,
              nft.isMwCard else { return nil }
        if let ownerAddress = nft.ownerAddress?.nilIfEmpty,
           let accountAddress = accountContext.account.getAddress(chain: nft.chain)?.nilIfEmpty {
            let isOwned = nft.chain.isEvm
                ? ownerAddress.caseInsensitiveCompare(accountAddress) == .orderedSame
                : ownerAddress == accountAddress
            guard isOwned else { return nil }
        }
        return nft
    }

    func refreshScamStatus() {
        Task {
            guard case .transaction(let transaction) = activity else {
                isScam = false
                return
            }
            let activityId = transaction.id
            let isMetadataScam = transaction.metadata?.isScam == true
            let isPoisoning: Bool = await ActivityStore.isTransactionWithPoisoning(accountId: accountContext.accountId, transaction: transaction)
            if activity.id == activityId {
                isScam = isMetadataScam || isPoisoning
            }
        }
    }
}
