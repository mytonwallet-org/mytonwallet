
import Foundation

private let log = Log("Task")

public func withRetries<T>(_ count: Int, f: () async throws -> T, handleError: ((any Error) async throws -> ())? = nil) async throws -> T {
    if count >= 1 {
        for i in 0..<count {
            try await Task.sleep(for: .seconds(Double(i) * 0.5))
            do {
                return try await f()
            } catch {
                if let handleError {
                    try await handleError(error)
                } else {
                    log.info("\(error)")
                }
            }
            try Task.checkCancellation()
        }
    }
    return try await f()
}

extension Task where Success: Sendable, Failure == Never {
    /// The task's value, or nil once `timeout` passes. The wait never joins the task, which a bridge request that ignores
    /// cancellation would hold, and the task goes on.
    @MainActor
    public func value(timeout: Duration) async -> Success? {
        await withCheckedContinuation { continuation in
            var pending: CheckedContinuation<Success?, Never>? = continuation
            let timeoutTask = Task<Void, Never> { @MainActor in
                do { try await Task<Never, Never>.sleep(for: timeout) } catch { return }
                pending?.resume(returning: nil)
                pending = nil
            }
            Task<Void, Never> { @MainActor in
                let value = await self.value
                timeoutTask.cancel()
                pending?.resume(returning: value)
                pending = nil
            }
        }
    }
}
