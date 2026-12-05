import WalletContext
import WalletCore

extension ApiAgentV2ErrorCode {
    /// What the Agent tells the user of the error, in a chat's failure line or as a recording's failure
    public var agentMessage: String {
        switch self {
        case .clientUpdateRequired:
            lang("$agent_error_update_required")
        case .supportEscalationRateLimited:
            lang("$agent_support_rate_limited")
        case .deviceTokenMissing, .deviceTokenInvalid, .deviceTokenExpired, .profileIdInvalid, .profileDeleted:
            lang("$agent_error_session")
        case .userQuotaExhausted:
            lang("$agent_daily_limit_reached")
        case .rateLimited, .agentCapacityExhausted, .runBudgetExceeded,
             .outputLimitReached, .contextTooLargeRetryable, .deviceTokenRateLimited:
            lang("$agent_error_limit")
        case .toolUnsupported, .toolScopeMismatch, .toolResultAlreadySubmitted, .toolRejected,
             .walletContextChanged, .toolTimeout, .toolFailed, .toolResultTooLarge, .actionUnsupported:
            lang("$agent_error_tool")
        case .digestUnavailable:
            lang("$agent_digest_unavailable")
        case .marketDataUnavailable:
            lang("$agent_error_generic")
        case .newsUnavailable:
            lang("$agent_news_unavailable")
        case .networkError:
            lang("No internet connection. Please check your connection and try again.")
        case .providerTimeout, .providerUnavailable:
            lang("$agent_capacity_limit_unknown")
        case .invalidEvent:
            lang("$agent_error_invalid_response")
        case .recordingTooLarge:
            lang("$agent_error_recording_too_large")
        case .audioUnreadable:
            lang("$agent_error_audio_unreadable")
        case .transcriptionUnavailable:
            lang("$agent_error_transcription_unavailable")
        case .invalidRequest, .deviceIdInvalid, .idempotencyMismatch,
             .threadRevisionConflict, .threadNotFound, .threadRunInProgress, .runNotFound,
             .runInterrupted, .runReplayExpired, .messageNotFound, .messageNotEditable,
             .regenerateTargetInvalid, .followupReferenceInvalid, .feedbackTargetInvalid,
             .feedbackRevisionConflict, .providerCapabilityUnavailable, .providerError,
             .emptyResponse, .internalError, .consentRequired, .attachmentInvalid, .supportRatingUnavailable:
            lang("$agent_error_generic")
        }
    }
}
