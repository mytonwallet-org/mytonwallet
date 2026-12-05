import UIComponents
import UIKit
import WalletContext

/// The gap between the avatar and the island at which the fillets start to grow
private let NECK_REACH: CGFloat = 20
/// The fillets' radius once the neck has grown, rising from the lower bound to the upper one as the drop sinks
private let FILLET_RADIUS_RANGE: ClosedRange<CGFloat> = 8...80
/// Where the fillets meet the island, relative to its flat bottom, while the drop hangs `MENISCUS_REFERENCE_HANG` below
/// the island. The sinking drop pulls the island's edge down this wide, like a meniscus, which narrows with the hang
/// raised to `MENISCUS_NARROWING_POWER` and never reaches past `MENISCUS_MAX_FOOT_SHARE` of the flat bottom.
private let MENISCUS_FOOT_SHARE: CGFloat = 0.87
private let MENISCUS_REFERENCE_HANG: CGFloat = 6
private let MENISCUS_NARROWING_POWER: CGFloat = 0.35
private let MENISCUS_MAX_FOOT_SHARE: CGFloat = 0.9
/// The share of the avatar's height inside the island over which the drop turns into a bell as wide as the meniscus.
/// It starts once the avatar is all black and hidden, so the drop no longer has to cover the avatar's circle.
private let BELL_DEPTH: ClosedRange<CGFloat> = 0.5...0.85
/// The bell's depth across its width is `(1 - u²)` raised to this power, `u` being the offset from the center over the
/// half width: a round bottom between long S-shaped flanks
private let BELL_POWER: CGFloat = 1.75
private let BELL_SAMPLES_PER_POINT: CGFloat = 2
/// A drop hanging less than this below the island is too thin to draw
private let MIN_HANG: CGFloat = 0.25
/// Fillets narrower than this would not show
private let MIN_FILLET_RADIUS: CGFloat = 0.5
/// A stretching join keeps fillets this wide once the avatar is `STRETCHED_FILLET_RAMP` away from the island, so the
/// join parts at twice this gap
private let STRETCHED_FILLET_RADIUS: CGFloat = 14
private let STRETCHED_FILLET_RAMP: CGFloat = 10

/// The black that pulls the Settings avatar into the Dynamic Island: it joins the avatar to the island through
/// concave fillets, like a drop of ink, and shades the avatar from the island down
public final class AvatarIslandDropView: UIView {
    private let shadeLayer = CAGradientLayer()
    private let shapeLayer = CAShapeLayer()

    override public init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        shadeLayer.mask = shapeLayer
        layer.addSublayer(shadeLayer)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    /// The avatar and the island capsule are in this view's coordinates. Wherever the avatar is joined to the island,
    /// the drop is as black as the island down to the fillets' feet on the avatar; below, the shade runs to
    /// `shade.bottom` at the avatar's bottom. A free avatar is shaded from `shade.top` to `shade.bottom`.
    /// A join that `stretches` pulls out further as the avatar leaves, as a drop does that flies off rather than
    /// sinks, and thins to a point before it parts. Returns whether the avatar is joined to the island.
    @discardableResult
    public func update(
        avatarCenter: CGPoint,
        avatarRadius: CGFloat,
        island: CGRect,
        shade: (top: CGFloat, bottom: CGFloat),
        stretches: Bool = false
    ) -> Bool {
        let drop = makeDrop(avatar: Circle(center: avatarCenter, radius: avatarRadius), island: island, stretches: stretches)
        let bounds = drop.path.boundingBoxOfPath
        guard bounds.height > 0 else { return drop.joinBottom != nil }

        let avatarTop = avatarCenter.y - avatarRadius
        var stops: [(y: CGFloat, alpha: CGFloat)]
        if let joinBottom = drop.joinBottom {
            stops = [(y: island.maxY, alpha: 1), (y: max(joinBottom, island.maxY), alpha: 1)]
        } else {
            stops = [(y: avatarTop, alpha: shade.top)]
        }
        stops.append((y: max(avatarCenter.y + avatarRadius, stops[stops.count - 1].y), alpha: shade.bottom))

        CATransaction.begin()
        CATransaction.setDisableActions(true)
        shadeLayer.frame = bounds
        shadeLayer.colors = stops.map { CGColor(gray: 0, alpha: $0.alpha) }
        shadeLayer.locations = stops.map { NSNumber(value: Double(($0.y - bounds.minY) / bounds.height)) }
        shapeLayer.frame = shadeLayer.bounds
        var toShade = CGAffineTransform(translationX: -bounds.minX, y: -bounds.minY)
        shapeLayer.path = drop.path.copy(using: &toShade)
        CATransaction.commit()
        return drop.joinBottom != nil
    }
}

