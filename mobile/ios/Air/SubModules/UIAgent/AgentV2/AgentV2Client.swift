import Foundation
import WalletCore

/// Sends the user's files to the open support ticket of a thread; every call throws `ApiAgentV2SupportUploadError` with
/// the server's code as it fails
@MainActor
protocol AgentSupportUploadClient: AnyObject {
    /// Uploads `data`, at most 2 MiB, at once and gives the file's id
    func uploadSupportAttachment(
        threadId: String,
        attachment: AgentSupportOutgoingAttachment,
        data: Data
    ) async throws -> String
    /// Starts a chunked upload of `attachment`
    func beginSupportUpload(
        threadId: String,
        attachment: AgentSupportOutgoingAttachment
    ) async throws -> ApiAgentV2SupportUploadBeginResponse
    /// Sends `data` as the chunk `index` of the upload, replacing one sent before
    func uploadSupportChunk(threadId: String, uploadId: String, index: Int, data: Data) async throws
    /// Ends the upload once each of its chunks has arrived, and gives the file's id
    func completeSupportUpload(threadId: String, uploadId: String) async throws -> String
}

@MainActor
protocol AgentV2Client: AgentSupportUploadClient, Sendable {
    /// In-app support opens from one entry point at least
    var isAgentSupportEnabled: Bool { get }
    /// In-app support opens from `entryPoint`; Telegram support opens there otherwise
    func isAgentSupportEnabled(at entryPoint: AgentSupportEntryPoint) -> Bool
    func consent() async throws -> Bool
    /// The user's consent as the app last read or gave it, known at once: false until then
    var isConsentKnownGiven: Bool { get }
    /// Forgets the known consent, which a reset of the accounts deletes
    func forgetKnownConsent()
    func acceptConsent() async throws
    func updateHostContext(_ context: ApiAgentV2HostContext?) async throws
    /// A new pick of starter hints on every call, for the actions `host` gives the active account; without it, for the
    /// context the chat published. With `shouldListAll`, every eligible hint; without it, up to five.
    func starterHints(
        walletState: ApiAgentV2HintWalletState?,
        host: ApiAgentV2HostContext?,
        shouldListAll: Bool
    ) async throws -> ApiAgentV2StarterHints
    func supportHandoffStatus() async throws -> ApiAgentV2SupportHandoffStatus?
    /// When support replies, from the support team's shifts; nil when unknown
    func supportReplyTime() async throws -> ApiAgentV2SupportReplyTime?
    /// Whether a chat that support has takes the user's files; nil when unknown
    /// Throws when the SDK could not be asked, which leaves the status as last known
    func supportAttachmentsStatus() async throws -> ApiAgentV2SupportAttachmentsStatus?
    func hasSecretPhrase(_ text: String) async throws -> Bool
    func hasPrivateKey(_ text: String) async throws -> Bool
    /// The state of the account's total balance, once it is known
    func hintWalletState(of account: MAccount) -> ApiAgentV2HintWalletState?
    func loadAvailability() async
    func loadUserQuota() async
    func problemReportAvailability() async -> Bool
    func setChatActive(_ isActive: Bool) async
    func setSupportEventsRequested(consumerId: String, isRequested: Bool) async
    func defaultThread() async throws -> ApiAgentV2DefaultThreadResponse
    func listThreads(cursor: String?, limit: Int?, query: String?) async throws -> ApiAgentV2ThreadListResponse
    func createThread() async throws -> ApiAgentV2ThreadCreateResponse
    func createThread(news: ApiAgentV2ThreadNewsRequest) async throws -> ApiAgentV2ThreadCreateResponse
    func createThread(digest: ApiAgentV2ThreadDigestRequest) async throws -> ApiAgentV2ThreadCreateResponse
    func updateThread(id: String, update: ApiAgentV2ThreadUpdate) async throws -> ApiAgentV2ThreadUpdateResponse
    func deleteThread(id: String) async throws -> ApiAgentV2ThreadDeleteResponse
    func messages(threadId: String, cursor: String?, limit: Int) async throws -> ApiAgentV2ThreadHydration
    /// The files of a message with new links, read alone
    func messageAttachments(threadId: String, messageId: String) async throws -> [ApiAgentV2Attachment]
    /// The SDK's copy of the thread's latest messages; `nil` when it has none or cannot read it
    func cachedMessages(threadId: String) async -> ApiAgentV2CachedMessages?
    /// The id of a new run, chosen before it starts
    func makeClientRunId() -> String
    func startRun(_ command: ApiAgentV2RunCommand) async throws -> ApiAgentV2RunResult
    func retryRun(clientRunId: String) async throws -> ApiAgentV2RunResult?
    /// Stops every run of the thread
    func stopRun(threadId: String) async
    func clearThread(id: String, revision: Int) async throws -> ApiAgentV2MutationResult<ApiAgentV2ThreadClearResponse>
    /// Closes the thread's open support request and gives the thread as it is then
    func closeSupport(threadId: String) async throws -> ApiAgentV2ThreadSummary
    /// Rates the thread's latest closed support request and gives the thread with its rating; throws
    /// `supportRatingUnavailable` once nothing is left to rate
    func rateSupport(threadId: String, value: ApiAgentV2AnswerFeedback) async throws -> ApiAgentV2ThreadSummary
    func reportProblem(threadId: String, report: ApiAgentV2ProblemReport) async throws
    /// Returns the rating the server keeps for the answer
    func setMessageFeedback(
        threadId: String,
        messageId: String,
        feedback: ApiAgentV2AnswerFeedback?
    ) async throws -> ApiAgentV2AnswerFeedback?
    func actionPresentation(messageId: String, actionId: String) async throws -> ApiAgentV2ActionPresentation
    func resolveAction(messageId: String, actionId: String) async throws -> ApiAgentV2ResolvedAction
}

