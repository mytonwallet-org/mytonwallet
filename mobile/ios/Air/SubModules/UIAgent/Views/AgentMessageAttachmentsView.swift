import AVFoundation
import UIKit
import UIComponents
import WalletContext
import WalletCore

/// The pictures and video frames the chat has shown, by attachment id, so a message keeps them as its server copy
/// replaces the one on the device and as the server renews their links
@MainActor
enum AgentSupportMediaCache {
    private static let images: NSCache<NSString, UIImage> = {
        let cache = NSCache<NSString, UIImage>()
        cache.countLimit = 32
        return cache
    }()

    static func getImage(for attachment: AgentSupportAttachment) -> UIImage? {
        images.object(forKey: attachment.id as NSString)
    }

    static func setImage(_ image: UIImage, for attachment: AgentSupportAttachment) {
        images.setObject(image, forKey: attachment.id as NSString)
    }

    /// The picture, or a video's first frame, of `attachment` on the device shows for the server's copy `attachmentId`
    static func adopt(_ attachment: AgentSupportOutgoingAttachment, as attachmentId: String) {
        let local = attachment.displayAttachment
        if let image = getImage(for: local) {
            images.setObject(image, forKey: attachmentId as NSString)
        }
    }
}

/// A file's upload over its tile: a ring that fills as the file uploads, or turns while how far is unknown, round a
/// cross that cancels it; once the upload failed, an arrow that sends it again or a cross that drops it
final class AgentUploadProgressView: UIControl {
    enum Mode: Equatable {
        case uploading(Double?)
        case retry
        case remove
    }

    static let size: CGFloat = 44
    private static let ringWidth: CGFloat = 2.5
    private static let ringInset: CGFloat = 3
    private static let glyphPointSize: CGFloat = 14
    /// A ring always shows a sliver, so an upload that just started reads as one
    private static let minimumProgress: CGFloat = 0.03
    private static let spinKey = "spin"

    private let ringLayer = CAShapeLayer()
    private let glyphView = UIImageView()
    private(set) var mode: Mode = .uploading(0)

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = UIColor.black.withAlphaComponent(0.4)
        layer.cornerRadius = Self.size / 2
        ringLayer.fillColor = UIColor.clear.cgColor
        ringLayer.strokeColor = UIColor.white.cgColor
        ringLayer.lineWidth = Self.ringWidth
        ringLayer.lineCap = .round
        layer.addSublayer(ringLayer)
        glyphView.tintColor = .white
        glyphView.contentMode = .center
        glyphView.isUserInteractionEnabled = false
        addSubview(glyphView)
        isAccessibilityElement = true
        accessibilityTraits = .button
        setMode(.uploading(0))
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        glyphView.frame = bounds
        ringLayer.frame = bounds
        let radius = Self.size / 2 - Self.ringInset - Self.ringWidth / 2
        ringLayer.path = UIBezierPath(
            arcCenter: CGPoint(x: bounds.midX, y: bounds.midY),
            radius: radius,
            startAngle: -.pi / 2,
            endAngle: .pi * 3 / 2,
            clockwise: true
        ).cgPath
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        updateSpin()
    }

    func setMode(_ mode: Mode) {
        let previous = self.mode
        self.mode = mode
        let symbol: String
        switch mode {
        case .uploading(let progress):
            symbol = "xmark"
            ringLayer.isHidden = false
            let end = progress.map { max(Self.minimumProgress, min(1, CGFloat($0))) } ?? 0.25
            if case .uploading(let previousProgress) = previous, previousProgress != nil, progress != nil {
                ringLayer.strokeEnd = end
            } else {
                CATransaction.begin()
                CATransaction.setDisableActions(true)
                ringLayer.strokeEnd = end
                CATransaction.commit()
            }
            accessibilityLabel = lang("$agent_support_upload_cancel")
            accessibilityValue = progress.map { Self.formatPercent($0) }
        case .retry:
            symbol = "arrow.clockwise"
            ringLayer.isHidden = true
            accessibilityLabel = lang("Retry")
            accessibilityValue = nil
        case .remove:
            symbol = "xmark"
            ringLayer.isHidden = true
            accessibilityLabel = lang("Remove")
            accessibilityValue = nil
        }
        glyphView.image = UIImage(
            systemName: symbol,
            withConfiguration: UIImage.SymbolConfiguration(pointSize: Self.glyphPointSize, weight: .bold)
        )
        updateSpin()
    }

    static func formatPercent(_ progress: Double) -> String {
        "\(Int(min(1, max(0, progress)) * 100))%"
    }

    /// While how far is unknown, a quarter of the ring turns once a second
    private func updateSpin() {
        let isSpinning = window != nil && mode == .uploading(nil) && !UIAccessibility.isReduceMotionEnabled
        guard isSpinning != (ringLayer.animation(forKey: Self.spinKey) != nil) else { return }
        if isSpinning {
            let spin = CABasicAnimation(keyPath: "transform.rotation.z")
            spin.fromValue = 0
            spin.toValue = 2 * CGFloat.pi
            spin.duration = 1
            spin.repeatCount = .infinity
            ringLayer.add(spin, forKey: Self.spinKey)
        } else {
            ringLayer.removeAnimation(forKey: Self.spinKey)
        }
    }
}

