import UIKit
import WalletCore

/// The operators' avatars beside their messages, as Telegram's beside a member's in a group: one for each run of an
/// operator's messages, level with the run's last bubble, kept above the field while the run goes on below it, and
/// never above the run's first bubble
extension AgentVC {
    private struct OperatorRun {
        var author: ApiAgentV2OperatorAuthor
        var minX: CGFloat
        /// The first bubble's top, or nil while it is off the top of the screen
        var firstBubbleMinY: CGFloat?
        /// The last bubble's bottom, or nil while it is below the screen
        var lastBubbleMaxY: CGFloat?
    }

    func layoutOperatorAvatars() {
        let runs = getVisibleOperatorRuns()
        let visibleMaxY = collectionView.contentOffset.y + collectionView.bounds.height - occlusionBottomInset
        let size = AgentOperatorAvatarView.size
        let itemIDs = model.itemIDs
        for (lastID, run) in runs {
            let avatarView = operatorAvatarViews[lastID]
                ?? takeAvatarOfContinuedRun(endingAt: lastID, runs: runs, itemIDs: itemIDs)
                ?? makeOperatorAvatarView(for: lastID)
            avatarView.configure(author: run.author)
            let maxY = min(run.lastBubbleMaxY ?? .greatestFiniteMagnitude, visibleMaxY)
            let minY = max(run.firstBubbleMinY ?? -.greatestFiniteMagnitude, maxY - size)
            avatarView.frame = CGRect(x: run.minX, y: minY, width: size, height: size)
        }
        for (lastID, avatarView) in operatorAvatarViews where runs[lastID] == nil {
            avatarView.removeFromSuperview()
            operatorAvatarViews[lastID] = nil
        }
    }

    /// A run that goes on with a new message keeps its avatar, which moves down to the run's new last message
    private func takeAvatarOfContinuedRun(
        endingAt lastID: AgentItemID,
        runs: [AgentItemID: OperatorRun],
        itemIDs: [AgentItemID]
    ) -> AgentOperatorAvatarView? {
        guard let previousID = operatorAvatarViews.keys.first(where: {
            runs[$0] == nil && getOperatorRunLastID(from: $0, in: itemIDs) == lastID
        }) else { return nil }
        let avatarView = operatorAvatarViews.removeValue(forKey: previousID)
        operatorAvatarViews[lastID] = avatarView
        return avatarView
    }

    /// The avatars of the runs `itemIDs` arrive in come with their messages: a new run's rises into place and fades in
    /// with its message, and that of a run going on moves down from where it was, `previousFrames` by avatar
    func animateArrivingOperatorAvatars(_ itemIDs: [AgentItemID], previousFrames: [ObjectIdentifier: CGRect]) {
        for itemID in itemIDs {
            guard let avatarView = operatorAvatarViews[itemID], let indexPath = messageIndexPath(for: itemID),
                  let cell = collectionView.cellForItem(at: indexPath) else { continue }
            let layer = avatarView.layer
            var animations: [CABasicAnimation] = []
            if let previousFrame = previousFrames[ObjectIdentifier(avatarView)] {
                let offset = previousFrame.minY - avatarView.frame.minY
                guard abs(offset) > 0.5 else { continue }
                animations.append(Self.makeAdditiveAnimation(keyPath: "transform.translation.y", from: offset))
            } else {
                let rise = min(cell.bounds.height, AgentVCLayout.supportMessageArrivalRise)
                animations.append(Self.makeAdditiveAnimation(keyPath: "transform.translation.y", from: rise))
                animations.append(Self.makeAdditiveAnimation(keyPath: "opacity", from: -1))
            }
            for animation in animations {
                layer.add(animation, forKey: "agentSupportArrival.\(animation.keyPath ?? "")")
            }
        }
    }

    /// From `from` added to the layer's own value back to it, as the arriving messages move; the avatars follow the
    /// list's layout meanwhile
    private static func makeAdditiveAnimation(keyPath: String, from: CGFloat) -> CABasicAnimation {
        let animation = CABasicAnimation(keyPath: keyPath)
        animation.fromValue = from
        animation.toValue = 0
        animation.isAdditive = true
        animation.duration = AgentVCLayout.supportMessageArrivalDuration
        animation.timingFunction = AgentComposerMetrics.makeTelegramCurve()
        animation.fillMode = .backwards
        return animation
    }

    private func makeOperatorAvatarView(for lastID: AgentItemID) -> AgentOperatorAvatarView {
        let avatarView = AgentOperatorAvatarView()
        // Over the rows, which the list reorders as it reuses them
        avatarView.layer.zPosition = 1
        collectionView.addSubview(avatarView)
        operatorAvatarViews[lastID] = avatarView
        return avatarView
    }

    /// The runs of operators' messages on screen, by each run's last message
    private func getVisibleOperatorRuns() -> [AgentItemID: OperatorRun] {
        var runs: [AgentItemID: OperatorRun] = [:]
        let itemIDs = model.itemIDs
        for indexPath in collectionView.indexPathsForVisibleItems {
            guard let cell = collectionView.cellForItem(at: indexPath) as? AgentMessageCell,
                  cell.hasOperatorAvatarColumn, !cell.isHidden,
                  let itemID = messageItemID(at: indexPath),
                  let message = model.message(for: itemID),
                  case .operator(let author) = message.author,
                  let lastID = getOperatorRunLastID(from: itemID, in: itemIDs) else { continue }
            let place = cell.operatorAvatarPlace
            let minX = cell.convert(CGPoint(x: place.minX, y: 0), to: collectionView).x
            let bubbleMinY = cell.convert(CGPoint(x: 0, y: place.bubbleMinY), to: collectionView).y
            let bubbleMaxY = cell.convert(CGPoint(x: 0, y: place.bubbleMaxY), to: collectionView).y
            var run = runs[lastID] ?? OperatorRun(author: author, minX: minX)
            if !message.isContinuingRun {
                run.firstBubbleMinY = bubbleMinY
            }
            if itemID == lastID {
                run.author = author
                run.lastBubbleMaxY = bubbleMaxY
            }
            runs[lastID] = run
        }
        return runs
    }

    /// The last message of the run `itemID` is in
    private func getOperatorRunLastID(from itemID: AgentItemID, in itemIDs: [AgentItemID]) -> AgentItemID? {
        guard var index = itemIDs.firstIndex(of: itemID) else { return nil }
        while model.message(for: itemIDs[index])?.isContinuedInRun == true, index + 1 < itemIDs.count {
            index += 1
        }
        return itemIDs[index]
    }
}
