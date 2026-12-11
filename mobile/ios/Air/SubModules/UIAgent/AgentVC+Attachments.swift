import PhotosUI
import UIKit
import UIComponents
import WalletContext
import WalletCore

private let log = Log("AgentVC+Attachments")

private extension AgentSupportAttachment {
    /// A picture or video the server still has; a removed one has nothing to open, and the viewer pages past it
    var opensInViewer: Bool {
        (kind == .image || kind == .video) && !isRemoved
    }
}

/// The pictures, videos and logs the user sends to support, and those support's messages show
extension AgentVC: PHPickerViewControllerDelegate {
    /// The leading circle offers to attach while support takes the user's files; files picked before support stopped
    /// taking them go
    func updateAttachOffer() {
        let canAttach = (model as? AgentV2Model)?.canAttachToSupport == true
        composerView.isAttachOffered = canAttach
        if !canAttach, !pendingSupportAttachments.isEmpty {
            pendingSupportAttachments.forEach(AgentSupportAttachmentFiles.delete)
            setPendingSupportAttachments([])
        }
        updateSupportReport()
    }

    /// A chat with support on the screen keeps a shake from reporting, and takes the screenshot of a report that opened
    /// it into its field, as a picked picture
    func updateSupportReport() {
        let isShown = isNavigationTitleVisible && model.supportState.isActive
        AgentSupportReport.setSupportChatShown(self, isShown: isShown)
        guard isShown, (model as? AgentV2Model)?.canAttachToSupport == true,
              let screenshot = supportReportScreenshot else { return }
        supportReportScreenshot = nil
        let batchID = UUID()
        preparingAttachmentCount += 1
        // The task starts after this returns, on the main actor, so it is in the list before it can leave it
        attachmentPreparationTasks[batchID] = Task { [weak self] in
            defer {
                self?.preparingAttachmentCount -= 1
                self?.attachmentPreparationTasks[batchID] = nil
                self?.updateSendButtonState()
            }
            do {
                let attachment = try await AgentSupportAttachmentFiles.prepareScreenshot(screenshot)
                guard !Task.isCancelled, let self,
                      self.pendingSupportAttachments.count < AgentSupportLimits.maxAttachments,
                      (self.model as? AgentV2Model)?.canAttachToSupport == true else {
                    AgentSupportAttachmentFiles.delete(attachment)
                    return
                }
                self.setPendingSupportAttachments(self.pendingSupportAttachments + [attachment])
            } catch _ where Task.isCancelled {
            } catch {
                log.error("screenshot preparation failed error=\(error, .public)")
                AppActions.showToast(message: lang("$agent_support_attachment_failed"))
            }
        }
        updateSendButtonState()
    }

    func setPendingSupportAttachments(_ attachments: [AgentSupportOutgoingAttachment]) {
        pendingSupportAttachments = attachments
        composerView.pendingAttachments = attachments.map(\.displayAttachment)
        updateSendButtonState()
    }

    /// The files the composer hands to the message being sent, which no longer wait over the field
    func takePendingSupportAttachments() -> [AgentSupportOutgoingAttachment] {
        let attachments = pendingSupportAttachments
        if !attachments.isEmpty { setPendingSupportAttachments([]) }
        return attachments
    }

    func presentAttachmentPicker() {
        let remaining = AgentSupportLimits.maxAttachments - pendingSupportAttachments.count - preparingAttachmentCount
        guard remaining > 0, (model as? AgentV2Model)?.canAttachToSupport == true else { return }
        var configuration = PHPickerConfiguration()
        configuration.filter = .any(of: [.images, .videos])
        configuration.selectionLimit = remaining
        // The picker hands a video as recorded, which preparing it turns into H.264 in MP4 when it is not
        configuration.preferredAssetRepresentationMode = .current
        let picker = PHPickerViewController(configuration: configuration)
        picker.delegate = self
        present(picker, animated: true)
    }

