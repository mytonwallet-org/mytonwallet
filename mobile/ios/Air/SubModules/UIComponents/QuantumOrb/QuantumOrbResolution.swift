import Foundation

private let ORB_ADAPT_WARMUP: Float = 1.5
private let ORB_ADAPT_AVERAGE_WINDOW: Float = 0.4
private let ORB_ADAPT_SLOW_FRAME: Float = 0.024
// One long gap between frames, such as a hang, weighs no more than this
private let ORB_ADAPT_MAX_ELAPSED: Float = 0.5
private let ORB_ADAPT_SLOW_FOR: Float = 1.2
private let ORB_ADAPT_STILL_FRAME: Float = 1.0 / 30
private let ORB_ADAPT_STEP: CGFloat = 0.8
private let ORB_ADAPT_MIN_QUALITY: CGFloat = 0.5
private let ORB_ADAPT_SETTLE: Float = 1.5
private let ORB_ADAPT_GAIN: Float = 0.9

/// Lowers the orb's resolution while its frames stay slow, and gives up on motion when the lowest resolution that
/// helps cannot reach 30 frames a second
struct QuantumOrbResolution {
    private(set) var quality: CGFloat = 1
    private(set) var isTooSlow = false
    /// Whether the orb was too slow at the lowest quality, which then holds for any later orb too
    private(set) var isLowestQualityTooSlow = false
    private var canStep = true
    private var animatedFor: Float = 0
    private var frameAverage: Float = 1 / 60
    private var slowFor: Float = 0
    // Decisions take the time-weighted median cost of the frames since the window opened, so a stall cannot decide
    private var frames: [(cost: Float, elapsed: Float)] = []
    private var qualityBeforeStep: CGFloat = 1
    private var costBeforeStep: Float = 0
    private var settleLeft: Float = 0

    /// Takes the time one frame cost and the time that passed since the previous frame, seconds
    mutating func record(frame cost: Float, elapsed: Float) {
        guard !isTooSlow, cost > 0, elapsed > 0 else { return }
        let elapsed = min(elapsed, ORB_ADAPT_MAX_ELAPSED)
        animatedFor += elapsed
        guard animatedFor >= ORB_ADAPT_WARMUP else { return }
        frameAverage += (cost - frameAverage) * (1 - exp(-elapsed / ORB_ADAPT_AVERAGE_WINDOW))
        frames.append((cost, elapsed))
        if settleLeft > 0 {
            settleLeft -= elapsed
            guard settleLeft <= 0 else { return }
            if takeMedianCost() > ORB_ADAPT_GAIN * costBeforeStep {
                quality = qualityBeforeStep
                canStep = false
            }
            return
        }
        guard frameAverage > ORB_ADAPT_SLOW_FRAME else {
            slowFor = 0
            frames.removeAll()
            return
        }
        if cost > ORB_ADAPT_SLOW_FRAME { slowFor += elapsed }
        guard slowFor > ORB_ADAPT_SLOW_FOR else { return }
        slowFor = 0
        let medianCost = takeMedianCost()
        if canStep && quality > ORB_ADAPT_MIN_QUALITY {
            qualityBeforeStep = quality
            costBeforeStep = medianCost
            // The cost follows the pixels drawn, so the step aims at a frame of `ORB_ADAPT_SLOW_FRAME`
            let step = min(ORB_ADAPT_STEP, CGFloat((ORB_ADAPT_SLOW_FRAME / medianCost).squareRoot()))
            quality = max(ORB_ADAPT_MIN_QUALITY, quality * step)
            settleLeft = ORB_ADAPT_SETTLE
        } else if medianCost > ORB_ADAPT_STILL_FRAME {
            isLowestQualityTooSlow = quality == ORB_ADAPT_MIN_QUALITY
            quality = 1
            isTooSlow = true
        }
    }

    private mutating func takeMedianCost() -> Float {
        let sorted = frames.sorted { $0.cost < $1.cost }
        frames.removeAll()
        var remaining = sorted.reduce(0) { $0 + $1.elapsed } / 2
        for frame in sorted {
            remaining -= frame.elapsed
            if remaining <= 0 { return frame.cost }
        }
        return sorted[sorted.count - 1].cost
    }
}
