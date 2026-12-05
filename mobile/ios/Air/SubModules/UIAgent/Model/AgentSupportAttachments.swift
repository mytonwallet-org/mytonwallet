import AVFoundation
import Foundation
import ImageIO
import UIKit
import UniformTypeIdentifiers
import WalletContext
import WalletCore

/// What the server takes from the user in a chat support has
enum AgentSupportLimits {
    static let maxAttachments = 4
    static let maxAttachmentBytes = 2 * 1024 * 1024
    /// The largest video, as picked and as it goes once converted
    static let maxVideoBytes = 25 * 1024 * 1024
    /// A video streams over its link for as long as it plays, so a link this close to its end reads as gone
    static let linkExpiryMargin: TimeInterval = 10 * 60
}

/// A file of a message to or from support, as the chat shows it
struct AgentSupportAttachment: Equatable, Hashable, Sendable {
    let id: String
    let kind: ApiAgentV2AttachmentKind
    /// The server's signed link, or the file on the device while its message goes
    let url: URL
    let fileName: String?
    let byteSize: Int
    let width: Int?
    let height: Int?
    let durationMs: Int?
    /// A video's first frame on the device; a video from the server has none, and its tile reads the frame itself
    var posterURL: URL? = nil
    /// When the server's link stops working; nil for a file on the device
    var urlExpiresAt: Date? = nil
    /// The server removed the file, which then shows as no longer available
    var isRemoved = false

    var isMedia: Bool {
        kind != .logs
    }

    /// The server's link no longer works, or ends within `AgentSupportLimits.linkExpiryMargin`, and a history read
    /// gives a new one
    func isLinkExpired(at date: Date = Date()) -> Bool {
        urlExpiresAt.map { $0 <= date.addingTimeInterval(AgentSupportLimits.linkExpiryMargin) } ?? false
    }

    /// The name a shared copy of the file takes: the last part of its own name, or the logs' name for logs without one.
    /// A name of a directory, as `..` or `/`, names no file of its own.
    var shareFileName: String {
        let name = fileName.map { ($0 as NSString).lastPathComponent } ?? ""
        guard name.isEmpty || name == "." || name == ".." || name == "/" else { return name }
        return "\(lang("$agent_support_logs_file")).zip"
    }

    /// The server's file, or nil for a link that isn't http(s)
    init?(_ attachment: ApiAgentV2Attachment) {
        guard let url = URL(string: attachment.url), url.scheme == "https" || url.scheme == "http" else { return nil }
        id = attachment.id
        kind = attachment.kind
        self.url = url
        fileName = attachment.fileName
        byteSize = attachment.byteSize
        width = attachment.width
        height = attachment.height
        durationMs = attachment.durationMs
        urlExpiresAt = AgentV2DateParser.date(attachment.urlExpiresAt)
        isRemoved = attachment.isRemoved == true
    }

    init(
        id: String,
        kind: ApiAgentV2AttachmentKind,
        url: URL,
        fileName: String?,
        byteSize: Int,
        width: Int? = nil,
        height: Int? = nil,
        durationMs: Int? = nil,
        posterURL: URL? = nil
    ) {
        self.id = id
        self.kind = kind
        self.url = url
        self.fileName = fileName
        self.byteSize = byteSize
        self.width = width
        self.height = height
        self.durationMs = durationMs
        self.posterURL = posterURL
    }
}

/// A file the user sends to support, kept on the device until its message goes. It uploads once: a message sent again
/// names the `attachmentId` of the first upload, and a video's upload that failed midway goes on from its
/// `chunkedUpload`.
@MainActor
final class AgentSupportOutgoingAttachment {
    let kind: ApiAgentV2AttachmentKind
    let mime: String
    let fileName: String
    let fileURL: URL
    let byteSize: Int
    let width: Int?
    let height: Int?
    let durationMs: Int?
    let posterURL: URL?
    var attachmentId: String?
    var chunkedUpload: AgentChunkedUpload?

    /// How the file shows in the user's bubble until the server's copy of the message loads
    let displayAttachment: AgentSupportAttachment

