import Perception
import ProtectedAction
import SwiftUI
import UIComponents
import UIPasscode
import WalletContext
import WalletCore

private let FAST_POLL_INTERVAL: Duration = .seconds(3)
private let SLOW_POLL_INTERVAL: Duration = .seconds(15)
private let SLOW_AFTER: TimeInterval = 60
// A record usually lands within seconds, so the screen holds the user until it does or this long has passed
private let DELAYED_AFTER: TimeInterval = 15
private let HERO_SIZE = CGSize(width: 240, height: 152)
private let HERO_BADGE_SIZE: CGFloat = 28
private let ORB_CANVAS_HEIGHT: CGFloat = 440
// How far the canvas reaches above the hero, so the dot lattice runs up under the navigation bar
private let ORB_CANVAS_LEAD: CGFloat = 118
private let FACT_ICON_WIDTH: CGFloat = 28
private let STEP_MARK_SIZE: CGFloat = 20
private let ROW_MIN_HEIGHT: CGFloat = 48
private let REASON_LINE_LIMIT = 3
private let HASH_HEAD_LENGTH = 6
private let HASH_TAIL_LENGTH = 5
private let REQUIRED_BALANCE_STEP = BigInt(100_000)
private let REQUIRED_BALANCE_DECIMALS = 4
private let FACTS: [(key: String, symbol: String)] = [
    ("$qp_fact_once", "shippingbox"),
    ("$qp_fact_same", "creditcard"),
    ("$qp_fact_phrase", "doc.text"),
]

private enum Stage {
    case before
    case sending
    case delayed
    case ready
    case failed
}

private enum StepState {
    case done
    case active
    case waiting
}

private enum FeeEstimate {
    case loading
    case ready(ExplainedTransferFee)
    case noFunds(ExplainedTransferFee?)
    case failed

    var isLoading: Bool {
        if case .loading = self { true } else { false }
    }
}

private struct WatchKey: Equatable {
    let status: ReserveKeyStatus
    let attempt: Int
    let balance: BigInt?
}

@MainActor private final class PublishProgress {
    var bodyHash: String?
    var hasIssuedMfaRequest = false
}

/// Keeps the screen in place while an attempt is in flight: only this screen shows how it ended
@MainActor private final class DismissalLock {
    private weak var viewController: UIViewController?
    private weak var navigationController: UINavigationController?
    private var wasModalInPresentation = false
    private var wasBackSwipeToDismissAllowed = true
    private var wasBackButtonHidden = false

    func lock(_ viewController: UIViewController) {
        guard self.viewController == nil else { return }
        self.viewController = viewController
        navigationController = viewController.navigationController
        wasModalInPresentation = navigationController?.isModalInPresentation ?? false
        wasBackSwipeToDismissAllowed = navigationController?.isBackSwipeToDismissAllowed ?? true
        wasBackButtonHidden = viewController.navigationItem.hidesBackButton
        navigationController?.allowBackSwipeToDismiss(false)
        navigationController?.isModalInPresentation = true
        viewController.navigationItem.setHidesBackButton(true, animated: true)
    }

    /// The screen can leave the stack from outside while locked, as when another flow resets it
    var isShowing: Bool {
        guard let viewController, let navigationController else { return false }
        return navigationController.viewControllers.contains(viewController)
    }

    func unlock() {
        guard viewController != nil || navigationController != nil else { return }
        navigationController?.allowBackSwipeToDismiss(wasBackSwipeToDismissAllowed)
        navigationController?.isModalInPresentation = wasModalInPresentation
        viewController?.navigationItem.setHidesBackButton(wasBackButtonHidden, animated: true)
        viewController = nil
        navigationController = nil
    }
}

struct QuantumProtectionView: View {

    let accountContext: AccountContext

    @State private var estimate: FeeEstimate = .loading
    @State private var isStartPending = false
    @State private var isSubmitting = false
    @State private var isPublishing = false
    @State private var hasCreatedKeys = false
    @State private var isSlow = false
    @State private var isDelayed = false
    @State private var dismissalLock: DismissalLock?
    @State private var failureReason: String?
    @State private var wasAlreadyPublished = false
    @State private var isFresh = false
    @State private var attempt = 0

    private var status: ReserveKeyStatus { accountContext.reserveKeyStatus }
    private var publication: ApiReserveKeyPublication? { accountContext.settings.reserveKeyRegistration }

