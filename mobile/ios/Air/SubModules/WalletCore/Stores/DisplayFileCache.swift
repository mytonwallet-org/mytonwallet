import Foundation

/// A versioned JSON file read and written on a background queue in the order requested,
/// so a read sees every save requested before it and none requested after it.
final class DisplayFileCache<Contents: Codable & Sendable>: Sendable {
    private struct Envelope: Codable {
        var version: Int
        var contents: Contents
    }

    let url: URL
    private let version: Int
    private let queue: DispatchQueue

    init(url: URL, version: Int) {
        self.url = url
        self.version = version
        queue = DispatchQueue(label: "io.mywallet.display-cache." + url.lastPathComponent, qos: .utility)
    }

    /// Queues the read at once; the task returns the contents. A file in another format is removed.
    func load() -> Task<Contents?, Never> {
        let contents = AsyncStream<Contents?>(bufferingPolicy: .bufferingNewest(1)) { continuation in
            queue.async { [self] in
                continuation.yield(read())
                continuation.finish()
            }
        }
        return Task {
            for await value in contents { return value }
            return nil
        }
    }

    /// Saving nil removes the file.
    func save(_ contents: Contents?) {
        queue.async { [self] in store(contents) }
    }

    func flush() async {
        await withCheckedContinuation { continuation in
            queue.async { continuation.resume() }
        }
    }

    private func read() -> Contents? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        guard let envelope = try? JSONDecoder().decode(Envelope.self, from: data), envelope.version == version else {
            try? FileManager.default.removeItem(at: url)
            return nil
        }
        return envelope.contents
    }

    private func store(_ contents: Contents?) {
        guard let contents else {
            try? FileManager.default.removeItem(at: url)
            return
        }
        do {
            try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            let data = try JSONEncoder().encode(Envelope(version: version, contents: contents))
            try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            var storedURL = url
            var resources = URLResourceValues()
            resources.isExcludedFromBackup = true
            try storedURL.setResourceValues(resources)
        } catch {
            // Keep the last complete file if a display-cache write fails.
        }
    }
}