extension AgentV2Client {
    var isAgentSupportEnabled: Bool { false }
    func isAgentSupportEnabled(at entryPoint: AgentSupportEntryPoint) -> Bool { isAgentSupportEnabled }
    var isConsentKnownGiven: Bool { false }
    func forgetKnownConsent() {}
    func supportHandoffStatus() async -> ApiAgentV2SupportHandoffStatus? { nil }
    func supportReplyTime() async throws -> ApiAgentV2SupportReplyTime? { nil }
    func supportAttachmentsStatus() async throws -> ApiAgentV2SupportAttachmentsStatus? { nil }
    func messageAttachments(threadId: String, messageId: String) async throws -> [ApiAgentV2Attachment] { [] }

    func uploadSupportAttachment(
        threadId: String,
        attachment: AgentSupportOutgoingAttachment,
        data: Data
    ) async throws -> String {
        throw ApiAgentV2SupportUploadError(code: nil)
    }

    func beginSupportUpload(
        threadId: String,
        attachment: AgentSupportOutgoingAttachment
    ) async throws -> ApiAgentV2SupportUploadBeginResponse {
        throw ApiAgentV2SupportUploadError(code: nil)
    }

    func uploadSupportChunk(threadId: String, uploadId: String, index: Int, data: Data) async throws {
        throw ApiAgentV2SupportUploadError(code: nil)
    }

    func completeSupportUpload(threadId: String, uploadId: String) async throws -> String {
        throw ApiAgentV2SupportUploadError(code: nil)
    }

    /// A new pick of starter hints for `account`, read with its host context, as the list, search and a chat that hasn't
    /// published its context yet need. The context goes with the call only: publishing it stays with the chat.
    /// With `shouldListAll`, the search receives every eligible hint before it limits the visible suggestions.
    func loadStarterHints(for account: MAccount?, shouldListAll: Bool = false) async throws -> ApiAgentV2StarterHints {
        // Without the wallet the user is in, there is no context to read its actions from
        guard let account else {
            return try await starterHints(walletState: nil, host: nil, shouldListAll: shouldListAll)
        }
        let walletState = hintWalletState(of: account)
        let host = await AgentV2HostContextProvider.makeSnapshot(activeAccount: account)
        return try await starterHints(walletState: walletState, host: host, shouldListAll: shouldListAll)
    }

    func hintWalletState(of account: MAccount) -> ApiAgentV2HintWalletState? {
        let context = AccountContext(accountId: account.id)
        return ApiAgentV2HintWalletState(balance: context.balance?.amount, hasLoadedBalances: context.hasLoadedBalances)
    }
}