    /// Read from the submission time as well, so a screen reopened late starts in the slow state
    private var isWaitingLong: Bool {
        guard case .pending(let since) = status else { return false }
        return isDelayed || Date().timeIntervalSince(since) > DELAYED_AFTER
    }

    /// Once the transfer has left, the attempt is no longer publishing and the SDK no longer holds it, as it can
    /// after this screen is opened again
    private var isSent: Bool {
        !isPublishing && !(publication.map { isReserveKeyTransferPending(bodyHash: $0.bodyHash) } ?? false)
    }

    private var stage: Stage {
        switch status {
        case .ready: .ready
        case .pending: isWaitingLong && isSent ? .delayed : .sending
        case .notPrepared: isPublishing ? .sending : failureReason == nil ? .before : .failed
        }
    }

    var body: some View {
        WithPerceptionTracking {
            InsetList(topPadding: 8, spacing: 16) {
                hero
                switch stage {
                case .before:
                    factsCard
                case .sending, .delayed:
                    stepsCard
                case .ready:
                    recordCard
                case .failed:
                    failureCard
                }
                notes
            }
            .animation(.default, value: stage)
            .safeAreaInset(edge: .bottom) { actionBar }
            // Touches wait while the passcode screen opens, and the controls keep their look meanwhile
            .allowsHitTesting(!isSubmitting)
            .task(id: WatchKey(status: status, attempt: attempt, balance: gramBalance)) { await watch() }
            .task(id: status) { await waitForDelay() }
            .onDisappear { if dismissalLock?.isShowing == false { releaseDismissal() } }
            .onChange(of: status) { newStatus in
                guard newStatus == .ready else { return }
                isFresh = true
                Haptics.play(.success)
            }
            .onChange(of: stage) { newStage in
                if newStage != .sending { releaseDismissal() }
                guard newStage != .before else { return }
                UIAccessibility.post(notification: .announcement, argument: lang(heroTitleKey))
            }
        }
    }

    private var gramBalance: BigInt? { accountContext.balances[TONCOIN_TOKEN_ID] }

    // MARK: - Hero

    private var hero: some View {
        VStack(spacing: 0) {
            QuantumOrb(color: heroColor)
                .opacity(QuantumOrbView.isSupported ? 0 : 1)
                .frame(width: HERO_SIZE.width, height: HERO_SIZE.height)
                .overlay(alignment: .bottom) {
                    if stage == .ready {
                        heroBadge("checkmark", color: Color.air.positiveAmount).offset(x: 34, y: -28)
                    } else if stage == .failed {
                        heroBadge("exclamationmark", color: Color.air.error).offset(x: 34, y: -28)
                    }
                }
                .accessibilityHidden(true)
                .padding(.bottom, 20)
            Text(lang(heroTitleKey))
                .textStyle(.screenTitle, scaling: .dynamic)
                .multilineTextAlignment(.center)
                .accessibilityAddTraits(.isHeader)
                .padding(.bottom, 8)
            Text(lang(heroLeadKey))
                .textStyle(.body, scaling: .dynamic)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .padding(.bottom, 14)
        .padding(.horizontal, 24)
        .background(alignment: .top) {
            if QuantumOrbView.isSupported {
                GeometryReader { proxy in
                    QuantumOrbCanvas(
                        mood: orbMood,
                        orbCentre: CGPoint(x: proxy.size.width / 2, y: ORB_CANVAS_LEAD + HERO_SIZE.height / 2)
                    )
                    .frame(height: ORB_CANVAS_HEIGHT)
                    .offset(y: -ORB_CANVAS_LEAD)
                }
                .accessibilityHidden(true)
            }
        }
    }

    private var orbMood: QuantumOrbMood {
        switch stage {
        case .ready: .ready
        case .failed: .failed
        case .sending, .delayed: .busy
        case .before: isSubmitting ? .busy : .calm
        }
    }

    /// The state is told by colour and by shape at once: a badge marks a wallet that is ready and an attempt that failed
    private var heroColor: Color {
        switch stage {
        case .ready: Color.air.positiveAmount
        case .failed: Color.air.error
        case .before, .sending, .delayed: Color.accentColor
        }
    }

    private func heroBadge(_ symbol: String, color: Color) -> some View {
        Image(systemName: symbol)
            .font(.system(size: 13, weight: .bold))
            .foregroundStyle(.white)
            .frame(width: HERO_BADGE_SIZE, height: HERO_BADGE_SIZE)
            .background(color, in: Circle())
            .padding(3)
            .background(Color.air.groupedBackground, in: Circle())
            .transition(.scale.combined(with: .opacity))
    }

    private var heroTitleKey: String {
        switch stage {
        case .ready: "$qp_ready_title"
        case .delayed: "$qp_slow_title"
        case .failed: "$qp_failed_title"
        case .sending: "$qp_adding"
        case .before: "$qp_not_ready_title"
        }
    }

    private var heroLeadKey: String {
        switch stage {
        case .ready: "$qp_ready_nothing"
        case .delayed: "$qp_slow_text"
        case .failed: "$qp_failed_text"
        case .sending: "$qp_fact_same"
        case .before: "$qp_lead"
        }
    }

    // MARK: - Cards

    private var factsCard: some View {
        InsetSection(addDividers: false) {
            VStack(alignment: .leading, spacing: 14) {
                ForEach(FACTS, id: \.key) { fact in
                    HStack(alignment: .firstTextBaseline, spacing: 12) {
                        Image(systemName: fact.symbol)
                            .font(.system(size: 19, weight: .regular))
                            .foregroundStyle(.tint)
                            .frame(width: FACT_ICON_WIDTH)
                            .accessibilityHidden(true)
                        Text(lang(fact.key))
                            .textStyle(.body, scaling: .dynamic)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 16)
            .padding(.vertical, 18)
            InsetDivider()
            feeRow
        }
    }

    private var feeRow: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 12) {
                Text(lang(neededBalanceText == nil ? "Network Fee" : "$qp_needed_balance"))
                    .textStyle(.body, scaling: .dynamic)
                Spacer(minLength: 0)
                feeValue
            }
            if case .noFunds = estimate, stage == .before, neededBalanceText == nil {
                Label(lang("$qp_no_funds"), systemImage: "exclamationmark.circle")
                    .textStyle(.supporting, scaling: .dynamic)
                    .foregroundStyle(Color.air.secondaryLabel)
            }
        }
        .frame(maxWidth: .infinity, minHeight: ROW_MIN_HEIGHT - 28, alignment: .leading)
        .padding(.horizontal, 16)
        .padding(.vertical, 14)
    }