    public func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        guard !results.isEmpty else { return }
        let batchID = UUID()
        preparingAttachmentCount += results.count
        // The task starts after this returns, on the main actor, so it is in the list before it can leave it
        attachmentPreparationTasks[batchID] = Task { [weak self] in
            defer {
                self?.preparingAttachmentCount -= results.count
                self?.attachmentPreparationTasks[batchID] = nil
                self?.updateSendButtonState()
            }
            for result in results {
                // A chat closed while the batch was being prepared takes none of it
                guard !Task.isCancelled else { break }
                do {
                    let attachment = try await AgentSupportAttachmentFiles.prepareMedia(from: result.itemProvider)
                    guard !Task.isCancelled, let self,
                          self.pendingSupportAttachments.count < AgentSupportLimits.maxAttachments,
                          (self.model as? AgentV2Model)?.canAttachToSupport == true else {
                        AgentSupportAttachmentFiles.delete(attachment)
                        continue
                    }
                    self.setPendingSupportAttachments(self.pendingSupportAttachments + [attachment])
                } catch _ where Task.isCancelled {
                    break
                } catch AgentSupportAttachmentError.videoTooLarge {
                    AppActions.showToast(message: lang("$agent_support_video_too_large"))
                } catch {
                    log.error("attachment preparation failed error=\(error, .public)")
                    AppActions.showToast(message: lang("$agent_support_attachment_failed"))
                }
            }
        }
        updateSendButtonState()
    }

    func removePendingAttachment(id: String) {
        guard let attachment = pendingSupportAttachments.first(where: { $0.displayAttachment.id == id }) else { return }
        AgentSupportAttachmentFiles.delete(attachment)
        setPendingSupportAttachments(pendingSupportAttachments.filter { $0 !== attachment })
    }

    /// A picture or a video opens in the media viewer with the message's other pictures and videos, after their links,
    /// which last an hour, are read again when they have expired
    func openAttachment(_ attachment: AgentSupportAttachment, of message: AgentMessage, from imageView: UIImageView) {
        guard !isRefreshingAttachmentLinks, attachment.opensInViewer else { return }
        let media = message.attachments.filter(\.opensInViewer)
        renewExpiredLinks(of: media, in: message.id) { [weak self] freshAttachments in
            guard let self else { return }
            // The tile drew again with the new links
            let freshImageView = getAttachmentImageView(messageID: message.id, attachmentID: attachment.id)
            let freshMedia = freshAttachments?.filter(\.opensInViewer)
            presentMedia(freshMedia ?? media, at: attachment.id, from: freshImageView ?? imageView) { [weak self] id in
                self?.getAttachmentImageView(messageID: message.id, attachmentID: id)
            }
        }
    }

    /// A picture or a video the next message takes opens in the media viewer from its thumbnail, with the other ones
    /// it takes. While the field records, as on Android, a tap opens nothing.
    func openPendingAttachment(id: String) {
        guard dictationController.state.phase == .idle,
              let imageView = composerView.getPendingAttachmentImageView(id: id) else { return }
        let media = pendingSupportAttachments.map(\.displayAttachment).filter(\.opensInViewer)
        view.endEditing(true)
        presentMedia(media, at: id, from: imageView) { [weak self] id in
            self?.composerView.getPendingAttachmentImageView(id: id)
        }
    }

    /// A file, as logs are, goes to the share sheet under its name: a copy of a file on the device, which goes once the
    /// server's copy replaces its message while the sheet may still read it, or the server's copy once downloaded,
    /// after its link is read again when it has expired
    func shareAttachmentFile(_ attachment: AgentSupportAttachment, of message: AgentMessage, from sourceView: UIView) {
        guard !isRefreshingAttachmentLinks, !isSharingAttachmentFile, !attachment.isRemoved else { return }
        if attachment.url.isFileURL {
            do {
                let fileURL = try Self.placeForSharing(attachment, from: attachment.url, isMoved: false)
                presentShareSheet(for: fileURL, from: sourceView) {
                    try? FileManager.default.removeItem(at: fileURL.deletingLastPathComponent())
                }
            } catch {
                log.error("attachment copy failed error=\(error, .public)")
                AppActions.showToast(message: lang("An error occurred"))
            }
            return
        }
        isSharingAttachmentFile = true
        renewExpiredLinks(of: [attachment], in: message.id) { [weak self] freshAttachments in
            let freshAttachment = freshAttachments?.first { $0.id == attachment.id }
            Task { [weak self] in
                defer { self?.isSharingAttachmentFile = false }
                guard let freshAttachment, !freshAttachment.isRemoved else {
                    AppActions.showToast(message: lang("An error occurred"))
                    return
                }
                do {
                    let fileURL = try await Self.download(freshAttachment)
                    guard let self, view.window != nil else {
                        try? FileManager.default.removeItem(at: fileURL.deletingLastPathComponent())
                        return
                    }
                    presentShareSheet(for: fileURL, from: sourceView) {
                        try? FileManager.default.removeItem(at: fileURL.deletingLastPathComponent())
                    }
                } catch {
                    log.error("attachment download failed error=\(error, .public)")
                    AppActions.showToast(message: lang("An error occurred"))
                }
            }
        }
    }

    /// Runs `open` with `attachments`, or, when a link of theirs has expired, with their message's files read again
    /// with new links, as they last an hour; nil when that read failed. Taps on other files wait for the read.
    private func renewExpiredLinks(
        of attachments: [AgentSupportAttachment],
        in messageID: AgentItemID,
        then open: @escaping ([AgentSupportAttachment]?) -> Void
    ) {
        guard attachments.contains(where: { $0.isLinkExpired() }), let model = model as? AgentV2Model else {
            open(attachments)
            return
        }
        isRefreshingAttachmentLinks = true
        Task { [weak self] in
            let freshAttachments = await model.refreshAttachments(of: messageID)
            guard let self else { return }
            isRefreshingAttachmentLinks = false
            open(freshAttachments)
        }
    }

    private func presentShareSheet(for fileURL: URL, from sourceView: UIView, onFinish: (() -> Void)? = nil) {
        let controller = UIActivityViewController(activityItems: [fileURL], applicationActivities: nil)
        controller.completionWithItemsHandler = { _, _, _, _ in onFinish?() }
        presentActivityViewController(controller, sourceView: sourceView)
    }

    /// The server's copy of `attachment`, placed as `placeForSharing` does
    @concurrent private static func download(_ attachment: AgentSupportAttachment) async throws -> URL {
        let (downloadedURL, response) = try await URLSession.shared.download(from: attachment.url)
        defer { try? FileManager.default.removeItem(at: downloadedURL) }
        guard let status = (response as? HTTPURLResponse)?.statusCode, (200..<300).contains(status) else {
            throw URLError(.badServerResponse)
        }
        return try placeForSharing(attachment, from: downloadedURL, isMoved: true)
    }

    /// The file at `source`, moved or copied into a folder of its own among the temporary files under the name of
    /// `attachment`, which the share sheet shows
    nonisolated private static func placeForSharing(
        _ attachment: AgentSupportAttachment,
        from source: URL,
        isMoved: Bool
    ) throws -> URL {
        let directory = FileManager.default.temporaryDirectory
            .appending(component: "agent-support-share-\(UUID().uuidString.lowercased())", directoryHint: .isDirectory)
        let fileURL = directory.appending(component: attachment.shareFileName)
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            if isMoved {
                try FileManager.default.moveItem(at: source, to: fileURL)
            } else {
                try FileManager.default.copyItem(at: source, to: fileURL)
            }
        } catch {
            try? FileManager.default.removeItem(at: directory)
            throw error
        }
        return fileURL
    }

    /// Opens `media` in the viewer at `attachmentID` from `imageView`; `source` gives the picture on the screen that
    /// shows the attachment of an id, which the viewer closes into
    private func presentMedia(
        _ media: [AgentSupportAttachment],
        at attachmentID: String,
        from imageView: UIImageView,
        source: @escaping (String) -> UIImageView?
    ) {
        guard let window = view.window, let index = media.firstIndex(where: { $0.id == attachmentID }) else { return }
        let viewer = MediaViewer.present(
            pictures: media.map { item in
                let isVideo = item.kind == .video
                let imageURL = isVideo ? item.posterURL : item.url
                // A picture on the device opens whole: the thumbnails made of it are only as large as their tiles
                let fileImage = imageURL.flatMap { $0.isFileURL ? UIImage(contentsOfFile: $0.path) : nil }
                let shownImage = item.id == attachmentID ? imageView.image : AgentSupportMediaCache.getImage(for: item)
                return MediaViewer.Picture(
                    url: imageURL,
                    image: fileImage ?? shownImage,
                    title: lang(isVideo ? "$agent_support_video" : "Picture"),
                    videoURL: isVideo ? item.url : nil
                )
            },
            index: index,
            in: window
        ) { index in
            guard media.indices.contains(index) else { return nil }
            return source(media[index].id)
        }
        viewer?.onVideoFailure = {
            AppActions.showToast(message: lang("$agent_support_video_failed"))
        }
    }

    private func getAttachmentImageView(messageID: AgentItemID, attachmentID: String) -> UIImageView? {
        guard let indexPath = messageIndexPath(for: messageID),
              let cell = collectionView.cellForItem(at: indexPath) as? AgentMessageCell else { return nil }
        return cell.getAttachmentImageView(attachmentID: attachmentID)
    }

    /// Prepares the app's logs and sends them to support, as its request for them offers
    func shareSupportLogs() {
        guard let model = model as? AgentV2Model else { return }
        Task {
            let isSent = await model.shareSupportLogs(prepare: AgentSupportAttachmentFiles.prepareLogs)
            if !isSent {
                AppActions.showToast(message: lang("$agent_support_logs_failed"))
            }
        }
    }
}