@MainActor
final class LiveAgentV2Client: AgentV2Client {
    var isAgentSupportEnabled: Bool {
        ConfigStore.shared.config?.isAgentSupportAvailable == true
    }

    func isAgentSupportEnabled(at entryPoint: AgentSupportEntryPoint) -> Bool {
        ConfigStore.shared.config?.isAgentSupportEnabled(at: entryPoint) == true
    }

    /// The consent as the app last read or gave it, shared by every chat and list
    private static var isConsentKnownGiven = false

    var isConsentKnownGiven: Bool {
        Self.isConsentKnownGiven
    }

    func consent() async throws -> Bool {
        let isGiven = try await Api.getAgentV2Consent()
        Self.isConsentKnownGiven = isGiven
        return isGiven
    }

    func forgetKnownConsent() {
        Self.isConsentKnownGiven = false
    }

    func acceptConsent() async throws {
        _ = try await Api.acceptAgentV2Consent()
        Self.isConsentKnownGiven = true
    }

    func updateHostContext(_ context: ApiAgentV2HostContext?) async throws {
        _ = try await Api.updateAgentV2HostContext(context)
    }

    func starterHints(
        walletState: ApiAgentV2HintWalletState?,
        host: ApiAgentV2HostContext?,
        shouldListAll: Bool
    ) async throws -> ApiAgentV2StarterHints {
        try await Api.getAgentV2StarterHints(walletState: walletState, host: host, shouldListAll: shouldListAll)
    }

    func supportHandoffStatus() async throws -> ApiAgentV2SupportHandoffStatus? {
        try await Api.getAgentV2SupportHandoffStatus()
    }

    func supportReplyTime() async throws -> ApiAgentV2SupportReplyTime? {
        try await Api.getAgentV2SupportReplyTime()
    }

    func supportAttachmentsStatus() async throws -> ApiAgentV2SupportAttachmentsStatus? {
        try await Api.getAgentV2SupportAttachmentsStatus()
    }

    func hasSecretPhrase(_ text: String) async throws -> Bool {
        try await Api.getHasAgentV2SecretPhrase(text)
    }

    func hasPrivateKey(_ text: String) async throws -> Bool {
        try await Api.getHasAgentV2PrivateKey(text)
    }

    func uploadSupportAttachment(
        threadId: String,
        attachment: AgentSupportOutgoingAttachment,
        data: Data
    ) async throws -> String {
        try await Api.uploadAgentV2SupportAttachment(ApiAgentV2SupportAttachmentUpload(
            threadId: threadId,
            kind: attachment.kind,
            mime: attachment.mime,
            fileName: attachment.fileName,
            dataBase64: await Self.encodeBase64(data)
        ))
    }

    func beginSupportUpload(
        threadId: String,
        attachment: AgentSupportOutgoingAttachment
    ) async throws -> ApiAgentV2SupportUploadBeginResponse {
        try await Api.beginAgentV2SupportUpload(ApiAgentV2SupportUploadBegin(
            threadId: threadId,
            kind: attachment.kind,
            mime: attachment.mime,
            fileName: attachment.fileName,
            byteSize: attachment.byteSize,
            width: attachment.width,
            height: attachment.height,
            durationMs: attachment.durationMs
        ))
    }

    func uploadSupportChunk(threadId: String, uploadId: String, index: Int, data: Data) async throws {
        try await Api.uploadAgentV2SupportChunk(ApiAgentV2SupportUploadChunk(
            threadId: threadId,
            uploadId: uploadId,
            index: index,
            dataBase64: await Self.encodeBase64(data)
        ))
    }

    func completeSupportUpload(threadId: String, uploadId: String) async throws -> String {
        try await Api.completeAgentV2SupportUpload(ApiAgentV2SupportUploadCompletion(threadId: threadId, uploadId: uploadId))
    }

    // Megabytes take a moment to encode, which stays off the main thread
    @concurrent nonisolated private static func encodeBase64(_ data: Data) async -> String {
        data.base64EncodedString()
    }

    func loadAvailability() async {
        try? await Api.getAgentV2Availability()
    }

    func loadUserQuota() async {
        try? await Api.getAgentV2UserQuota()
    }

    func problemReportAvailability() async -> Bool {
        (try? await Api.getAgentV2ProblemReportAvailability()) == true
    }