private struct Circle {
    var center: CGPoint
    var radius: CGFloat

    var bounds: CGRect {
        CGRect(x: center.x - radius, y: center.y - radius, width: radius * 2, height: radius * 2)
    }
}

/// A circle that rounds the corner between the island and the avatar, touching both from outside
private struct Fillet {
    var circle: Circle
    var islandPoint: CGPoint
    var avatarPoint: CGPoint
}

private struct Drop {
    var path: CGPath
    /// How far down the drop is as black as the island, or `nil` while it has no fillets
    var joinBottom: CGFloat?
}

/// The avatar together with the island-side fillets. Far from the island it is the avatar's circle. Closer, the
/// fillets first raise a bump under the island and a tip on the avatar, then merge them into a neck that flares into
/// the island. Deep inside, the drop turns into a bell that retracts into the island like a liquid. The parts inside
/// the island are hidden by the island itself.
private func makeDrop(avatar: Circle, island: CGRect, stretches: Bool) -> Drop {
    // How far the avatar hangs below the island
    let hang = avatar.center.y + avatar.radius - island.maxY
    guard hang > MIN_HANG else { return Drop(path: CGPath(ellipseIn: avatar.bounds, transform: nil)) }
    let flatHalfWidth = max(0, island.width / 2 - island.height / 2)
    // Below the island's flat bottom, the gap is straight up to it; past it, the gap runs to the island's round end
    let spinePoint = getSpinePoint(nearestTo: avatar.center, island: island)
    let gap = spinePoint.x == avatar.center.x
        ? avatar.center.y - avatar.radius - island.maxY
        : spinePoint.distance(to: avatar.center) - island.height / 2 - avatar.radius
    // The fillet whose foot lands at the meniscus's edge. It grows as the drop sinks, so the island stays pulled
    // down around the drop until the drop is gone.
    let meniscusHalfWidth = flatHalfWidth * min(
        MENISCUS_MAX_FOOT_SHARE,
        MENISCUS_FOOT_SHARE * pow(hang / MENISCUS_REFERENCE_HANG, MENISCUS_NARROWING_POWER)
    )
    let meniscusRadius = (meniscusHalfWidth * meniscusHalfWidth / hang - 2 * avatar.radius + hang) / 2
    var filletRadius = smoothstep(clamp((NECK_REACH - gap) / NECK_REACH, to: 0...1))
        * clamp(meniscusRadius, to: FILLET_RADIUS_RANGE)
    if stretches {
        filletRadius = max(
            filletRadius,
            STRETCHED_FILLET_RADIUS * smoothstep(clamp(gap / STRETCHED_FILLET_RAMP, to: 0...1))
        )
    }
    guard filletRadius > MIN_FILLET_RADIUS,
          let (left, right) = makeFillets(island: island, avatar: avatar, radius: filletRadius) else {
        return Drop(path: CGPath(ellipseIn: avatar.bounds, transform: nil))
    }
    let depth = clamp(-gap / (avatar.radius * 2), to: 0...1)
    let bellShare = smoothstep(getProgress(of: depth, in: BELL_DEPTH))
    if bellShare > 0 {
        let path = makeBellPath(
            avatar: avatar,
            fillet: right,
            island: island,
            halfWidth: meniscusHalfWidth,
            bellShare: bellShare
        )
        return Drop(path: path, joinBottom: avatar.center.y + avatar.radius)
    }
    let joinBottom = max(left.avatarPoint.y, right.avatarPoint.y)

    let islandMiddle = island.midY
    let path = CGMutablePath()
    let filletsDistance = left.circle.center.distance(to: right.circle.center)
    // Before the avatar reaches the island, overlapping fillets mean that the island's bump and the avatar's tip have
    // not met yet. Once the avatar is inside, the fillets may overlap below it without changing the drop.
    if gap > 0, filletsDistance < filletRadius * 2 {
        let midpoint = CGPoint(
            x: (left.circle.center.x + right.circle.center.x) / 2,
            y: (left.circle.center.y + right.circle.center.y) / 2
        )
        let offset = sqrt(max(0, filletRadius * filletRadius - filletsDistance * filletsDistance / 4))
        // Across the line between the fillets' centers, toward the avatar: straight down below the island's flat bottom
        var across = filletsDistance > 0
            ? CGPoint(
                x: (left.circle.center.y - right.circle.center.y) / filletsDistance,
                y: (right.circle.center.x - left.circle.center.x) / filletsDistance
            )
            : CGPoint(x: 0, y: 1)
        if (avatar.center.x - midpoint.x) * across.x + (avatar.center.y - midpoint.y) * across.y < 0 {
            across = CGPoint(x: -across.x, y: -across.y)
        }
        let bumpBottom = CGPoint(x: midpoint.x - across.x * offset, y: midpoint.y - across.y * offset)
        let tipTop = CGPoint(x: midpoint.x + across.x * offset, y: midpoint.y + across.y * offset)

        path.move(to: CGPoint(x: left.islandPoint.x, y: islandMiddle))
        path.addLine(to: left.islandPoint)
        addShortArc(to: path, on: left.circle, from: left.islandPoint, to: bumpBottom)
        addShortArc(to: path, on: right.circle, from: bumpBottom, to: right.islandPoint)
        path.addLine(to: CGPoint(x: right.islandPoint.x, y: islandMiddle))
        path.closeSubpath()

        path.move(to: left.avatarPoint)
        addArcAroundBottom(to: path, on: avatar, from: left.avatarPoint, to: right.avatarPoint)
        addShortArc(to: path, on: right.circle, from: right.avatarPoint, to: tipTop)
        addShortArc(to: path, on: left.circle, from: tipTop, to: left.avatarPoint)
        path.closeSubpath()
        return Drop(path: path, joinBottom: joinBottom)
    }

    path.move(to: CGPoint(x: left.islandPoint.x, y: islandMiddle))
    path.addLine(to: left.islandPoint)
    addShortArc(to: path, on: left.circle, from: left.islandPoint, to: left.avatarPoint)
    addArcAroundBottom(to: path, on: avatar, from: left.avatarPoint, to: right.avatarPoint)
    addShortArc(to: path, on: right.circle, from: right.avatarPoint, to: right.islandPoint)
    path.addLine(to: CGPoint(x: right.islandPoint.x, y: islandMiddle))
    path.closeSubpath()
    return Drop(path: path, joinBottom: joinBottom)
}