    init(
        kind: ApiAgentV2AttachmentKind,
        mime: String,
        fileName: String,
        fileURL: URL,
        byteSize: Int,
        width: Int? = nil,
        height: Int? = nil,
        durationMs: Int? = nil,
        posterURL: URL? = nil
    ) {
        self.kind = kind
        self.mime = mime
        self.fileName = fileName
        self.fileURL = fileURL
        self.byteSize = byteSize
        self.width = width
        self.height = height
        self.durationMs = durationMs
        self.posterURL = posterURL
        displayAttachment = AgentSupportAttachment(
            id: "local-\(UUID().uuidString.lowercased())",
            kind: kind,
            url: fileURL,
            fileName: fileName,
            byteSize: byteSize,
            width: width,
            height: height,
            durationMs: durationMs,
            posterURL: posterURL
        )
    }
}

enum AgentSupportAttachmentError: Error {
    /// A video over `AgentSupportLimits.maxVideoBytes`, which the user learns of before anything uploads
    case videoTooLarge
    case unsupported
    case logsTooLarge
}

/// Prepares on the device the files the user sends to support
@MainActor
enum AgentSupportAttachmentFiles {
    private static let directoryName = "agent-support-attachments"
    /// Files of messages sent long ago, whose bubbles show the server's copies by now
    private static let staleFileAge: TimeInterval = 24 * 60 * 60
    private static let fileNameIDLength = 8
    /// The files of attachments still held, as by a message that failed and waits for Retry, which the cleanup of old
    /// files leaves
    private static var heldFileNames: Set<String> = []