/// The pictures, videos and files of a message to or from support, as its bubble shows them above its text
final class AgentMessageAttachmentsView: UIView {
    /// The pictures stand 2 pt apart, in a grid at most 260 pt wide with rounded outer corners
    private static let gridGap: CGFloat = 2
    private static let gridMaxWidth: CGFloat = 260
    private static let gridCornerRadius: CGFloat = 10
    /// A single picture keeps its shape between these aspect ratios, and is 4:3 while its size is unknown
    private static let minAspectRatio: CGFloat = 0.8
    private static let maxAspectRatio: CGFloat = 2
    private static let defaultAspectRatio: CGFloat = 4 / 3
    private static let fileRowHeight: CGFloat = 48
    private static let fileRowGap: CGFloat = 4
    private static let fileRowMaxWidth: CGFloat = 240
    private static let sectionGap: CGFloat = 6

    /// A tap on a picture or a video
    var onOpenMedia: ((AgentSupportAttachment, UIImageView) -> Void)?
    /// A tap on a file, as logs are, with the row it shows in
    var onOpenFile: ((AgentSupportAttachment, UIView) -> Void)?
    /// A tap on the cross of a file on its way, or of one that failed and cannot go again
    var onCancelUpload: (() -> Void)?
    /// A tap on a file that failed to upload and can go again
    var onRetryUpload: (() -> Void)?

    private var tiles: [AgentAttachmentTileView] = []
    private var fileRows: [AgentAttachmentFileRowView] = []
    private var upload: AgentAttachmentUploadState?
    private lazy var widthConstraint = widthAnchor.constraint(equalToConstant: 0)
    private lazy var heightConstraint = heightAnchor.constraint(equalToConstant: 0)