/// The drop below the island, sampled across its width: the avatar's circle with its fillets, blended by `bellShare`
/// into a bell `halfWidth` wide and as deep as the avatar hangs below the island. The drop is symmetric, so the right
/// fillet describes both sides.
private func makeBellPath(
    avatar: Circle,
    fillet: Fillet,
    island: CGRect,
    halfWidth: CGFloat,
    bellShare: CGFloat
) -> CGPath {
    let hang = avatar.center.y + avatar.radius - island.maxY
    let footOffset = fillet.islandPoint.x - avatar.center.x
    let joinOffset = fillet.avatarPoint.x - avatar.center.x
    let reach = max(footOffset, halfWidth)

    func getFilletedDepth(at offset: CGFloat) -> CGFloat {
        if offset >= footOffset {
            return 0
        }
        if offset >= joinOffset {
            let x = avatar.center.x + offset - fillet.circle.center.x
            let radius = fillet.circle.radius
            return fillet.circle.center.y - sqrt(max(0, radius * radius - x * x)) - island.maxY
        }
        return avatar.center.y + sqrt(max(0, avatar.radius * avatar.radius - offset * offset)) - island.maxY
    }

    func getBellDepth(at offset: CGFloat) -> CGFloat {
        guard offset < halfWidth else { return 0 }
        return hang * pow(1 - (offset / halfWidth) * (offset / halfWidth), BELL_POWER)
    }

    let path = CGMutablePath()
    path.move(to: CGPoint(x: avatar.center.x - reach, y: island.midY))
    let steps = max(2, Int((reach * 2 * BELL_SAMPLES_PER_POINT).rounded(.up)))
    for step in 0...steps {
        let offset = -reach + reach * 2 * CGFloat(step) / CGFloat(steps)
        let depth = interpolate(
            from: getFilletedDepth(at: abs(offset)),
            to: getBellDepth(at: abs(offset)),
            progress: bellShare
        )
        path.addLine(to: CGPoint(x: avatar.center.x + offset, y: island.maxY + max(0, depth)))
    }
    path.addLine(to: CGPoint(x: avatar.center.x + reach, y: island.midY))
    path.closeSubpath()
    return path
}