    /// The picture or video `provider` gives as the server takes it: a picture as `prepareImage` makes it, a video as
    /// `prepareVideo` does
    static func prepareMedia(from provider: NSItemProvider) async throws -> AgentSupportOutgoingAttachment {
        if provider.hasItemConformingToTypeIdentifier(UTType.movie.identifier) {
            return try await prepareVideo(from: provider)
        }
        guard provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) else {
            throw AgentSupportAttachmentError.unsupported
        }
        return try await prepareImage(from: provider)
    }

    /// A screenshot as a picture the server takes, as `prepareImage` makes one
    static func prepareScreenshot(_ screenshot: UIImage) async throws -> AgentSupportOutgoingAttachment {
        let directory = try makeDirectory()
        let id = makeFileID()
        let sourceURL = directory.appending(component: "screenshot-\(id).png")
        let fileURL = directory.appending(component: "photo-\(id).jpg")
        // A full screen takes long to compress, which would hold up the chat
        let size = try await Task.detached(priority: .userInitiated) {
            defer { try? FileManager.default.removeItem(at: sourceURL) }
            guard let png = screenshot.pngData() else { throw AgentSupportAttachmentError.unsupported }
            try png.write(to: sourceURL, options: .atomic)
            return try AgentSupportImageEncoder.encode(contentsOf: sourceURL, to: fileURL)
        }.value
        let byteSize = try getFileSize(fileURL)
        heldFileNames.insert(fileURL.lastPathComponent)
        return AgentSupportOutgoingAttachment(
            kind: .image,
            mime: "image/jpeg",
            fileName: fileURL.lastPathComponent,
            fileURL: fileURL,
            byteSize: byteSize,
            width: Int(size.width),
            height: Int(size.height)
        )
    }

    /// The archive of the app's logs within the server's limit, as the debug menu shares it
    static func prepareLogs() async throws -> AgentSupportOutgoingAttachment {
        let archiveURL = try await SupportDiagnostics.prepareLogsExportFile(maxByteSize: AgentSupportLimits.maxAttachmentBytes)
        defer { try? FileManager.default.removeItem(at: archiveURL) }
        let byteSize = try getFileSize(archiveURL)
        guard byteSize <= AgentSupportLimits.maxAttachmentBytes else { throw AgentSupportAttachmentError.logsTooLarge }
        let fileURL = try makeDirectory().appending(component: archiveURL.lastPathComponent)
        try? FileManager.default.removeItem(at: fileURL)
        try FileManager.default.copyItem(at: archiveURL, to: fileURL)
        heldFileNames.insert(fileURL.lastPathComponent)
        return AgentSupportOutgoingAttachment(
            kind: .logs,
            mime: "application/zip",
            fileName: fileURL.lastPathComponent,
            fileURL: fileURL,
            byteSize: byteSize
        )
    }

    static func delete(_ attachment: AgentSupportOutgoingAttachment) {
        try? FileManager.default.removeItem(at: attachment.fileURL)
        heldFileNames.remove(attachment.fileURL.lastPathComponent)
        if let posterURL = attachment.posterURL {
            try? FileManager.default.removeItem(at: posterURL)
            heldFileNames.remove(posterURL.lastPathComponent)
        }
    }

    /// The picture as a JPEG the server takes: upright, its longest side at most 2560 px and at most 2 MiB. The new
    /// encoding carries none of the original's metadata, as its location.
    private static func prepareImage(from provider: NSItemProvider) async throws -> AgentSupportOutgoingAttachment {
        let directory = try makeDirectory()
        let fileURL = directory.appending(component: "photo-\(makeFileID()).jpg")
        let size = try await loadFile(from: provider, type: .image) { url in
            try AgentSupportImageEncoder.encode(contentsOf: url, to: fileURL)
        }
        let byteSize = try getFileSize(fileURL)
        heldFileNames.insert(fileURL.lastPathComponent)
        return AgentSupportOutgoingAttachment(
            kind: .image,
            mime: "image/jpeg",
            fileName: fileURL.lastPathComponent,
            fileURL: fileURL,
            byteSize: byteSize,
            width: Int(size.width),
            height: Int(size.height)
        )
    }

    /// The video as H.264 in MP4, which every viewer plays, with its size, length and first frame read from it. Throws
    /// `AgentSupportAttachmentError.videoTooLarge` for a video over `AgentSupportLimits.maxVideoBytes`, picked or
    /// converted.
    private static func prepareVideo(from provider: NSItemProvider) async throws -> AgentSupportOutgoingAttachment {
        let directory = try makeDirectory()
        let id = makeFileID()
        let type = provider.hasItemConformingToTypeIdentifier(UTType.mpeg4Movie.identifier) ? UTType.mpeg4Movie : .quickTimeMovie
        guard provider.hasItemConformingToTypeIdentifier(type.identifier) else { throw AgentSupportAttachmentError.unsupported }
        let sourceURL = directory.appending(component: "video-\(id)-source.\(type == .mpeg4Movie ? "mp4" : "mov")")
        let fileURL = directory.appending(component: "video-\(id).mp4")
        let posterURL = directory.appending(component: "video-\(id)-poster.jpg")
        defer { try? FileManager.default.removeItem(at: sourceURL) }
        do {
            try await loadFile(from: provider, type: type) { url in
                guard try getFileSize(url) <= AgentSupportLimits.maxVideoBytes else {
                    throw AgentSupportAttachmentError.videoTooLarge
                }
                try FileManager.default.copyItem(at: url, to: sourceURL)
            }
            try await AgentSupportVideoConverter.convert(sourceURL, to: fileURL)
            guard try getFileSize(fileURL) <= AgentSupportLimits.maxVideoBytes else {
                throw AgentSupportAttachmentError.videoTooLarge
            }
            let metadata = await AgentSupportVideoMetadata.read(fileURL, posterURL: posterURL)
            let byteSize = try getFileSize(fileURL)
            heldFileNames.insert(fileURL.lastPathComponent)
            if metadata.hasPoster { heldFileNames.insert(posterURL.lastPathComponent) }
            return AgentSupportOutgoingAttachment(
                kind: .video,
                mime: "video/mp4",
                fileName: fileURL.lastPathComponent,
                fileURL: fileURL,
                byteSize: byteSize,
                width: metadata.width,
                height: metadata.height,
                durationMs: metadata.durationMs,
                posterURL: metadata.hasPoster ? posterURL : nil
            )
        } catch {
            try? FileManager.default.removeItem(at: fileURL)
            try? FileManager.default.removeItem(at: posterURL)
            throw error
        }
    }

    /// Runs `read` on the file `provider` gives, which is gone once `read` returns
    private static func loadFile<Value: Sendable>(
        from provider: NSItemProvider,
        type: UTType,
        read: @escaping @Sendable (URL) throws -> Value
    ) async throws -> Value {
        try await withCheckedThrowingContinuation { continuation in
            _ = provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, error in
                guard let url else {
                    continuation.resume(throwing: error ?? AgentSupportAttachmentError.unsupported)
                    return
                }
                continuation.resume(with: Result(catching: { try read(url) }))
            }
        }
    }

    private static func makeDirectory() throws -> URL {
        let fileManager = FileManager.default
        let directory = try fileManager.url(for: .cachesDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
            .appending(component: directoryName, directoryHint: .isDirectory)
        try fileManager.createDirectory(at: directory, withIntermediateDirectories: true)
        let staleBefore = Date().addingTimeInterval(-staleFileAge)
        let files = (try? fileManager.contentsOfDirectory(
            at: directory,
            includingPropertiesForKeys: [.contentModificationDateKey]
        )) ?? []
        for file in files {
            let modified = try? file.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate
            if let modified, modified < staleBefore, !heldFileNames.contains(file.lastPathComponent) {
                try? fileManager.removeItem(at: file)
            }
        }
        return directory
    }

    private static func makeFileID() -> String {
        String(UUID().uuidString.lowercased().prefix(fileNameIDLength))
    }
}

