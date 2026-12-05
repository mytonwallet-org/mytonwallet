import Foundation
import GRDB
import Security
import WalletCore
import WalletContext
import WalletKeychain

enum StartupFailureClassifier {
    private static let lowDiskSpaceThresholdBytes: Int64 = 100 * 1024 * 1024

    static func classify(
        _ error: any Error,
        phase: StartupFailurePhase,
        isProtectedDataAvailable: Bool
    ) -> StartupFailure {
        let rootError = StartupFailureDiagnostics.rootCause(error)
        let kind: StartupFailureKind
        if hasKeychainLockStatus(error) {
            kind = isProtectedDataAvailable ? .keychainUnavailable : .keychainLocked
        } else if isKeychainFailure(rootError) {
            kind = .keychainUnavailable
        } else if isOutOfDiskSpace(rootError) {
            kind = .outOfDiskSpace
        } else if isLegacyDataCorruption(rootError) {
            kind = .legacyDataCorruption
        } else if isDatabaseFailure(rootError) {
            kind = .databaseFailure
        } else if isStorageWriteFailure(rootError) {
            kind = .storageWriteFailed
        } else if rootError is SdkError {
            kind = .bridgeFailure
        } else {
            kind = .unknown
        }

        let title = lang("Error")
        let technicalCode = "\(phase.rawValue).\(kind.rawValue)"
        let message: String
        switch kind {
        case .outOfDiskSpace:
            message = "There's not enough free storage space on your iPhone to start safely. Free up some space and try again."
        case .storageWriteFailed:
            message = "Couldn't save wallet data safely during startup. No automatic recovery action was taken. If this keeps happening, please export logs and contact support."
        case .legacyDataCorruption:
            message = "Stored wallet data looks damaged, so \(APP_NAME) couldn't continue safely. If this keeps happening, please export logs and contact support."
        case .databaseFailure:
            message = "\(APP_NAME) couldn't open its local wallet database safely. If this keeps happening, please export logs and contact support."
        case .bridgeFailure:
            message = "\(APP_NAME) couldn't finish wallet startup safely. If this keeps happening, please export logs and contact support."
        case .keychainUnavailable:
            message = "\(APP_NAME) couldn't reach your wallet keys safely. Your wallets weren't changed. If this keeps happening, please export logs and contact support."
        case .keychainLocked:
            message = "\(APP_NAME) can't reach your wallet keys while your iPhone is locked. Unlock it and try again."
        case .unknown:
            message = "\(APP_NAME) couldn't start safely. If this keeps happening, please export logs and contact support."
        }

        return StartupFailure(
            phase: phase,
            kind: kind,
            title: title,
            message: message,
            technicalCode: technicalCode,
            detailsText: StartupFailureDiagnostics.userFacingDetails(
                error,
                phase: phase,
                kind: kind,
                technicalCode: technicalCode
            )
        )
    }

    private static func isOutOfDiskSpace(_ error: any Error) -> Bool {
        if let databaseError = error as? DatabaseError {
            if databaseError.resultCode == .SQLITE_FULL || databaseError.extendedResultCode == .SQLITE_FULL {
                return true
            }
        }

        for nsError in StartupFailureDiagnostics.errorChain(error) {
            if nsError.domain == NSCocoaErrorDomain && nsError.code == NSFileWriteOutOfSpaceError {
                return true
            }
            if nsError.domain == NSPOSIXErrorDomain && nsError.code == Int(POSIXErrorCode.ENOSPC.rawValue) {
                return true
            }
        }

        guard let webViewDetails = StartupFailureDiagnostics.webViewStorageDetails(error) else {
            return false
        }
        if webViewDetails.localizedCaseInsensitiveContains("quotaexceeded") {
            if let available = StartupFailureDiagnostics.availableDiskBytes() {
                return available <= lowDiskSpaceThresholdBytes
            }
        }
        return false
    }

    private static func isLegacyDataCorruption(_ error: any Error) -> Bool {
        switch error {
        case GlobalStorageError.localStorageIsInvalidJson,
            GlobalStorageError.localStorageIsNotAString,
            GlobalStorageError.localStorageIsNull,
            GlobalStorageError.localStorageIsEmpty,
            GlobalStorageError.serializedValueIsNotAValidDict,
            GlobalMigrationError.stateVersionIsNil,
            is DecodingError:
            return true
        default:
            return false
        }
    }

    private static func isDatabaseFailure(_ error: any Error) -> Bool {
        guard let databaseError = error as? DatabaseError else {
            return false
        }
        switch databaseError.resultCode {
        case .SQLITE_CORRUPT, .SQLITE_NOTADB, .SQLITE_CANTOPEN, .SQLITE_IOERR, .SQLITE_READONLY, .SQLITE_SCHEMA:
            return true
        default:
            return false
        }
    }

    /// Whether the failure carries the status that the Keychain gives on a locked device. Other refusals
    /// share that status, so only the device's lock state tells which one it was.
    static func hasKeychainLockStatus(_ error: any Error) -> Bool {
        switch StartupFailureDiagnostics.rootCause(error) {
        case WalletKeychainMigrationError.keychainLocked,
            KeychainStorageProviderError.keychain(errSecInteractionNotAllowed):
            return true
        default:
            return false
        }
    }

    private static func isKeychainFailure(_ error: any Error) -> Bool {
        if error is WalletKeychainMigrationError {
            return true
        }
        if case KeychainStorageProviderError.keychain = error {
            return true
        }
        return false
    }

    private static func isStorageWriteFailure(_ error: any Error) -> Bool {
        switch error {
        case GlobalStorageError.localStorageSetItemError,
            GlobalStorageError.localStorageReadbackFailed,
            GlobalStorageError.serializationError:
            return true
        default:
            return false
        }
    }
}