/// The fillets on either side of the avatar, the left one first as seen from the island, or `nil` once the avatar is too
/// far from the island for fillets of `radius`. A fillet touches both from outside: its center is `radius` farther than
/// the island's half height from the island's spine, the segment between the centers of its round ends, and `radius`
/// farther than the avatar's radius from the avatar's center.
private func makeFillets(island: CGRect, avatar: Circle, radius: CGFloat) -> (left: Fillet, right: Fillet)? {
    let flatHalfWidth = max(0, island.width / 2 - island.height / 2)
    let centers = abs(avatar.center.x - island.midX) <= flatHalfWidth
        ? getFilletCentersBelowFlatBottom(island: island, avatar: avatar, radius: radius)
        : getFilletCentersPastRoundEnd(island: island, avatar: avatar, radius: radius)
    guard let centers else { return nil }
    return (
        makeFillet(center: centers.left, radius: radius, island: island, avatar: avatar),
        makeFillet(center: centers.right, radius: radius, island: island, avatar: avatar)
    )
}

/// For an avatar below the island's flat bottom, each fillet touches the flat bottom where it can, and otherwise the
/// round end on its side, from below
private func getFilletCentersBelowFlatBottom(
    island: CGRect,
    avatar: Circle,
    radius: CGFloat
) -> (left: CGPoint, right: CGPoint)? {
    let islandRadius = island.height / 2
    let flatHalfWidth = max(0, island.width / 2 - islandRadius)
    let depth = avatar.center.y - island.maxY
    let reach = avatar.radius + radius
    let offsetSquared = reach * reach - (depth - radius) * (depth - radius)
    guard offsetSquared >= 0 else { return nil }

    func getCenter(side: CGFloat) -> CGPoint? {
        let flatX = avatar.center.x + side * sqrt(offsetSquared)
        if abs(flatX - island.midX) <= flatHalfWidth {
            return CGPoint(x: flatX, y: island.maxY + radius)
        }
        let end = CGPoint(x: island.midX + side * flatHalfWidth, y: island.midY)
        let centers = getIntersections(Circle(center: end, radius: islandRadius + radius), Circle(center: avatar.center, radius: reach))
        return centers.max { $0.y < $1.y }
    }
    guard let left = getCenter(side: -1), let right = getCenter(side: 1) else { return nil }
    return (left, right)
}

/// For an avatar that has moved past the island's flat bottom, the fillets nearest the direction to the island's round
/// end on either side of it, touching the flat bottom or the round end. As the avatar leaves, the two close in on each
/// other and meet before they are gone, so the join thins to a point whichever way the avatar goes.
private func getFilletCentersPastRoundEnd(
    island: CGRect,
    avatar: Circle,
    radius: CGFloat
) -> (left: CGPoint, right: CGPoint)? {
    let islandRadius = island.height / 2
    let flatHalfWidth = max(0, island.width / 2 - islandRadius)
    let leftEnd = CGPoint(x: island.midX - flatHalfWidth, y: island.midY)
    let rightEnd = CGPoint(x: island.midX + flatHalfWidth, y: island.midY)
    let islandReach = islandRadius + radius
    let avatarReach = avatar.radius + radius

    var centers: [CGPoint] = []
    let flatY = island.midY + islandReach
    let spreadSquared = avatarReach * avatarReach - (flatY - avatar.center.y) * (flatY - avatar.center.y)
    if spreadSquared >= 0 {
        for side: CGFloat in [-1, 1] {
            let x = avatar.center.x + side * sqrt(spreadSquared)
            if x >= leftEnd.x, x <= rightEnd.x {
                centers.append(CGPoint(x: x, y: flatY))
            }
        }
    }
    let avatarReachCircle = Circle(center: avatar.center, radius: avatarReach)
    centers += getIntersections(Circle(center: leftEnd, radius: islandReach), avatarReachCircle).filter { $0.x <= leftEnd.x }
    centers += getIntersections(Circle(center: rightEnd, radius: islandReach), avatarReachCircle).filter { $0.x >= rightEnd.x }

    let end = getSpinePoint(nearestTo: avatar.center, island: island)
    let toIsland = CGPoint(x: end.x - avatar.center.x, y: end.y - avatar.center.y)
    var left: (angle: CGFloat, center: CGPoint)?
    var right: (angle: CGFloat, center: CGPoint)?
    for center in centers {
        let toCenter = CGPoint(x: center.x - avatar.center.x, y: center.y - avatar.center.y)
        // Positive to the right of the direction to the island in this view's flipped coordinates
        let angle = atan2(
            toIsland.x * toCenter.y - toIsland.y * toCenter.x,
            toIsland.x * toCenter.x + toIsland.y * toCenter.y
        )
        if angle >= 0 {
            if right.map({ angle < $0.angle }) ?? true {
                right = (angle, center)
            }
        } else if left.map({ angle > $0.angle }) ?? true {
            left = (angle, center)
        }
    }
    guard let left, let right else { return nil }
    return (left.center, right.center)
}