    /// A wallet short of funds sees one amount: what its balance has to hold
    private var neededBalanceText: String? {
        guard case .noFunds(let fee) = estimate, stage == .before else { return nil }
        // Every digit of the step is shown, as the fee format would round the amount back down
        return requiredBalance(fee).map {
            TokenAmount($0, .TONCOIN).formatted(nil, maxDecimals: REQUIRED_BALANCE_DECIMALS)
        }
    }

    @ViewBuilder private var feeValue: some View {
        switch estimate {
        case .loading:
            ProgressView().controlSize(.small)
        case .ready(let fee), .noFunds(let fee?):
            if let neededBalanceText {
                Text(neededBalanceText)
                    .textStyle(.body, content: .technical, scaling: .dynamic)
                    .foregroundStyle(Color.air.secondaryLabel)
            } else if let text = fee.realFee?.reserveKeyFeeText {
                Text("≈ " + text)
                    .textStyle(.body, content: .technical, scaling: .dynamic)
                    .foregroundStyle(Color.air.secondaryLabel)
            }
        case .noFunds(nil), .failed:
            Text("—").foregroundStyle(Color.air.secondaryLabel)
        }
    }

    private var stepsCard: some View {
        let areKeysCreated = hasCreatedKeys || !isPublishing
        return InsetSection(addDividers: false) {
            VStack(alignment: .leading, spacing: 24) {
                step(
                    areKeysCreated ? "$qp_step_keys" : "$qp_step_keys_creating",
                    state: areKeysCreated ? .done : .active
                )
                step(
                    isSent ? "$qp_step_sent" : "$qp_step_sending",
                    state: isSent ? .done : areKeysCreated ? .active : .waiting
                )
                step("$qp_step_confirming", state: isSent ? .active : .waiting)
                step("$qp_ready_title", state: .waiting)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 18)
            .padding(.vertical, 20)
        }
    }

    private func step(_ key: String, state: StepState) -> some View {
        HStack(spacing: 12) {
            Group {
                switch state {
                case .done:
                    Image(systemName: "checkmark")
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(Color.air.positiveAmount)
                case .active:
                    ProgressView().controlSize(.small)
                case .waiting:
                    Circle()
                        .strokeBorder(Color.air.secondaryLabel.opacity(0.6), lineWidth: 2)
                        .frame(width: 14, height: 14)
                }
            }
            .frame(width: STEP_MARK_SIZE, height: STEP_MARK_SIZE)
            .accessibilityHidden(true)
            Text(lang(key)).textStyle(.body, scaling: .dynamic)
        }
        .foregroundStyle(state == .waiting ? Color.air.secondaryLabel : Color.air.primaryLabel)
    }