/// Makes a video H.264 in MP4, as Android's player and some browsers decode neither HEVC nor QuickTime
enum AgentSupportVideoConverter {
    /// Writes `source` to `destination`, repackaged when its pictures are H.264 already, encoded again otherwise
    @concurrent static func convert(_ source: URL, to destination: URL) async throws {
        let asset = AVURLAsset(url: source)
        if await isH264(asset), await export(asset, preset: AVAssetExportPresetPassthrough, to: destination) {
            return
        }
        // Repackaging fails on a sound MP4 cannot hold, which encoding again turns into AAC
        try? FileManager.default.removeItem(at: destination)
        guard await export(asset, preset: AVAssetExportPreset1920x1080, to: destination) else {
            try? FileManager.default.removeItem(at: destination)
            throw AgentSupportAttachmentError.unsupported
        }
    }

    private static func isH264(_ asset: AVAsset) async -> Bool {
        guard let track = try? await asset.loadTracks(withMediaType: .video).first,
              let formats = try? await track.load(.formatDescriptions), !formats.isEmpty else { return false }
        return formats.allSatisfy { CMFormatDescriptionGetMediaSubType($0) == kCMVideoCodecType_H264 }
    }

    private static func export(_ asset: AVAsset, preset: String, to destination: URL) async -> Bool {
        guard let session = AVAssetExportSession(asset: asset, presetName: preset) else { return false }
        session.shouldOptimizeForNetworkUse = true
        // A video would otherwise keep the original's metadata, as its location
        session.metadataItemFilter = .forSharing()
        if #available(iOS 18, *) {
            return (try? await session.export(to: destination, as: .mp4)) != nil
        }
        session.outputURL = destination
        session.outputFileType = .mp4
        await session.export()
        return session.status == .completed
    }
}

private func getFileSize(_ url: URL) throws -> Int {
    try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
}

/// Encodes pictures for support as JPEGs within the server's limit
enum AgentSupportImageEncoder {
    static let maxSide = 2560
    private static let startQuality = 0.85
    private static let minQuality = 0.55
    private static let qualityStep = 0.1
    private static let scaleStep = 0.75

    /// Writes the picture at `source` to `destination` and gives its size in pixels
    static func encode(contentsOf source: URL, to destination: URL) throws -> CGSize {
        guard let imageSource = CGImageSourceCreateWithURL(source as CFURL, nil),
              let image = CGImageSourceCreateThumbnailAtIndex(imageSource, 0, [
                  kCGImageSourceCreateThumbnailFromImageAlways: true,
                  // The thumbnail is the picture turned upright by its orientation
                  kCGImageSourceCreateThumbnailWithTransform: true,
                  kCGImageSourceThumbnailMaxPixelSize: maxSide,
                  kCGImageSourceShouldCacheImmediately: true,
              ] as CFDictionary) else {
            throw AgentSupportAttachmentError.unsupported
        }
        guard let encoded = encodeJpeg(image, maxBytes: AgentSupportLimits.maxAttachmentBytes) else {
            throw AgentSupportAttachmentError.unsupported
        }
        try encoded.data.write(to: destination, options: .atomic)
        return encoded.size
    }