    override init(frame: CGRect) {
        super.init(frame: frame)
        translatesAutoresizingMaskIntoConstraints = false
        widthConstraint.priority = .required
        NSLayoutConstraint.activate([widthConstraint, heightConstraint])
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    /// The picture's view of `attachmentID`, which the viewer opens from and closes into
    func getImageView(attachmentID: String) -> UIImageView? {
        tiles.first { $0.attachment?.id == attachmentID }?.imageView
    }

    /// Shows `attachments` at most `maxWidth` wide, with how they upload
    func configure(
        attachments: [AgentSupportAttachment],
        upload: AgentAttachmentUploadState?,
        maxWidth: CGFloat,
        isOutgoing: Bool
    ) {
        self.upload = upload
        let media = attachments.filter(\.isMedia)
        let files = attachments.filter { !$0.isMedia }
        while tiles.count < media.count {
            let tile = AgentAttachmentTileView()
            tile.onTap = { [weak self, weak tile] in
                guard let self, let tile, let attachment = tile.attachment else { return }
                if self.upload?.failure?.canRetry == true {
                    self.onRetryUpload?()
                } else if self.upload == nil {
                    self.onOpenMedia?(attachment, tile.imageView)
                }
            }
            tile.progressView.addTarget(self, action: #selector(progressTapped), for: .touchUpInside)
            addSubview(tile)
            tiles.append(tile)
        }
        while tiles.count > media.count {
            tiles.removeLast().removeFromSuperview()
        }
        while fileRows.count < files.count {
            let row = AgentAttachmentFileRowView()
            row.onTap = { [weak self, weak row] in
                // While the file uploads or failed to, only its circle reacts
                guard let self, let row, let attachment = row.attachment, self.getMode(of: attachment) == nil else { return }
                self.onOpenFile?(attachment, row)
            }
            row.progressView.addTarget(self, action: #selector(progressTapped), for: .touchUpInside)
            addSubview(row)
            fileRows.append(row)
        }
        while fileRows.count > files.count {
            fileRows.removeLast().removeFromSuperview()
        }

        let gridWidth = media.isEmpty ? 0 : min(maxWidth, Self.gridMaxWidth)
        let frames = Self.getGridFrames(
            count: media.count,
            width: gridWidth,
            aspectRatio: media.count == 1 ? Self.getAspectRatio(of: media[0]) : Self.defaultAspectRatio
        )
        let gridHeight = frames.map(\.maxY).max() ?? 0
        let isRightToLeft = effectiveUserInterfaceLayoutDirection == .rightToLeft
        for (index, tile) in tiles.enumerated() {
            var frame = frames[index]
            if isRightToLeft { frame.origin.x = gridWidth - frame.maxX }
            tile.frame = frame
            tile.layer.cornerRadius = Self.gridCornerRadius
            tile.configure(
                attachment: media[index],
                mode: getMode(of: media[index]),
                percent: getPercent(of: media[index]),
                isOutgoing: isOutgoing
            )
        }

        let filesWidth = files.isEmpty ? 0 : min(maxWidth, Self.fileRowMaxWidth)
        var y = gridHeight + (media.isEmpty || files.isEmpty ? 0 : Self.sectionGap)
        for (index, row) in fileRows.enumerated() {
            row.frame = CGRect(x: 0, y: y, width: filesWidth, height: Self.fileRowHeight)
            row.configure(
                attachment: files[index],
                mode: getMode(of: files[index]),
                percent: getPercent(of: files[index]),
                isOutgoing: isOutgoing
            )
            y += Self.fileRowHeight + Self.fileRowGap
        }
        let height = files.isEmpty ? gridHeight : y - Self.fileRowGap
        widthConstraint.constant = max(gridWidth, filesWidth)
        heightConstraint.constant = height
        if isRightToLeft {
            for row in fileRows { row.frame.origin.x = widthConstraint.constant - row.frame.maxX }
        }
    }

    @objc private func progressTapped() {
        if upload?.failure?.canRetry == true {
            onRetryUpload?()
        } else {
            onCancelUpload?()
        }
    }

    /// No circle shows for a file that has uploaded, or for a message whose files have all uploaded
    private func getMode(of attachment: AgentSupportAttachment) -> AgentUploadProgressView.Mode? {
        guard let upload else { return nil }
        if let failure = upload.failure {
            return failure.canRetry ? .retry : .remove
        }
        guard let progress = upload.progress[attachment.id] else { return nil }
        if progress == 1 { return nil }
        return .uploading(progress)
    }

    private func getPercent(of attachment: AgentSupportAttachment) -> String? {
        guard let upload, upload.failure == nil, case let progress?? = upload.progress[attachment.id],
              progress < 1, attachment.kind != .image else { return nil }
        return AgentUploadProgressView.formatPercent(progress)
    }

    private static func getAspectRatio(of attachment: AgentSupportAttachment) -> CGFloat {
        guard let width = attachment.width, let height = attachment.height, height > 0 else { return defaultAspectRatio }
        return CGFloat(width) / CGFloat(height)
    }

    /// The frames of `count` pictures, one to four, in a grid `width` wide, a single one shaped by `aspectRatio`
    static func getGridFrames(count: Int, width: CGFloat, aspectRatio: CGFloat) -> [CGRect] {
        let half = ((width - gridGap) / 2).rounded(.down)
        let second = half + gridGap
        switch count {
        case 0:
            return []
        case 1:
            let ratio = min(maxAspectRatio, max(minAspectRatio, aspectRatio))
            return [CGRect(x: 0, y: 0, width: width, height: (width / ratio).rounded())]
        case 2:
            return [
                CGRect(x: 0, y: 0, width: half, height: half),
                CGRect(x: second, y: 0, width: width - second, height: half),
            ]
        case 3:
            return [
                CGRect(x: 0, y: 0, width: width, height: half),
                CGRect(x: 0, y: second, width: half, height: half),
                CGRect(x: second, y: second, width: width - second, height: half),
            ]
        default:
            return [
                CGRect(x: 0, y: 0, width: half, height: half),
                CGRect(x: second, y: 0, width: width - second, height: half),
                CGRect(x: 0, y: second, width: half, height: half),
                CGRect(x: second, y: second, width: width - second, height: half),
            ]
        }
    }
}

/// A picture or a video in a message's grid: a video shows its first frame, a play button and its length, which give
/// way to its upload's circle and percentage while it goes
private final class AgentAttachmentTileView: UIView {
    private static let playSize: CGFloat = 44
    private static let pillInset: CGFloat = 6
    private static let pillHorizontalPadding: CGFloat = 6
    private static let pillHeight: CGFloat = 18

    let imageView = WImageView()
    let progressView = AgentUploadProgressView()
    var onTap: (() -> Void)?
    private(set) var attachment: AgentSupportAttachment?
    private let playView = UIImageView()
    private let pillLabel = UILabel()
    private let pillView = UIView()
    /// A file the server removed shows only this, in its tile's place
    private let removedLabel = UILabel()
    private var posterTask: Task<Void, Never>?

    override init(frame: CGRect) {
        super.init(frame: frame)
        clipsToBounds = true
        backgroundColor = UIColor.secondarySystemFill
        imageView.contentMode = .scaleAspectFill
        imageView.clipsToBounds = true
        addSubview(imageView)

        playView.image = UIImage(
            systemName: "play.fill",
            withConfiguration: UIImage.SymbolConfiguration(pointSize: 18, weight: .bold)
        )
        playView.tintColor = .white
        playView.contentMode = .center
        playView.backgroundColor = UIColor.black.withAlphaComponent(0.4)
        playView.layer.cornerRadius = Self.playSize / 2
        playView.clipsToBounds = true
        addSubview(playView)

        pillView.backgroundColor = UIColor.black.withAlphaComponent(0.4)
        pillView.layer.cornerRadius = Self.pillHeight / 2
        pillLabel.font = UIFont.monospacedDigitSystemFont(ofSize: 12, weight: .medium)
        pillLabel.textColor = .white
        pillView.addSubview(pillLabel)
        addSubview(pillView)

        addSubview(progressView)

        removedLabel.text = lang("$agent_support_attachment_removed")
        removedLabel.font = .systemFont(ofSize: 13, weight: .medium)
        removedLabel.textAlignment = .center
        removedLabel.numberOfLines = 2
        removedLabel.isHidden = true
        addSubview(removedLabel)

        addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(handleTap)))
        isAccessibilityElement = true
        accessibilityTraits = .button
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    func configure(
        attachment: AgentSupportAttachment,
        mode: AgentUploadProgressView.Mode?,
        percent: String?,
        isOutgoing: Bool
    ) {
        let isNewAttachment = self.attachment?.id != attachment.id || self.attachment?.url != attachment.url
            || self.attachment?.isRemoved != attachment.isRemoved
        self.attachment = attachment
        let isRemoved = attachment.isRemoved
        if isNewAttachment {
            if isRemoved {
                posterTask?.cancel()
                posterTask = nil
                imageView.loadImage(url: nil)
                imageView.image = nil
            } else {
                loadPicture(of: attachment)
            }
        }
        removedLabel.isHidden = !isRemoved
        // In the bubble's own colours, over a faint fill that keeps the tile's shape
        let removedColor = isOutgoing ? tintColor.foregroundForTintedBackground : UIColor.label
        removedLabel.textColor = removedColor.withAlphaComponent(0.7)
        backgroundColor = isRemoved ? removedColor.withAlphaComponent(0.08) : .secondarySystemFill
        let isVideo = attachment.kind == .video
        progressView.isHidden = mode == nil
        if let mode, progressView.mode != mode { progressView.setMode(mode) }
        playView.isHidden = !isVideo || mode != nil || isRemoved
        let pillText = isRemoved ? nil : percent ?? (isVideo ? attachment.durationMs.map(Self.formatDuration) : nil)
        pillLabel.text = pillText
        pillView.isHidden = pillText == nil
        accessibilityLabel = isRemoved
            ? lang("$agent_support_attachment_removed")
            : isVideo ? lang("$agent_support_video") : lang("Picture")
        accessibilityHint = isVideo && mode == nil && !isRemoved ? lang("$agent_support_video_play") : nil
        accessibilityTraits = isRemoved ? .staticText : .button
        accessibilityElements = mode == nil ? nil : [progressView]
        isAccessibilityElement = mode == nil
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        imageView.frame = bounds
        removedLabel.frame = bounds.insetBy(dx: 8, dy: 0)
        playView.frame = CGRect(
            x: bounds.midX - Self.playSize / 2,
            y: bounds.midY - Self.playSize / 2,
            width: Self.playSize,
            height: Self.playSize
        )
        progressView.frame = playView.frame
        let labelSize = pillLabel.sizeThatFits(CGSize(width: bounds.width, height: Self.pillHeight))
        let pillWidth = labelSize.width + 2 * Self.pillHorizontalPadding
        let pillX = effectiveUserInterfaceLayoutDirection == .rightToLeft
            ? bounds.maxX - Self.pillInset - pillWidth
            : Self.pillInset
        pillView.frame = CGRect(
            x: pillX,
            y: bounds.maxY - Self.pillInset - Self.pillHeight,
            width: pillWidth,
            height: Self.pillHeight
        )
        pillLabel.frame = CGRect(x: Self.pillHorizontalPadding, y: 0, width: labelSize.width, height: Self.pillHeight)
    }

    @objc private func handleTap() {
        guard attachment?.isRemoved != true else { return }
        onTap?()
    }

    private func loadPicture(of attachment: AgentSupportAttachment) {
        posterTask?.cancel()
        posterTask = nil
        if let image = AgentSupportMediaCache.getImage(for: attachment) {
            imageView.loadImage(url: nil)
            imageView.image = image
            return
        }
        imageView.loadImage(url: nil)
        switch attachment.kind {
        case .image where attachment.url.isFileURL:
            loadLocalImage(attachment.url, for: attachment)
        case .image:
            imageView.loadImage(url: attachment.url) { [weak self] isLoaded in
                guard isLoaded, let self, self.attachment?.id == attachment.id, let image = self.imageView.image else { return }
                AgentSupportMediaCache.setImage(image, for: attachment)
            }
        case .video:
            if let posterURL = attachment.posterURL {
                loadLocalImage(posterURL, for: attachment)
            } else {
                posterTask = Task { [weak self] in
                    let poster = await AgentSupportVideoMetadata.readPoster(of: AVURLAsset(url: attachment.url))
                    guard !Task.isCancelled, let self, self.attachment?.id == attachment.id, let poster else { return }
                    let image = UIImage(cgImage: poster)
                    AgentSupportMediaCache.setImage(image, for: attachment)
                    self.imageView.image = image
                }
            }
        case .logs:
            break
        }
    }

    private func loadLocalImage(_ url: URL, for attachment: AgentSupportAttachment) {
        let size = CGSize(width: bounds.width * 2, height: bounds.height * 2)
        posterTask = Task { [weak self] in
            guard let image = UIImage(contentsOfFile: url.path) else { return }
            let prepared = await image.byPreparingThumbnail(ofSize: size.width > 0 ? size : CGSize(width: 520, height: 520)) ?? image
            guard !Task.isCancelled, let self, self.attachment?.id == attachment.id else { return }
            AgentSupportMediaCache.setImage(prepared, for: attachment)
            self.imageView.image = prepared
        }
    }

    static func formatDuration(_ durationMs: Int) -> String {
        let seconds = max(0, durationMs / 1000)
        return String(format: "%d:%02d", seconds / 60, seconds % 60)
    }
}

/// A file of a message, as logs are: its icon in a circle, its name over its size; its upload's circle and percentage
/// take their place while it goes. A tap shares the file.
private final class AgentAttachmentFileRowView: UIView {
    private static let iconSize: CGFloat = 40
    private static let textGap: CGFloat = 10

    let progressView = AgentUploadProgressView()
    var onTap: (() -> Void)?
    private(set) var attachment: AgentSupportAttachment?
    private let iconView = UIImageView()
    private let nameLabel = UILabel()
    private let sizeLabel = UILabel()

    override init(frame: CGRect) {
        super.init(frame: frame)
        iconView.image = UIImage(
            systemName: "doc.zipper",
            withConfiguration: UIImage.SymbolConfiguration(pointSize: 18, weight: .medium)
        )
        iconView.contentMode = .center
        iconView.layer.cornerRadius = Self.iconSize / 2
        iconView.clipsToBounds = true
        addSubview(iconView)
        nameLabel.font = UIFont.systemFont(ofSize: 15, weight: .medium)
        nameLabel.lineBreakMode = .byTruncatingMiddle
        addSubview(nameLabel)
        sizeLabel.font = UIFont.systemFont(ofSize: 13)
        addSubview(sizeLabel)
        addSubview(progressView)
        addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(handleTap)))
        isAccessibilityElement = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    func configure(
        attachment: AgentSupportAttachment,
        mode: AgentUploadProgressView.Mode?,
        percent: String?,
        isOutgoing: Bool
    ) {
        self.attachment = attachment
        let color = isOutgoing ? tintColor.foregroundForTintedBackground : UIColor.label
        iconView.tintColor = color
        iconView.backgroundColor = color.withAlphaComponent(0.16)
        nameLabel.textColor = color
        sizeLabel.textColor = color.withAlphaComponent(0.7)
        nameLabel.text = attachment.kind == .logs ? lang("$agent_support_logs_file") : attachment.fileName
        sizeLabel.text = attachment.isRemoved
            ? lang("$agent_support_attachment_removed")
            : percent ?? ByteCountFormatter.string(fromByteCount: Int64(attachment.byteSize), countStyle: .file)
        progressView.isHidden = mode == nil
        if let mode, progressView.mode != mode { progressView.setMode(mode) }
        iconView.isHidden = mode != nil
        accessibilityLabel = [nameLabel.text, sizeLabel.text].compactMap { $0 }.joined(separator: ", ")
        accessibilityTraits = attachment.isRemoved ? .staticText : .button
        accessibilityElements = mode == nil ? nil : [progressView]
        isAccessibilityElement = mode == nil
        setNeedsLayout()
    }

    override func accessibilityActivate() -> Bool {
        guard attachment?.isRemoved == false else { return false }
        onTap?()
        return true
    }

    @objc private func handleTap() {
        guard attachment?.isRemoved == false else { return }
        onTap?()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let isRightToLeft = effectiveUserInterfaceLayoutDirection == .rightToLeft
        let iconX = isRightToLeft ? bounds.width - Self.iconSize : 0
        iconView.frame = CGRect(x: iconX, y: (bounds.height - Self.iconSize) / 2, width: Self.iconSize, height: Self.iconSize)
        progressView.frame = CGRect(
            x: iconView.frame.midX - AgentUploadProgressView.size / 2,
            y: iconView.frame.midY - AgentUploadProgressView.size / 2,
            width: AgentUploadProgressView.size,
            height: AgentUploadProgressView.size
        )
        let textWidth = max(0, bounds.width - Self.iconSize - Self.textGap)
        let textX = isRightToLeft ? 0 : Self.iconSize + Self.textGap
        let nameHeight = nameLabel.font.lineHeight
        let sizeHeight = sizeLabel.font.lineHeight
        let top = (bounds.height - nameHeight - sizeHeight - 2) / 2
        nameLabel.frame = CGRect(x: textX, y: top, width: textWidth, height: nameHeight)
        sizeLabel.frame = CGRect(x: textX, y: top + nameHeight + 2, width: textWidth, height: sizeHeight)
        nameLabel.textAlignment = isRightToLeft ? .right : .left
        sizeLabel.textAlignment = nameLabel.textAlignment
    }
}

/// The files the next message to support takes, over the field: a row of thumbnails, each with a cross that removes it
final class AgentPendingAttachmentsView: UIView {
    static let height: CGFloat = 64
    static let spacing: CGFloat = 8
    private static let itemSize: CGFloat = 56
    private static let itemGap: CGFloat = 8
    private static let cornerRadius: CGFloat = 12
    private static let removeSize: CGFloat = 22