private func makeFillet(center: CGPoint, radius: CGFloat, island: CGRect, avatar: Circle) -> Fillet {
    Fillet(
        circle: Circle(center: center, radius: radius),
        islandPoint: getPoint(
            from: getSpinePoint(nearestTo: center, island: island),
            toward: center,
            distance: island.height / 2
        ),
        avatarPoint: getPoint(from: avatar.center, toward: center, distance: avatar.radius)
    )
}

/// The point of the island's spine, the segment between the centers of its round ends, nearest to `point`
private func getSpinePoint(nearestTo point: CGPoint, island: CGRect) -> CGPoint {
    let flatHalfWidth = max(0, island.width / 2 - island.height / 2)
    return CGPoint(x: clamp(point.x, to: island.midX - flatHalfWidth...island.midX + flatHalfWidth), y: island.midY)
}

/// The points where two circles cross
private func getIntersections(_ first: Circle, _ second: Circle) -> [CGPoint] {
    let distance = first.center.distance(to: second.center)
    guard distance > 0, distance <= first.radius + second.radius,
          distance >= abs(first.radius - second.radius) else { return [] }
    let along = (first.radius * first.radius - second.radius * second.radius + distance * distance) / (2 * distance)
    let across = sqrt(max(0, first.radius * first.radius - along * along))
    let direction = CGPoint(
        x: (second.center.x - first.center.x) / distance,
        y: (second.center.y - first.center.y) / distance
    )
    let base = CGPoint(x: first.center.x + direction.x * along, y: first.center.y + direction.y * along)
    return [
        CGPoint(x: base.x - direction.y * across, y: base.y + direction.x * across),
        CGPoint(x: base.x + direction.y * across, y: base.y - direction.x * across),
    ]
}

/// The shorter arc of `circle` between two of its points
private func addShortArc(to path: CGMutablePath, on circle: Circle, from start: CGPoint, to end: CGPoint) {
    let startAngle = atan2(start.y - circle.center.y, start.x - circle.center.x)
    let endAngle = atan2(end.y - circle.center.y, end.x - circle.center.x)
    var delta = endAngle - startAngle
    if delta > .pi { delta -= 2 * .pi }
    if delta < -.pi { delta += 2 * .pi }
    path.addArc(
        center: circle.center,
        radius: circle.radius,
        startAngle: startAngle,
        endAngle: endAngle,
        clockwise: delta < 0
    )
}

/// The arc of `circle` from its left point to its right one, as seen from the island, around its side away from the
/// island: through its bottom below the island
private func addArcAroundBottom(to path: CGMutablePath, on circle: Circle, from left: CGPoint, to right: CGPoint) {
    // Decreasing angles run from the left through the bottom to the right in this view's flipped coordinates
    path.addArc(
        center: circle.center,
        radius: circle.radius,
        startAngle: atan2(left.y - circle.center.y, left.x - circle.center.x),
        endAngle: atan2(right.y - circle.center.y, right.x - circle.center.x),
        clockwise: true
    )
}

private func getPoint(from origin: CGPoint, toward target: CGPoint, distance: CGFloat) -> CGPoint {
    let length = origin.distance(to: target)
    guard length > 0 else { return origin }
    return CGPoint(
        x: origin.x + (target.x - origin.x) / length * distance,
        y: origin.y + (target.y - origin.y) / length * distance
    )
}