    /// Lower qualities first, then smaller sizes, until the picture fits `maxBytes`. A JPEG has no transparency, so
    /// the picture lies on white. Nil when not even a single pixel could be encoded, as when memory runs out.
    static func encodeJpeg(_ image: CGImage, maxBytes: Int) -> (data: Data, size: CGSize)? {
        var size = CGSize(width: image.width, height: image.height)
        while true {
            if let flat = flatten(image, size: size) {
                var quality = startQuality
                while quality >= minQuality - 0.001 {
                    if let data = makeJpegData(flat, quality: quality), data.count <= maxBytes {
                        return (data, size)
                    }
                    quality -= qualityStep
                }
            }
            guard size.width > 1 || size.height > 1 else { return nil }
            size = CGSize(width: max(1, (size.width * scaleStep).rounded()), height: max(1, (size.height * scaleStep).rounded()))
        }
    }

    /// A JPEG of `image` without any metadata
    static func makeJpegData(_ image: CGImage, quality: Double) -> Data? {
        let data = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil) else {
            return nil
        }
        CGImageDestinationAddImage(destination, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
        return CGImageDestinationFinalize(destination) ? data as Data : nil
    }

    private static func flatten(_ image: CGImage, size: CGSize) -> CGImage? {
        let width = Int(size.width)
        let height = Int(size.height)
        guard let context = CGContext(
            data: nil,
            width: width,
            height: height,
            bitsPerComponent: 8,
            bytesPerRow: 0,
            space: CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
        ) else { return nil }
        let rect = CGRect(x: 0, y: 0, width: width, height: height)
        context.setFillColor(CGColor(gray: 1, alpha: 1))
        context.fill(rect)
        context.interpolationQuality = .high
        context.draw(image, in: rect)
        return context.makeImage()
    }
}

/// A video's size as it shows, turned by its transform, its length, and its first frame
struct AgentSupportVideoMetadata: Sendable {
    private static let posterMaxSide: CGFloat = 512
    private static let posterQuality = 0.8

    let width: Int?
    let height: Int?
    let durationMs: Int?
    let hasPoster: Bool

    /// Reads the video at `url` and writes its first frame as a JPEG to `posterURL`
    @concurrent static func read(_ url: URL, posterURL: URL) async -> AgentSupportVideoMetadata {
        let asset = AVURLAsset(url: url)
        let duration = try? await asset.load(.duration)
        var size: CGSize?
        if let track = try? await asset.loadTracks(withMediaType: .video).first,
           let geometry = try? await track.load(.naturalSize, .preferredTransform) {
            let turned = geometry.0.applying(geometry.1)
            size = CGSize(width: abs(turned.width), height: abs(turned.height))
        }
        let poster = await readPoster(of: asset)
        let hasPoster = poster.flatMap { AgentSupportImageEncoder.makeJpegData($0, quality: posterQuality) }
            .map { (try? $0.write(to: posterURL, options: .atomic)) != nil } ?? false
        return AgentSupportVideoMetadata(
            width: size.map { Int($0.width) }.flatMap { $0 > 0 ? $0 : nil },
            height: size.map { Int($0.height) }.flatMap { $0 > 0 ? $0 : nil },
            durationMs: duration.flatMap { $0.isNumeric ? Int(($0.seconds * 1000).rounded()) : nil },
            hasPoster: hasPoster
        )
    }

    /// The first frame of `asset`, its longest side at most 512 px; nil when it has none
    static func readPoster(of asset: AVAsset) async -> CGImage? {
        let generator = AVAssetImageGenerator(asset: asset)
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(width: posterMaxSide, height: posterMaxSide)
        return try? await generator.image(at: .zero).image
    }
}