    var onRemove: ((String) -> Void)?
    /// Called by a tap on a thumbnail, with its attachment's id
    var onOpen: ((String) -> Void)?
    private var items: [(id: String, view: UIView, imageView: UIImageView, removeButton: UIButton)] = []

    func configure(attachments: [AgentSupportAttachment]) {
        items.forEach { $0.view.removeFromSuperview() }
        items = attachments.map { attachment in
            let view = UIView()
            view.backgroundColor = .secondarySystemFill
            view.layer.cornerRadius = Self.cornerRadius
            view.layer.cornerCurve = .continuous
            view.clipsToBounds = true
            let imageView = UIImageView()
            imageView.contentMode = .scaleAspectFill
            // The media viewer flies from the picture with its corners
            imageView.layer.cornerRadius = Self.cornerRadius
            imageView.layer.cornerCurve = .continuous
            imageView.clipsToBounds = true
            view.addSubview(imageView)
            if attachment.kind == .video {
                let play = UIImageView(image: UIImage(
                    systemName: "play.circle.fill",
                    withConfiguration: UIImage.SymbolConfiguration(pointSize: 18)
                ))
                play.tintColor = .white
                play.contentMode = .center
                play.autoresizingMask = [.flexibleWidth, .flexibleHeight]
                play.frame = CGRect(x: 0, y: 0, width: Self.itemSize, height: Self.itemSize)
                view.addSubview(play)
            }
            let id = attachment.id
            let openButton = UIButton(type: .custom)
            openButton.accessibilityLabel = lang(attachment.kind == .video ? "$agent_support_video" : "Picture")
            openButton.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            openButton.frame = CGRect(x: 0, y: 0, width: Self.itemSize, height: Self.itemSize)
            openButton.addAction(UIAction { [weak self] _ in self?.onOpen?(id) }, for: .touchUpInside)
            view.addSubview(openButton)
            let removeButton = UIButton(type: .system)
            removeButton.setImage(UIImage(
                systemName: "xmark.circle.fill",
                withConfiguration: UIImage.SymbolConfiguration(pointSize: 18)
            ), for: .normal)
            removeButton.tintColor = .white
            removeButton.layer.shadowColor = UIColor.black.cgColor
            removeButton.layer.shadowOpacity = 0.3
            removeButton.layer.shadowRadius = 2
            removeButton.layer.shadowOffset = .zero
            removeButton.accessibilityLabel = lang("Remove")
            removeButton.addAction(UIAction { [weak self] _ in self?.onRemove?(id) }, for: .touchUpInside)
            view.addSubview(removeButton)
            view.isAccessibilityElement = false
            addSubview(view)
            let imageURL = attachment.kind == .video ? attachment.posterURL : attachment.url
            if let imageURL {
                let size = CGSize(width: Self.itemSize * 2, height: Self.itemSize * 2)
                Task { [weak imageView] in
                    guard let image = UIImage(contentsOfFile: imageURL.path) else { return }
                    let thumbnail = await image.byPreparingThumbnail(ofSize: size) ?? image
                    imageView?.image = thumbnail
                }
            }
            return (id: id, view: view, imageView: imageView, removeButton: removeButton)
        }
        setNeedsLayout()
    }

    /// The picture of the thumbnail of attachment `id`, which the media viewer opens from and closes into
    func getImageView(id: String) -> UIImageView? {
        items.first { $0.id == id }?.imageView
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let isRightToLeft = effectiveUserInterfaceLayoutDirection == .rightToLeft
        for (index, item) in items.enumerated() {
            let offset = CGFloat(index) * (Self.itemSize + Self.itemGap)
            let x = isRightToLeft ? bounds.width - offset - Self.itemSize : offset
            item.view.frame = CGRect(x: x, y: bounds.height - Self.itemSize, width: Self.itemSize, height: Self.itemSize)
            item.imageView.frame = item.view.bounds
            let removeX = isRightToLeft ? 2 : Self.itemSize - Self.removeSize - 2
            item.removeButton.frame = CGRect(x: removeX, y: 2, width: Self.removeSize, height: Self.removeSize)
        }
    }
}
