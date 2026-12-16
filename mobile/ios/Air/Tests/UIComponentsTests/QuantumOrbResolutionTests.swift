import CoreGraphics
import Testing
@testable import UIComponents

private let DISPLAY_FRAME: Float = 1.0 / 60
private let RUN_FOR: Float = 60
// Costs 40 ms at full quality, 27.2 ms after the first step to 0.7746 and 20.3 ms after a step of 0.8 more
private let MODERATELY_SLOW_GPU_FULL_COST: Float = 0.04
private let MODERATELY_SLOW_GPU_FIXED_SHARE: Float = 0.2
private let MODERATELY_SLOW_GPU_QUALITY: CGFloat = 0.61968

/// Plays frames of the given GPU cost, each shown no faster than the display allows
private struct OrbDevice {
    var resolution = QuantumOrbResolution()
    private(set) var time: Float = 0
    private(set) var stillAt: Float?

    mutating func run(
        for seconds: Float = RUN_FOR,
        display: Float = DISPLAY_FRAME,
        cost: (_ quality: CGFloat, _ time: Float) -> Float
    ) {
        let end = time + seconds
        while time < end, !resolution.isTooSlow {
            let frame = cost(resolution.quality, time)
            let elapsed = max(frame, display)
            time += elapsed
            resolution.record(frame: frame, elapsed: elapsed)
            if resolution.isTooSlow { stillAt = time }
        }
    }
}

/// A GPU whose frame cost follows the number of pixels drawn, past a share that does not depend on them
private func makeGpuBoundCost(full: Float, fixedShare: Float = 0) -> (CGFloat, Float) -> Float {
    { quality, _ in full * (fixedShare + (1 - fixedShare) * Float(quality * quality)) }
}

private func makeModeratelySlowGpuCost() -> (CGFloat, Float) -> Float {
    makeGpuBoundCost(full: MODERATELY_SLOW_GPU_FULL_COST, fixedShare: MODERATELY_SLOW_GPU_FIXED_SHARE)
}

@Suite("Quantum orb resolution")
struct QuantumOrbResolutionTests {
    @Test(arguments: [Float(0.6), 1.2])
    func frameSlowerThanTheLowestQualityCanFixStopsTheOrbSoon(full: Float) throws {
        var device = OrbDevice()
        device.run(cost: makeGpuBoundCost(full: full))
        #expect(device.resolution.isTooSlow)
        #expect(device.resolution.isLowestQualityTooSlow)
        #expect(device.resolution.quality == 1)
        #expect(try #require(device.stillAt) < 10)
    }

    @Test func fastGpuKeepsFullQuality() {
        var device = OrbDevice()
        device.run(cost: makeGpuBoundCost(full: 0.016))
        #expect(!device.resolution.isTooSlow)
        #expect(device.resolution.quality == 1)
    }

    @Test func moderatelySlowGpuSettlesAtTheQualityThatKeepsUp() {
        var device = OrbDevice()
        device.run(cost: makeModeratelySlowGpuCost())
        #expect(!device.resolution.isTooSlow)
        #expect(abs(device.resolution.quality - MODERATELY_SLOW_GPU_QUALITY) < 1e-4)
    }

    /// At the lowest quality the frames cost 4 ms and 50 ms, which keeps up 50 frames a second
    @Test func repeatedStallsThatTheLowestQualityAbsorbsKeepTheOrbMoving() {
        var device = OrbDevice()
        var frame = 0
        device.run { quality, _ in
            frame += 1
            return (frame % 10 == 0 ? 0.2 : 0.016) * Float(quality * quality)
        }
        #expect(!device.resolution.isTooSlow)
        #expect(device.resolution.quality == 0.5)
    }

    @Test func stepWithoutGainIsTakenBackAndStopsTheOrbBelowThirtyFramesASecond() {
        var device = OrbDevice()
        device.run { _, _ in 0.05 }
        #expect(device.resolution.isTooSlow)
        #expect(!device.resolution.isLowestQualityTooSlow)
        #expect(device.resolution.quality == 1)
    }

    @Test func stepWithoutGainIsTakenBackAndKeepsTheOrbMovingAboveThirtyFramesASecond() {
        var device = OrbDevice()
        device.run { _, _ in 0.028 }
        #expect(!device.resolution.isTooSlow)
        #expect(device.resolution.quality == 1)
    }

    @Test func alternatingFastAndSlowFramesBelowThirtyFramesASecondStopTheOrb() {
        var device = OrbDevice()
        var isSlowNext = false
        device.run { _, _ in
            isSlowNext.toggle()
            return isSlowNext ? 0.1 : 0.016
        }
        #expect(device.resolution.isTooSlow)
        #expect(device.resolution.quality == 1)
    }

    @Test func singleLongFrameChangesNothing() {
        var device = OrbDevice()
        var isHangDone = false
        device.run { _, time in
            guard time >= 5, !isHangDone else { return 0.016 }
            isHangDone = true
            return 2
        }
        #expect(!device.resolution.isTooSlow)
        #expect(device.resolution.quality == 1)
    }

    @Test(arguments: [Float(0.6), 2])
    func singleStallAnywhereLeavesAModeratelySlowGpuAtTheQualityThatKeepsUp(stall: Float) {
        let gpuCost = makeModeratelySlowGpuCost()
        for stallAt in stride(from: Float(1.5), to: 7.5, by: 0.016) {
            var device = OrbDevice()
            var isStallDone = false
            device.run { quality, time in
                guard time >= stallAt, !isStallDone else { return gpuCost(quality, time) }
                isStallDone = true
                return stall
            }
            #expect(!device.resolution.isTooSlow, "Stall at \(stallAt) s")
            #expect(abs(device.resolution.quality - MODERATELY_SLOW_GPU_QUALITY) < 1e-4, "Stall at \(stallAt) s")
        }
    }
}