    func setChatActive(_ isActive: Bool) async {
        try? await Api.setAgentV2ChatActive(isActive)
    }

    func setSupportEventsRequested(consumerId: String, isRequested: Bool) async {
        try? await Api.setAgentV2SupportEventsRequested(consumerId: consumerId, isRequested: isRequested)
    }

    func defaultThread() async throws -> ApiAgentV2DefaultThreadResponse {
        try await Api.getAgentV2DefaultThread()
    }

    func listThreads(cursor: String?, limit: Int?, query: String?) async throws -> ApiAgentV2ThreadListResponse {
        try await Api.listAgentV2Threads(cursor: cursor, limit: limit, query: query)
    }

    func createThread() async throws -> ApiAgentV2ThreadCreateResponse {
        try await Api.createAgentV2Thread()
    }

    func createThread(news: ApiAgentV2ThreadNewsRequest) async throws -> ApiAgentV2ThreadCreateResponse {
        try await Api.createAgentV2Thread(news: news)
    }

    func createThread(digest: ApiAgentV2ThreadDigestRequest) async throws -> ApiAgentV2ThreadCreateResponse {
        try await Api.createAgentV2Thread(digest: digest)
    }

    func updateThread(id: String, update: ApiAgentV2ThreadUpdate) async throws -> ApiAgentV2ThreadUpdateResponse {
        try await Api.updateAgentV2Thread(threadId: id, update: update)
    }

    func deleteThread(id: String) async throws -> ApiAgentV2ThreadDeleteResponse {
        try await Api.deleteAgentV2Thread(threadId: id)
    }

    func messages(threadId: String, cursor: String?, limit: Int) async throws -> ApiAgentV2ThreadHydration {
        try await Api.getAgentV2Messages(threadId: threadId, cursor: cursor, limit: limit)
    }

    func messageAttachments(threadId: String, messageId: String) async throws -> [ApiAgentV2Attachment] {
        try await Api.getAgentV2MessageAttachments(threadId: threadId, messageId: messageId)
    }

    func cachedMessages(threadId: String) async -> ApiAgentV2CachedMessages? {
        await Api.getAgentV2CachedMessages(threadId: threadId)
    }

    func makeClientRunId() -> String {
        UUID().uuidString.lowercased()
    }

    func startRun(_ command: ApiAgentV2RunCommand) async throws -> ApiAgentV2RunResult {
        try await Api.startAgentV2Run(command)
    }

    func retryRun(clientRunId: String) async throws -> ApiAgentV2RunResult? {
        try await Api.retryAgentV2Run(clientRunId: clientRunId)
    }

    func stopRun(threadId: String) async {
        try? await Api.stopAgentV2Run(threadId: threadId)
    }

    func clearThread(id: String, revision: Int) async throws -> ApiAgentV2MutationResult<ApiAgentV2ThreadClearResponse> {
        try await Api.clearAgentV2Thread(threadId: id, expectedRevision: revision)
    }

    func closeSupport(threadId: String) async throws -> ApiAgentV2ThreadSummary {
        try await Api.closeAgentV2Support(threadId: threadId).thread
    }

    func rateSupport(threadId: String, value: ApiAgentV2AnswerFeedback) async throws -> ApiAgentV2ThreadSummary {
        try await Api.rateAgentV2Support(threadId: threadId, value: value).thread
    }

    func reportProblem(threadId: String, report: ApiAgentV2ProblemReport) async throws {
        _ = try await Api.reportAgentV2Problem(threadId: threadId, report: report)
    }

    func setMessageFeedback(
        threadId: String,
        messageId: String,
        feedback: ApiAgentV2AnswerFeedback?
    ) async throws -> ApiAgentV2AnswerFeedback? {
        try await Api.setAgentV2MessageFeedback(threadId: threadId, messageId: messageId, feedback: feedback).feedback
    }

    func actionPresentation(messageId: String, actionId: String) async throws -> ApiAgentV2ActionPresentation {
        try await Api.getAgentV2ActionPresentation(messageId: messageId, actionId: actionId)
    }

    func resolveAction(messageId: String, actionId: String) async throws -> ApiAgentV2ResolvedAction {
        try await Api.resolveAgentV2Action(messageId: messageId, actionId: actionId)
    }
}