    private var recordCard: some View {
        InsetSection {
            if let submissionDate = publication?.submissionDate {
                detailRow("$qp_added") {
                    Text(submissionDate.formatted(date: .abbreviated, time: .omitted))
                }
            }
            if let bodyHash = publication?.bodyHash {
                InsetButtonCell(alignment: .leading, action: { onCopyHash(bodyHash) }) {
                    HStack(spacing: 12) {
                        Text(lang("$qp_record_hash")).foregroundStyle(Color.air.primaryLabel)
                        Spacer(minLength: 0)
                        Text(shortened(bodyHash))
                            .textStyle(.body, content: .technical, scaling: .dynamic)
                            .foregroundStyle(Color.air.secondaryLabel)
                            .lineLimit(1)
                        Text(lang("Copy")).textStyle(.supporting, scaling: .dynamic).foregroundStyle(.tint)
                    }
                }
            }
            linkRow("$qp_history", symbol: nil, action: onShowTransaction)
            linkRow("View on Explorer", symbol: "arrow.up.right", action: onExplorer)
        } footer: {
            if wasAlreadyPublished {
                Text(lang("$qp_already"))
            }
        }
    }

    private var failureCard: some View {
        InsetSection {
            detailRow("$qp_reason") {
                Text(failureReason ?? "")
                    .foregroundStyle(Color.air.error)
                    .multilineTextAlignment(.trailing)
                    .lineLimit(REASON_LINE_LIMIT)
            }
            feeRow
        }
    }

    private func detailRow(_ labelKey: String, @ViewBuilder value: @escaping () -> some View) -> some View {
        InsetDetailCell(alignment: .firstTextBaseline) {
            Text(lang(labelKey))
        } value: {
            value().foregroundStyle(Color.air.secondaryLabel)
        }
    }

    private func linkRow(_ titleKey: String, symbol: String?, action: @escaping () -> Void) -> some View {
        InsetButtonCell(alignment: .leading, action: action) {
            HStack {
                Text(lang(titleKey)).foregroundStyle(Color.air.primaryLabel)
                Spacer()
                if let symbol {
                    Image(systemName: symbol)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(Color.air.secondaryLabel.opacity(0.6))
                } else {
                    InsetListChevron()
                }
            }
        }
    }

    private func shortened(_ hash: String) -> String {
        guard hash.count > HASH_HEAD_LENGTH + HASH_TAIL_LENGTH else { return hash }
        return "\(hash.prefix(HASH_HEAD_LENGTH))…\(hash.suffix(HASH_TAIL_LENGTH))"
    }

    private var notes: some View {
        VStack(spacing: 4) {
            if stage == .before || stage == .failed || stage == .ready {
                QuantumProtectionArticleLink()
            }
        }
        .padding(.top, 8)
        .padding(.horizontal, 34)
    }

    // MARK: - Action bar

    @ViewBuilder private var actionBar: some View {
        switch stage {
        case .before, .failed:
            barButton(primaryTitle, action: onPrimary)
        case .sending:
            // The attempt ends on this screen, so the way out comes with the record or with the delay
            EmptyView()
        case .delayed, .ready:
            // These screens are left with the navigation bar
            EmptyView()
        }
    }

    private func barButton(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title).lineLimit(1).minimumScaleFactor(0.7)
        }
        .buttonStyle(WUIButtonStyle(style: .primary))
        .padding(.horizontal, 16)
        .padding(.top, 8)
        .padding(.bottom, 16)
        .background(Color.air.groupedBackground)
    }

    /// An empty wallet cannot pay any fee, so the button does not wait for the estimate to say so
    private var isKnownEmpty: Bool {
        if case .loading = estimate { gramBalance == 0 } else { false }
    }

    private var primaryTitle: String {
        if isKnownEmpty { return lang("Add Funds") }
        return switch estimate {
        case .failed:
            lang("Try Again")
        case .noFunds:
            lang("Add Funds")
        case .loading, .ready:
            lang(stage == .failed ? "Try Again" : "Prepare Wallet")
        }
    }

    /// The transfer check needs the full fee on top of the amount the wallet sends to itself
    private func requiredBalance(_ fee: ExplainedTransferFee?) -> BigInt? {
        guard let fullFee = fee?.fullFee?.nativeSumOrTerms else { return nil }
        // Rounded up, so a top-up by the shown amount always passes the check
        let exact = RESERVE_KEY_SELF_TRANSFER_AMOUNT + fullFee
        return (exact + REQUIRED_BALANCE_STEP - 1) / REQUIRED_BALANCE_STEP * REQUIRED_BALANCE_STEP
    }

    // MARK: - Actions

    private func onPrimary() {
        // 2FA removal or an extension that disables the signature can appear while this screen is open
        guard !isSubmitting, accountContext.account.supportsReserveKeys else { return }
        if isKnownEmpty {
            AppActions.showReceive(accountContext: accountContext, chain: .ton)
            return
        }
        switch estimate {
        case .ready(let fee):
            onPrepare(fee: fee)
        case .noFunds:
            AppActions.showReceive(accountContext: accountContext, chain: .ton)
        case .failed:
            attempt += 1
        case .loading:
            // The button is ready before the fee is, so this tap goes on once the fee has arrived
            isStartPending = true
        }
    }

    private func onPrepare(fee: ExplainedTransferFee) {
        guard let vc = topWViewController() else { return }
        let progress = PublishProgress()
        let lock = DismissalLock()
        isDelayed = false
        let action = ProtectedAction.publishReserveKeys(account: accountContext.account, fee: fee) {
            isPublishing = true
        } onStage: { stage in
            switch stage {
            case .prepared(let prepared):
                // Held only from here: the 2FA check before it has no deadline, and the lookup after it has one
                lock.lock(vc)
                dismissalLock = lock
                hasCreatedKeys = true
                progress.bodyHash = prepared.bodyHash
                remember(ApiReserveKeyPublication(address: prepared.address, bodyHash: prepared.bodyHash))
            case .submitting:
                // Marked before the transfer leaves, so a launch after a crash mid-send does not offer to pay again
                if let bodyHash = progress.bodyHash {
                    await markSubmitted(bodyHash: bodyHash)
                }
                // The hold counts from this first mark, which a later mark of the same transfer does not move
                Task { @MainActor in
                    try? await Task.sleep(for: .seconds(DELAYED_AFTER))
                    if dismissalLock === lock { releaseDismissal() }
                }
            case .released:
                // The wait for the network starts once the SDK lets the transfer go, before a dialog about its outcome
                if let bodyHash = progress.bodyHash {
                    await markSubmitted(bodyHash: bodyHash)
                }
            case .mfaRequested:
                progress.hasIssuedMfaRequest = true
            }
        }
        Task { @MainActor in
            failureReason = nil
            hasCreatedKeys = false
            isSubmitting = true
            defer {
                isSubmitting = false
                isPublishing = false
                if stage != .sending || !lock.isShowing {
                    lock.unlock()
                    dismissalLock = nil
                }
            }
            switch await ProtectedActionExecutor.execute(action, on: vc) {
            case .completed(let receipt), .partiallyCommitted(let receipt, _):
                if let result = receipt.payload { await settle(result) }
            case .indeterminate:
                // Marked when the SDK let the transfer go, so the wait counts from then
                break
            case .cancelled:
                // An issued MFA request stays on the server, where it can still be approved, whatever closed its wait
                if !progress.hasIssuedMfaRequest, let bodyHash = progress.bodyHash {
                    accountContext.settings.clearReserveKeySubmission(bodyHash: bodyHash)
                }
            case .failed(let error):
                if !progress.hasIssuedMfaRequest, let bodyHash = progress.bodyHash {
                    accountContext.settings.clearReserveKeySubmission(bodyHash: bodyHash)
                }
                failureReason = reserveKeyFailureReason(error)
            }
        }
    }

    private func settle(_ result: ReserveKeyPublishResult) async {
        if let found = result.found {
            wasAlreadyPublished = true
            remember(found)
            return
        }
        // A transfer that waited for a second device leaves only now, so the wait for the network starts here
        isDelayed = false
        await markSubmitted(bodyHash: result.bodyHash)
    }

    private func onShowTransaction() {
        guard let txHash = publication?.txHash else { return }
        // The record opens for this wallet even when another one is active, as switching would close this screen
        let account = accountContext.account
        Task {
            let activities = (try? await Api.fetchTransactionById(
                chain: .ton,
                network: account.network,
                txHash: txHash,
                walletAddress: account.getAddress(chain: .ton) ?? ""
            )) ?? []
            // The transaction also carries the actions of the 2FA extension, which are not the record
            let records = activities.filter {
                if case .transaction(let transaction) = $0 { return transaction.reserveKeyRegistration != nil }
                return false
            }
            let address = account.getAddress(chain: .ton)
            let record = records.first {
                guard case .transaction(let transaction) = $0 else { return false }
                return transaction.reserveKeyRegistration?.wallet == address
            } ?? (records.count == 1 ? records.first : nil)
            guard let record else {
                AppActions.showError(error: DisplayError(text: lang("Transfer not found")))
                return
            }
            // The wallet's own record reads as in its feed, which names no sender for a transfer to itself
            AppActions.showActivityDetails(accountId: account.id, activity: record, context: .normal)
        }
    }

    private func onExplorer() {
        guard let txHash = publication?.txHash else { return }
        AppActions.openInBrowser(
            ExplorerHelper.txUrl(chain: .ton, txHash: txHash, isTraceId: false, network: accountContext.account.network)
        )
    }

    private func onCopyHash(_ hash: String) {
        AppActions.copyString(hash, toastMessage: lang("Copied"))
    }

    private func releaseDismissal() {
        dismissalLock?.unlock()
        dismissalLock = nil
    }

    // MARK: - Publication state

    private func markSubmitted(bodyHash: String) async {
        await accountContext.settings.markReserveKeySubmitted(bodyHash: bodyHash)
        accountContext.settleReserveKeySubmission()
    }

    private func remember(_ publication: ApiReserveKeyPublication) {
        accountContext.settings.rememberReserveKeyPublication(
            publication,
            walletAddress: accountContext.account.getAddress(chain: .ton)
        )
    }

    private func watch() async {
        switch status {
        case .ready:
            break
        case .notPrepared:
            // A request on the second device can still be approved later, so nothing is said about its fee
            let hasExpired = accountContext.takeReserveKeyExpiry()
            if hasExpired, accountContext.account.byChain[ApiChain.ton.rawValue]?.mfa == nil {
                failureReason = lang("$qp_expired")
            }
            await loadEstimate()
        case .pending(let since):
            await pollPublication(since: since)
        }
    }

    private func waitForDelay() async {
        guard case .pending(let since) = status else { return }
        isDelayed = false
        let remaining = DELAYED_AFTER - Date().timeIntervalSince(since)
        if remaining > 0 {
            try? await Task.sleep(for: .seconds(remaining))
        }
        if !Task.isCancelled { isDelayed = true }
    }

    private func loadEstimate() async {
        // A refresh keeps the last answer on screen, so the fee and the button do not flash
        if case .failed = estimate { estimate = .loading }
        let draft = try? await Api.checkReserveKeyRegistrationDraft(accountId: accountContext.accountId)
        // A newer estimate is already on its way once the balance has changed
        if Task.isCancelled { return }
        if draft?.error == .insufficientBalance {
            estimate = .noFunds(draft?.explainedFee)
        } else if let draft, draft.error == nil, let fee = draft.explainedFee, fee.realFee != nil {
            estimate = .ready(fee)
        } else {
            estimate = .failed
        }
        guard isStartPending else { return }
        isStartPending = false
        if case .ready(let fee) = estimate { onPrepare(fee: fee) }
    }

    private func pollPublication(since: Date) async {
        isSlow = Date().timeIntervalSince(since) > SLOW_AFTER
        while !Task.isCancelled {
            do {
                switch try await accountContext.refreshReserveKeyPublication() {
                case .confirmed, .unchanged:
                    return
                case .expired:
                    isSlow = false
                    return
                case .waiting:
                    break
                }
            } catch {
                if Task.isCancelled { return }
            }
            if Task.isCancelled { return }
            isSlow = Date().timeIntervalSince(since) > SLOW_AFTER
            try? await Task.sleep(for: isSlow ? SLOW_POLL_INTERVAL : FAST_POLL_INTERVAL)
        }
    }
}

/// The still form of the orb: two tilted orbits around a translucent sphere with a bright core
private struct QuantumOrb: View {
    let color: Color

    var body: some View {
        ZStack {
            orbit.rotationEffect(.degrees(-24))
            orbit.rotationEffect(.degrees(24))
            Circle()
                .fill(color.opacity(0.22))
                .overlay(Circle().strokeBorder(color, lineWidth: 2))
                .frame(width: 86, height: 86)
            Circle()
                .fill(.white)
                .frame(width: 30, height: 30)
        }
    }

    private var orbit: some View {
        Ellipse()
            .strokeBorder(color.opacity(0.5), lineWidth: 1.5)
            .frame(width: 208, height: 68)
    }
}
