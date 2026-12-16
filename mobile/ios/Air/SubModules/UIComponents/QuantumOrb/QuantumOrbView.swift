import Metal
import QuartzCore
import simd
import SwiftUI
import UIKit
import UIKit.UIGestureRecognizerSubclass
import WalletCore

private let ORB_MAX_FRAME: CFTimeInterval = 0.1
private let ORB_MAX_SCREEN_SCALE: CGFloat = 2
private let ORB_AMBIENT_SCALE: CGFloat = 0.5
private let ORB_STILL_TIME: Float = 2
private let ORB_TIME_WRAP: Float = 7200
private let ORB_LONG_AGO: Float = 99
private let ORB_UNIFORM_COUNT = 42

private let ORB_SPHERE_HIT_RADIUS: Float = 50
// The settling sphere stops reporting moves once its offset rounds to rest
private let ORB_MOVE_STEP: Float = 0.1
// A touch this close to a side of the window belongs to the navigation's edge swipe
private let ORB_EDGE_SWIPE_MARGIN: CGFloat = 24

private let ORB_RINGS: [QuantumOrbRing] = [
    .init(radius: 104, base: -0.46, incline: 1.20, phase: 0, speed: 0.9, waves: 6, tilt: 1, follow: 0.75, stiffness: 35, damping: 7.1),
    .init(radius: 112, base: 0.44, incline: 1.26, phase: 2.1, speed: -0.7, waves: 8, tilt: -1, follow: 0.65, stiffness: 50, damping: 8.5),
    .init(radius: 84, base: 0.05, incline: 1.33, phase: 4.4, speed: 1.25, waves: 5, tilt: 1, follow: 0.9, stiffness: 80, damping: 10.7),
]
// A flattened orbit keeps this much of its projected area, so its plane stays invertible
private let ORB_RING_MIN_DET: Float = 0.06
private let ORB_RING_WAVE_FLAT: (from: Float, to: Float) = (0.1, 0.22)
private let ORB_TRAIL_DECAY: (calm: Float, ready: Float) = (0.5, 0.34)
private let ORB_TRAIL_FLOOR: (calm: Float, ready: Float) = (0.12, 0.15)

private let ORB_SPRING_SUBSTEP: Float = 0.006
private let ORB_TETHER_STIFFNESS: Float = 220
private let ORB_TETHER_RANGE_SQUARED: Float = 25600
private let ORB_TETHER_DAMPING: Float = 16
private let ORB_DRAG_STIFFNESS: Float = 2500
private let ORB_DRAG_DAMPING: Float = 100
private let ORB_SHAPE_STIFFNESS: Float = 400
private let ORB_SHAPE_DAMPING: Float = 34
private let ORB_BREATH_STIFFNESS: Float = 400
private let ORB_BREATH_DAMPING: Float = 28
private let ORB_FIELD_STIFFNESS: Float = 90
private let ORB_FIELD_DAMPING: Float = 15
private let ORB_FIELD_CALM: Float = 0.10
private let ORB_FIELD_BUSY: Float = 0.5
private let ORB_READY_BREATH_KICK: Float = 3

private let ORB_DRAG_START: Float = 8
private let ORB_DRAG_SOFT_FROM: Float = 70
private let ORB_DRAG_SOFT_RANGE: Float = 45
private let ORB_DRAG_MAX_SPEED: Float = 1500
private let ORB_DRAG_FLASH_OFFSET: Float = 12
private let ORB_GRAB_FULL_OFFSET: Float = 90
private let ORB_TAP_MAX_DISTANCE: Float = 8
private let ORB_TAP_MAX_DURATION: CFTimeInterval = 0.4
private let ORB_TAP_KICK: Float = 520
private let ORB_TAP_KICK_FALLOFF: Float = 160
private let ORB_SQUEEZE_MAX_OFFSET: Float = 20
private let ORB_SQUEEZE_SHRINK: Float = 0.12
private let ORB_EXCITE_HOLD: Float = 1.8
private let ORB_EXCITE_SPEED_UP: Float = 2.5
private let ORB_EXCITE_GROW: Float = 0.2
private let ORB_ROTATE_PER_POINT: Float = 0.008
private let ORB_ROTATE_MAX_SPEED: Float = 12
private let ORB_ROTATE_FRICTION: Float = 2.2
private let ORB_ROTATE_HOLD_FRICTION: Float = 10
private let ORB_ROTATE_MIN_INTERVAL: CFTimeInterval = 0.008

private let ORB_OVERLOAD_TAPS = 5
private let ORB_OVERLOAD_TAP_WINDOW: CFTimeInterval = 2
private let ORB_OVERLOAD_BOIL: Float = 1.3
private let ORB_OVERLOAD_REBIRTH: Float = 1.95
private let ORB_OVERLOAD_END: Float = 3.9
private let ORB_OVERLOAD_HOLD_OFFSET: Float = 95
private let ORB_OVERLOAD_HOLD: Float = 3
private let ORB_OVERLOAD_HOLD_START: Float = 0.65

// Orbit, orbit light, core deep, core light and rim, each as calm, ready and failed
private let ORB_PALETTE: [[SIMD3<Float>]] = [
    [SIMD3(0.16, 0.42, 0.98), SIMD3(0.09, 0.62, 0.36), SIMD3(0.90, 0.30, 0.22)],
    [SIMD3(0.25, 0.78, 1.00), SIMD3(0.42, 0.90, 0.62), SIMD3(1.00, 0.62, 0.30)],
    [SIMD3(0.20, 0.36, 0.92), SIMD3(0.08, 0.56, 0.40), SIMD3(0.74, 0.22, 0.20)],
    [SIMD3(0.30, 0.62, 0.98), SIMD3(0.32, 0.80, 0.52), SIMD3(0.98, 0.52, 0.30)],
    [SIMD3(0.38, 0.82, 1.00), SIMD3(0.40, 0.94, 0.62), SIMD3(1.00, 0.70, 0.45)],
]
private let ORB_PULSE_PERIODS: [Float] = [9, 13.7, 21.3]
private let ORB_PULSE_OFFSETS: [Float] = [0, 0.37, 0.71]
private let ORB_PULSE_SEEDS: [Float] = [1, 5, 9]

private struct QuantumOrbRing {
    let radius: Float
    let base: Float
    let incline: Float
    let phase: Float
    let speed: Float
    let waves: Float
    let tilt: Float
    let follow: Float
    let stiffness: Float
    let damping: Float
}

@MainActor private enum QuantumOrbResources {
    static let device = MTLCreateSystemDefaultDevice()
    static let queue = device?.makeCommandQueue()
    private static let library = device.flatMap { try? $0.makeDefaultLibrary(bundle: .module) }
    static let pipeline = makePipeline(fragment: "quantumOrbFragment", pixelFormat: .bgra8Unorm)
    static let ambientPipeline = makePipeline(fragment: "quantumOrbAmbientFragment", pixelFormat: .rgba8Unorm)

    private static func makePipeline(fragment: String, pixelFormat: MTLPixelFormat) -> MTLRenderPipelineState? {
        guard let device, let library, let vertex = library.makeFunction(name: "quantumOrbVertex"),
              let fragment = library.makeFunction(name: fragment) else { return nil }
        let descriptor = MTLRenderPipelineDescriptor()
        descriptor.vertexFunction = vertex
        descriptor.fragmentFunction = fragment
        descriptor.colorAttachments[0].pixelFormat = pixelFormat
        return try? device.makeRenderPipelineState(descriptor: descriptor)
    }
}

public enum QuantumOrbMood: Equatable, Sendable {
    case calm
    case busy
    case ready
    case failed
}

/// A ferrofluid orb with three orbits over a lattice of marks, which a finger pulls, turns and can overload. It
/// moves while on screen, and stands still in the colours of its mood with Reduce Motion or on a GPU too slow for it.
public final class QuantumOrbView: UIView {
    public override static var layerClass: AnyClass { CAMetalLayer.self }

    /// Whether the device can draw the orb at all; a host shows its still drawing otherwise
    public static var isSupported: Bool {
        QuantumOrbResources.pipeline != nil && QuantumOrbResources.ambientPipeline != nil
    }

    public var mood: QuantumOrbMood = .calm {
        didSet {
            guard mood != oldValue else { return }
            simulation.mood = mood
            updatePlayback()
        }
    }

    /// Where the orb's centre lies in the view, points
    public var orbCentre: CGPoint = .zero {
        didSet { if !clock.isRunning { render() } }
    }

    /// Called with the offset of the sphere from its rest centre, points, each time it moves
    public var onMove: (@MainActor (CGPoint) -> Void)?

    private lazy var clock = GlassMotionClock(
        frameRateRange: CAFrameRateRange(minimum: 30, maximum: 60, preferred: 60)
    ) { [weak self] now in self?.tick(now) }
    private var simulation = QuantumOrbSimulation()
    private var scene: QuantumOrbSimulation.Frame? {
        didSet { reportMove() }
    }
    private var reportedSphereOffset = SIMD2<Float>.zero
    private var lastTick: CFTimeInterval?
    private var lastFrameEnd: CFTimeInterval?
    private var ambientTexture: MTLTexture?
    private let inFlight = DispatchSemaphore(value: 2)

    // Remembered for the process, so that opening the screen again does not stall the GPU again
    private static var isGpuTooSlow = false
    private var resolution = QuantumOrbResolution()
    private var isStillFrameDropped = false

    private var metalLayer: CAMetalLayer? { layer as? CAMetalLayer }

    public override init(frame: CGRect) {
        super.init(frame: frame)
        isAccessibilityElement = false
        accessibilityElementsHidden = true
        isOpaque = false
        backgroundColor = .clear
        isMultipleTouchEnabled = false
        if let metalLayer {
            metalLayer.device = QuantumOrbResources.device
            metalLayer.pixelFormat = .bgra8Unorm
            metalLayer.framebufferOnly = true
            metalLayer.isOpaque = false
            metalLayer.colorspace = CGColorSpace(name: CGColorSpace.sRGB)
        }
        addGestureRecognizer(QuantumOrbTouchRecognizer(orb: self))
        let center = NotificationCenter.default
        for name in [
            UIApplication.didEnterBackgroundNotification,
            UIApplication.didBecomeActiveNotification,
            UIAccessibility.reduceMotionStatusDidChangeNotification,
        ] {
            center.addObserver(self, selector: #selector(updatePlayback), name: name, object: nil)
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    public override func layoutSubviews() {
        super.layoutSubviews()
        resizeDrawable()
        if !clock.isRunning { render() }
    }

    public override func didMoveToWindow() {
        super.didMoveToWindow()
        updatePlayback()
    }

    public override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        guard previousTraitCollection?.userInterfaceStyle != traitCollection.userInterfaceStyle else { return }
        updatePlayback()
    }

    private func resizeDrawable() {
        let scale = min(ORB_MAX_SCREEN_SCALE, window?.screen.scale ?? traitCollection.displayScale) * resolution.quality
        metalLayer?.contentsScale = scale
        metalLayer?.drawableSize = CGSize(
            width: max(1, ceil(bounds.width * scale)),
            height: max(1, ceil(bounds.height * scale))
        )
    }

    /// In a window on a screen and in the foreground, as work submitted to the GPU from the background is rejected
    private var canRender: Bool {
        window?.windowScene != nil && UIApplication.shared.applicationState != .background
    }

    @objc private func updatePlayback() {
        let isStill = UIAccessibility.isReduceMotionEnabled || !AppStorageHelper.animations || resolution.isTooSlow
            || Self.isGpuTooSlow
        simulation.isDark = traitCollection.userInterfaceStyle == .dark
        simulation.isStill = isStill
        isUserInteractionEnabled = !isStill
        if canRender && !isStill {
            lastTick = nil
            lastFrameEnd = nil
            clock.start()
        } else {
            clock.pause()
            simulation.releasePress()
            scene = simulation.advance(by: 0)
            render()
        }
    }

    private func tick(_ now: CFTimeInterval) {
        let elapsed = Float(min(now - (lastTick ?? now), ORB_MAX_FRAME))
        lastTick = now
        scene = simulation.advance(by: elapsed)
        render()
    }

    /// Feeds the GPU cost of an animated frame to the resolution, as `render` drops frames instead of waiting for the
    /// GPU. Overlapping frames can wait on each other within their GPU spans, so a cost is at most their gap.
    private func frameCompleted(gpuStart: CFTimeInterval, gpuEnd: CFTimeInterval) {
        if clock.isRunning, gpuStart > 0, gpuEnd > gpuStart {
            let elapsed = gpuEnd - (lastFrameEnd ?? gpuEnd)
            lastFrameEnd = gpuEnd
            let quality = resolution.quality
            resolution.record(frame: Float(min(gpuEnd - gpuStart, elapsed)), elapsed: Float(elapsed))
            if resolution.quality != quality { resizeDrawable() }
            if resolution.isLowestQualityTooSlow { Self.isGpuTooSlow = true }
            if resolution.isTooSlow { updatePlayback() }
        } else if isStillFrameDropped, !clock.isRunning {
            render()
        }
    }

    private func ambientTexture(for drawable: MTLTexture) -> MTLTexture? {
        let width = max(1, Int((CGFloat(drawable.width) * ORB_AMBIENT_SCALE).rounded()))
        let height = max(1, Int((CGFloat(drawable.height) * ORB_AMBIENT_SCALE).rounded()))
        if let ambientTexture, ambientTexture.width == width, ambientTexture.height == height { return ambientTexture }
        let descriptor = MTLTextureDescriptor.texture2DDescriptor(
            pixelFormat: .rgba8Unorm,
            width: width,
            height: height,
            mipmapped: false
        )
        descriptor.usage = [.renderTarget, .shaderRead]
        descriptor.storageMode = .private
        ambientTexture = QuantumOrbResources.device?.makeTexture(descriptor: descriptor)
        return ambientTexture
    }

    private func render() {
        guard canRender, bounds.width > 0, bounds.height > 0,
              let pipeline = QuantumOrbResources.pipeline, let ambientPipeline = QuantumOrbResources.ambientPipeline,
              let queue = QuantumOrbResources.queue, let metalLayer else { return }
        // A paused frame stays on screen, so one dropped for lack of a slot is drawn on the next completion
        isStillFrameDropped = !clock.isRunning
        guard inFlight.wait(timeout: .now()) == .success else { return }
        isStillFrameDropped = false
        guard let command = queue.makeCommandBuffer(), let drawable = metalLayer.nextDrawable(),
              let ambient = ambientTexture(for: drawable.texture) else {
            inFlight.signal()
            return
        }
        let scene = self.scene ?? simulation.advance(by: 0)
        self.scene = scene
        let pixelsPerPoint = Float(drawable.texture.width) / Float(bounds.width)
        var uniforms: [SIMD4<Float>] = [
            SIMD4(Float(orbCentre.x) * pixelsPerPoint, Float(orbCentre.y) * pixelsPerPoint, pixelsPerPoint, scene.time),
            SIMD4(Float(drawable.texture.width), Float(drawable.texture.height), Float(ambient.width), Float(ambient.height)),
        ] + scene.values
        assert(uniforms.count == ORB_UNIFORM_COUNT)
        let length = uniforms.count * MemoryLayout<SIMD4<Float>>.stride

        func draw(into texture: MTLTexture, pipeline: MTLRenderPipelineState, sampling: MTLTexture?) -> Bool {
            let pass = MTLRenderPassDescriptor()
            pass.colorAttachments[0].texture = texture
            pass.colorAttachments[0].loadAction = .clear
            pass.colorAttachments[0].storeAction = .store
            pass.colorAttachments[0].clearColor = MTLClearColorMake(0, 0, 0, 0)
            guard let encoder = command.makeRenderCommandEncoder(descriptor: pass) else { return false }
            encoder.setRenderPipelineState(pipeline)
            encoder.setFragmentBytes(&uniforms, length: length, index: 0)
            if let sampling { encoder.setFragmentTexture(sampling, index: 0) }
            encoder.drawPrimitives(type: .triangleStrip, vertexStart: 0, vertexCount: 4)
            encoder.endEncoding()
            return true
        }

        guard draw(into: ambient, pipeline: ambientPipeline, sampling: nil),
              draw(into: drawable.texture, pipeline: pipeline, sampling: ambient) else {
            inFlight.signal()
            return
        }
        command.addCompletedHandler { [weak self, inFlight] command in
            inFlight.signal()
            let gpuStart = command.gpuStartTime, gpuEnd = command.gpuEndTime
            DispatchQueue.main.async { [weak self] in self?.frameCompleted(gpuStart: gpuStart, gpuEnd: gpuEnd) }
        }
        command.present(drawable)
        command.commit()
    }

    private func reportMove() {
        guard let scene else { return }
        let offset = (scene.sphereOffset / ORB_MOVE_STEP).rounded(.toNearestOrAwayFromZero) * ORB_MOVE_STEP
        guard offset != reportedSphereOffset else { return }
        reportedSphereOffset = offset
        onMove?(CGPoint(x: CGFloat(offset.x), y: CGFloat(offset.y)))
    }

    // MARK: - Touches

    private func scenePoint(_ point: CGPoint) -> SIMD2<Float> {
        SIMD2(Float(point.x - orbCentre.x), Float(point.y - orbCentre.y))
    }

    /// Whether the touch landed on the sphere, or nil when the orb leaves the touch to the screen
    fileprivate func pressBegan(at point: CGPoint, time: CFTimeInterval) -> Bool? {
        guard !simulation.isStill, !simulation.isOverloading, clock.isRunning || canRender else { return nil }
        let scene = scenePoint(point)
        let isOnSphere = simulation.isOnSphere(scene)
        if !isOnSphere {
            let x = convert(point, to: nil).x
            let width = window?.bounds.width ?? bounds.width
            if x < ORB_EDGE_SWIPE_MARGIN || x > width - ORB_EDGE_SWIPE_MARGIN { return nil }
        }
        simulation.pressBegan(at: scene, time: time, isOnSphere: isOnSphere)
        if !clock.isRunning {
            lastTick = nil
            lastFrameEnd = nil
            clock.start()
        }
        return isOnSphere
    }

    fileprivate func pressMoved(to point: CGPoint, time: CFTimeInterval) {
        simulation.pressMoved(to: scenePoint(point), time: time)
    }

    fileprivate func rotationBegan(at point: CGPoint, time: CFTimeInterval) {
        simulation.rotationBegan(at: scenePoint(point), time: time)
    }

    fileprivate func pressEnded(at point: CGPoint, time: CFTimeInterval) {
        simulation.pressEnded(at: scenePoint(point), time: time)
    }

    fileprivate func pressReleased() {
        simulation.releasePress()
    }
}

/// Gives the orb the touches that are its own and leaves the rest to the screen: a touch on the sphere is taken at
/// once, a sideways drag beside it turns the scene, and a vertical drag beside it fails so that the screen scrolls.
private final class QuantumOrbTouchRecognizer: UIGestureRecognizer {
    private weak var orb: QuantumOrbView?
    private var touch: UITouch?
    private var origin: CGPoint = .zero

    init(orb: QuantumOrbView) {
        self.orb = orb
        super.init(target: nil, action: nil)
        cancelsTouchesInView = false
        delaysTouchesEnded = false
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        guard touch == nil, touches.count == 1, let first = touches.first, let orb else {
            for extra in touches where extra !== touch { ignore(extra, for: event) }
            if touch == nil { state = .failed }
            return
        }
        let point = first.location(in: orb)
        guard let isOnSphere = orb.pressBegan(at: point, time: first.timestamp) else {
            state = .failed
            return
        }
        touch = first
        origin = point
        if isOnSphere { state = .began }
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
        guard let touch, touches.contains(touch), let orb else { return }
        let point = touch.location(in: orb)
        guard state == .possible else {
            orb.pressMoved(to: point, time: touch.timestamp)
            state = .changed
            return
        }
        let dx = point.x - origin.x
        let dy = point.y - origin.y
        if hypot(dx, dy) <= CGFloat(ORB_TAP_MAX_DISTANCE) {
            orb.pressMoved(to: point, time: touch.timestamp)
        } else if abs(dx) > abs(dy) {
            orb.rotationBegan(at: point, time: touch.timestamp)
            state = .began
        } else {
            state = .failed
        }
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
        guard let touch, touches.contains(touch), let orb else { return }
        orb.pressEnded(at: touch.location(in: orb), time: touch.timestamp)
        // A tap beside the sphere has done its work and fails, so it holds back nothing else on the screen
        state = state == .possible ? .failed : .ended
    }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) {
        guard let touch, touches.contains(touch) else { return }
        state = state == .possible ? .failed : .cancelled
    }

    override func reset() {
        super.reset()
        touch = nil
        orb?.pressReleased()
    }
}

/// The orb's physics: springs, what the finger does, the changes of mood and the overload. Lengths are in scene
/// units, one per point, from the orb's rest centre, with y down.
private struct QuantumOrbSimulation {
    /// What the shader draws: the time and the uniforms after `view` and `size`, in the order of `QuantumOrbUniforms`,
    /// and the offset of the sphere from rest for the views that follow it
    struct Frame {
        let time: Float
        let values: [SIMD4<Float>]
        let sphereOffset: SIMD2<Float>
    }

    private struct Body {
        var position = SIMD2<Float>.zero
        var velocity = SIMD2<Float>.zero
    }

    private struct Press {
        let origin: SIMD2<Float>
        let startTime: CFTimeInterval
        let isOnSphere: Bool
        var last: SIMD2<Float>
        var lastTime: CFTimeInterval
        var isRotating = false
    }

    private struct Overload {
        var boil: Float = 0
        var boom: Float = ORB_LONG_AGO
        var life: Float = 1
        var ringScale: Float = 1
        var ringFade: Float = 1
    }

    var mood: QuantumOrbMood = .calm
    var isDark = false
    var isStill = false
    private var time = ORB_STILL_TIME
    private var hasStarted = false
    private var lastMood: QuantumOrbMood = .calm
    private var ready: Float = 0
    private var failed: Float = 0
    private var busy: Float = 0
    private var dark: Float = 0
    private var wasReady = false
    private var wasFailed = false
    private var burst = ORB_LONG_AGO
    private var failAge = ORB_LONG_AGO
    private var flash = ORB_LONG_AGO
    private var excite = ORB_LONG_AGO
    private var overloadAge = ORB_LONG_AGO
    private var seed: Float = 0.37

    private var pointer = SIMD2<Float>.zero
    private var isPointerOn = false
    private var press: Press?
    private var magnet = SIMD2<Float>(0, -200)
    private var magnetStrength: Float = 0
    private var tapPoint = SIMD2<Float>(0, -999)
    private var tapAge = ORB_LONG_AGO
    private var tapTimes: [CFTimeInterval] = []

    private var blob = Body()
    private var shape = Body()
    private var rings = [Body](repeating: Body(), count: ORB_RINGS.count)
    private var isDragging = false
    private var grabOffset = SIMD2<Float>.zero
    private var dragTarget = SIMD2<Float>.zero
    private var breath: Float = 0
    private var breathVelocity: Float = 0
    private var field = ORB_FIELD_CALM
    private var fieldVelocity: Float = 0
    private var grab: Float = 0
    private var squeeze: Float = 0
    private var excitement: Float = 0
    private var electronLead: Float = 0
    private var holdTime: Float = 0
    private var blastCentre = SIMD2<Float>.zero
    // Row-major
    private var rotation: [Float] = [1, 0, 0, 0, 1, 0, 0, 0, 1]
    private var spin = SIMD2<Float>.zero

    var isOverloading: Bool { overloadAge < ORB_LONG_AGO - 1 }

    private var targets: (ready: Float, failed: Float, busy: Float, dark: Float) {
        (mood == .ready ? 1 : 0, mood == .failed ? 1 : 0, mood == .busy ? 1 : 0, isDark ? 1 : 0)
    }

    private var restField: Float {
        switch mood {
        case .busy: ORB_FIELD_BUSY
        case .calm: ORB_FIELD_CALM
        case .ready, .failed: 0
        }
    }

    // MARK: Touches

    func isOnSphere(_ point: SIMD2<Float>) -> Bool {
        simd_distance(point, blob.position) < ORB_SPHERE_HIT_RADIUS
    }

    mutating func pressBegan(at point: SIMD2<Float>, time: CFTimeInterval, isOnSphere: Bool) {
        pointer = point
        isPointerOn = true
        press = Press(origin: point, startTime: time, isOnSphere: isOnSphere, last: point, lastTime: time)
    }

    mutating func pressMoved(to point: SIMD2<Float>, time: CFTimeInterval) {
        pointer = point
        guard var press else { return }
        if press.isOnSphere {
            if !isDragging, simd_distance(point, press.origin) > ORB_DRAG_START {
                isDragging = true
                grabOffset = point - blob.position
                dragTarget = blob.position
            }
            if isDragging { dragTarget = point - grabOffset }
        } else if press.isRotating {
            let interval = Float(max(ORB_ROTATE_MIN_INTERVAL, time - press.lastTime))
            let turn = (point - press.last) * ORB_ROTATE_PER_POINT
            press.last = point
            press.lastTime = time
            self.press = press
            rotate(aroundVertical: turn.x, aroundHorizontal: turn.y)
            let limit = SIMD2<Float>(repeating: ORB_ROTATE_MAX_SPEED)
            spin += (simd_clamp(turn / interval, -limit, limit) - spin) * 0.5
        }
    }

    mutating func rotationBegan(at point: SIMD2<Float>, time: CFTimeInterval) {
        pointer = point
        press?.isRotating = true
        press?.last = point
        press?.lastTime = time
    }

    mutating func pressEnded(at point: SIMD2<Float>, time: CFTimeInterval) {
        isPointerOn = false
        guard let press else { return }
        let wasDragging = isDragging
        releasePress()
        if wasDragging {
            if simd_length(blob.position) > ORB_DRAG_FLASH_OFFSET { flash = 0 }
            let pace = simd_length(blob.velocity)
            if pace > ORB_DRAG_MAX_SPEED { blob.velocity *= ORB_DRAG_MAX_SPEED / pace }
            return
        }
        guard simd_distance(point, press.origin) < ORB_TAP_MAX_DISTANCE,
              time - press.startTime < ORB_TAP_MAX_DURATION else { return }
        tapPoint = point
        tapAge = 0
        if press.isOnSphere {
            flash = 0
            excite = 0
            tapTimes.append(time)
            tapTimes.removeAll { time - $0 > ORB_OVERLOAD_TAP_WINDOW }
            if tapTimes.count >= ORB_OVERLOAD_TAPS, !isOverloading {
                startOverload(at: 0)
                tapTimes.removeAll()
            }
        } else {
            let away = point - blob.position
            let distance = max(1, simd_length(away))
            blob.velocity += away / distance * (ORB_TAP_KICK / (1 + distance / ORB_TAP_KICK_FALLOFF))
        }
    }

    mutating func releasePress() {
        isPointerOn = false
        isDragging = false
        press = nil
    }

    private mutating func startOverload(at age: Float) {
        overloadAge = age
        seed = Float.random(in: 0..<1)
    }

    /// Turns the scene around the vertical axis and then around the horizontal one
    private mutating func rotate(aroundVertical ay: Float, aroundHorizontal ax: Float) {
        let cy = cos(ay), sy = sin(ay), cp = cos(ax), sp = sin(ax)
        let turn: [Float] = [cy, 0, sy, -sp * sy, cp, sp * cy, -cp * sy, -sp, cp * cy]
        let m = rotation
        for i in 0..<3 {
            for j in 0..<3 {
                rotation[i * 3 + j] = turn[i * 3] * m[j] + turn[i * 3 + 1] * m[3 + j] + turn[i * 3 + 2] * m[6 + j]
            }
        }
        // Orthonormal again, so rounding errors do not pile up
        var x = simd_normalize(SIMD3(rotation[0], rotation[1], rotation[2]))
        var y = SIMD3(rotation[3], rotation[4], rotation[5])
        if !x.x.isFinite { x = SIMD3(1, 0, 0) }
        y = simd_normalize(y - simd_dot(y, x) * x)
        if !y.x.isFinite { y = SIMD3(0, 1, 0) }
        let z = simd_cross(x, y)
        rotation = [x.x, x.y, x.z, y.x, y.y, y.z, z.x, z.y, z.z]
    }

    // MARK: Frame

    mutating func advance(by elapsed: Float) -> Frame {
        updateTransitions(elapsed)
        stepSprings(elapsed)
        updatePointerEffects(elapsed)
        let overload = updateOverload(elapsed)
        electronLead += elapsed * (ORB_EXCITE_SPEED_UP * excitement + 6 * overload.boil)
        if !isStill {
            time += elapsed * (1 + 1.8 * busy + 1.6 * grab + 4 * overload.boil)
        }
        return makeFrame(overload)
    }

    private mutating func updateTransitions(_ elapsed: Float) {
        if mood != lastMood {
            lastMood = mood
            // Wrapped where a jump goes unseen, so the shader's time keeps its precision
            if time > ORB_TIME_WRAP { time -= ORB_TIME_WRAP }
        }
        let target = targets
        if !hasStarted || isStill {
            hasStarted = true
            (ready, failed, busy, dark) = target
            wasReady = mood == .ready
            wasFailed = mood == .failed
        }
        if mood == .ready, !wasReady {
            burst = 0
            breathVelocity += ORB_READY_BREATH_KICK
        }
        if mood == .failed, !wasFailed { failAge = 0 }
        wasReady = mood == .ready
        wasFailed = mood == .failed
        ready += (target.ready - ready) * ease(elapsed, 2.4)
        failed += (target.failed - failed) * ease(elapsed, 3)
        busy += (target.busy - busy) * ease(elapsed, 3)
        dark += (target.dark - dark) * ease(elapsed, 6)
        burst += elapsed
        failAge += elapsed
        tapAge += elapsed
        flash += elapsed
        excite += elapsed
    }

    private mutating func resetSprings() {
        blob = Body()
        shape = Body()
        rings = [Body](repeating: Body(), count: ORB_RINGS.count)
        breath = 0
        breathVelocity = 0
        field = restField
        fieldVelocity = 0
    }

    /// Semi-implicit Euler in small substeps
    private mutating func stepSprings(_ elapsed: Float) {
        guard !isStill else {
            resetSprings()
            return
        }
        let steps = max(1, Int((elapsed / ORB_SPRING_SUBSTEP).rounded(.up)))
        let h = elapsed / Float(steps)
        // The drag follows the finger up to a distance and then leans softly on a limit
        var goal = dragTarget
        let reach = simd_length(goal)
        if reach > ORB_DRAG_SOFT_FROM {
            goal *= (ORB_DRAG_SOFT_FROM + ORB_DRAG_SOFT_RANGE * (1 - exp(-(reach - ORB_DRAG_SOFT_FROM) / ORB_DRAG_SOFT_RANGE)))
                / reach
        }
        let targetField = restField
        for _ in 0..<steps {
            let stretch = simd_length_squared(blob.position) / ORB_TETHER_RANGE_SQUARED
            // Damping grows with the stiffness, so the return overshoots alike from any distance
            let tether = isDragging ? 0 : ORB_TETHER_STIFFNESS * (1 + stretch)
            let damping = isDragging ? ORB_DRAG_DAMPING : ORB_TETHER_DAMPING * sqrt(1 + 3 * stretch)
            let pull = isDragging ? ORB_DRAG_STIFFNESS * (goal - blob.position) : .zero
            blob.velocity += (-tether * blob.position + pull - damping * blob.velocity) * h
            blob.position += blob.velocity * h
            shape.velocity += (ORB_SHAPE_STIFFNESS * (blob.position - shape.position) - ORB_SHAPE_DAMPING * shape.velocity) * h
            shape.position += shape.velocity * h
            for (index, ring) in ORB_RINGS.enumerated() {
                rings[index].velocity += (
                    ring.stiffness * (ring.follow * blob.position - rings[index].position)
                        - ring.damping * rings[index].velocity
                ) * h
                rings[index].position += rings[index].velocity * h
            }
            breathVelocity += (-ORB_BREATH_STIFFNESS * breath - ORB_BREATH_DAMPING * breathVelocity) * h
            breath += breathVelocity * h
            fieldVelocity += (ORB_FIELD_STIFFNESS * (targetField - field) - ORB_FIELD_DAMPING * fieldVelocity) * h
            field += fieldVelocity * h
        }
        let sum = blob.position.x + blob.position.y + blob.velocity.x + blob.velocity.y + shape.position.x
            + shape.position.y + breath + field
        if !sum.isFinite { resetSprings() }
    }

    private mutating func updatePointerEffects(_ elapsed: Float) {
        let isOn = isPointerOn && !isStill
        if isOn {
            magnet += (pointer - magnet) * (magnetStrength < 0.02 ? 1 : ease(elapsed, 12))
        }
        magnetStrength += ((isOn ? 1 : 0) - magnetStrength) * ease(elapsed, 5)
        let offset = simd_length(blob.position)
        let grabTarget: Float = isDragging && !isStill ? 0.5 + 0.5 * min(1, offset / ORB_GRAB_FULL_OFFSET) : 0
        grab += (grabTarget - grab) * ease(elapsed, 6)
        let isSqueezed = !isStill && press?.isOnSphere == true && !isOverloading && offset < ORB_SQUEEZE_MAX_OFFSET
        squeeze += ((isSqueezed ? 1 : 0) - squeeze) * ease(elapsed, 5)
        let isExcited = !isStill && excite < ORB_EXCITE_HOLD
        excitement += ((isExcited ? 1 : 0) - excitement) * ease(elapsed, isExcited ? 8 : 2.2)
        guard !isStill else { return }
        if let press, !press.isOnSphere {
            spin *= exp(-elapsed * ORB_ROTATE_HOLD_FRICTION)
        } else if abs(spin.x) + abs(spin.y) > 0.001 {
            rotate(aroundVertical: spin.x * elapsed, aroundHorizontal: spin.y * elapsed)
            spin *= exp(-elapsed * ORB_ROTATE_FRICTION)
        }
    }

    /// Boils, blows up and is born again
    private mutating func updateOverload(_ elapsed: Float) -> Overload {
        if isStill { overloadAge = ORB_LONG_AGO }
        let isHeldAtEdge = !isStill && isDragging && !isOverloading
            && simd_length(blob.position) > ORB_OVERLOAD_HOLD_OFFSET
        holdTime = isHeldAtEdge ? holdTime + elapsed : 0
        let strain = 0.5 * pow(min(1, holdTime / ORB_OVERLOAD_HOLD), 2)
        if holdTime > ORB_OVERLOAD_HOLD {
            holdTime = 0
            startOverload(at: ORB_OVERLOAD_HOLD_START)
        }
        var overload = Overload()
        if isOverloading {
            overloadAge += elapsed
            if overloadAge < ORB_OVERLOAD_BOIL {
                overload.boil = smooth(0, ORB_OVERLOAD_BOIL, overloadAge)
            } else {
                overload.boom = overloadAge - ORB_OVERLOAD_BOIL
                if overloadAge - elapsed < ORB_OVERLOAD_BOIL {
                    blastCentre = blob.position
                    if isDragging { releasePress() }
                }
                if overloadAge < ORB_OVERLOAD_REBIRTH {
                    overload.life = 0
                    overload.ringScale = 1 + 1.8 * (1 - exp(-overload.boom * 4))
                    overload.ringFade = exp(-overload.boom * 5)
                } else {
                    overload.life = smooth(ORB_OVERLOAD_REBIRTH, ORB_OVERLOAD_END, overloadAge)
                    overload.ringFade = smooth(ORB_OVERLOAD_REBIRTH + 0.4, ORB_OVERLOAD_END, overloadAge)
                }
                if overloadAge >= ORB_OVERLOAD_END { overloadAge = ORB_LONG_AGO }
            }
        }
        overload.boil = max(overload.boil, strain)
        return overload
    }

    private func makeFrame(_ overload: Overload) -> Frame {
        // Reduce Motion plays no one-shot effect
        let off: Float? = isStill ? ORB_LONG_AGO : nil
        let stretch = blob.position - shape.position
        var values: [SIMD4<Float>] = [
            SIMD4(ready, failed, busy, dark),
            SIMD4(off ?? burst, off ?? failAge, off ?? flash, off ?? tapAge),
            SIMD4(overload.boil, overload.boom, overload.life, seed),
            SIMD4(grab, squeeze, min(max(breath - ORB_SQUEEZE_SHRINK * squeeze, -0.3), 0.4), field),
            SIMD4(magnet.x, magnet.y, magnetStrength, overload.ringFade),
            SIMD4(blob.position.x, blob.position.y, stretch.x, stretch.y),
            SIMD4(blob.velocity.x, blob.velocity.y, tapPoint.x, tapPoint.y),
            SIMD4(
                blastCentre.x,
                blastCentre.y,
                lerp(ORB_TRAIL_DECAY.calm, ORB_TRAIL_DECAY.ready, ready),
                lerp(ORB_TRAIL_FLOOR.calm, ORB_TRAIL_FLOOR.ready, ready)
            ),
            SIMD4(rotation[0], rotation[3], rotation[6], 0),
            SIMD4(rotation[1], rotation[4], rotation[7], 0),
            SIMD4(rotation[2], rotation[5], rotation[8], 0),
        ]
        values += ORB_PALETTE.map { SIMD4(simd_mix(simd_mix($0[0], $0[1], SIMD3(repeating: ready)), $0[2], SIMD3(repeating: failed)), 0) }
        values += pulses()
        values += ringUniforms(overload)
        return Frame(time: time, values: values, sphereOffset: blob.position)
    }

    /// Three slow ripples of the lattice: the radius of the front, 1 / width and the strength
    private func pulses() -> [SIMD4<Float>] {
        (0..<ORB_PULSE_PERIODS.count).map { index in
            let period = ORB_PULSE_PERIODS[index]
            let seed = ORB_PULSE_SEEDS[index]
            let x = time / period + ORB_PULSE_OFFSETS[index]
            let turn = floor(x)
            let age = (x - turn) * period - 0.3 * period * hash(turn + seed + 11)
            let strength = 0.3 + 0.7 * hash(turn + seed)
            let pace = 20 + 18 * hash(turn * 1.7 + seed + 3.1)
            let width = 12 + 14 * hash(turn * 2.3 + seed + 7.7)
            return SIMD4(
                pace * age,
                1 / width,
                strength * (1 - smooth(0.5 * period, 0.7 * period, age)) * smooth(0, 0.8, age),
                0
            )
        }
    }

    /// The planes of the three orbits and where their electrons are, by the formulas of `qoRing` in the shader
    private func ringUniforms(_ overload: Overload) -> [SIMD4<Float>] {
        let boost = 1 + 1.2 * grab + 1.5 * overload.boil
        let unrest = min(2, (1 - ready) * (1 - failed) + 2 * grab + 2.5 * overload.boil)
        var offsets: [SIMD4<Float>] = []
        var firstAxes: [SIMD4<Float>] = []
        var secondAxes: [SIMD4<Float>] = []
        var normals: [SIMD4<Float>] = []
        var shapes: [SIMD4<Float>] = []
        var waves: [SIMD4<Float>] = []
        var electrons: [SIMD4<Float>] = []
        for (index, ring) in ORB_RINGS.enumerated() {
            let offset = rings[index].position
            let radius = ring.radius * (1 + ORB_EXCITE_GROW * excitement) * overload.ringScale
            let angle = ring.base + ring.tilt * min(max(0.010 * offset.x, -0.4), 0.4) + 0.22 * sin(time * 0.31 + ring.phase)
            let incline = ring.incline + min(max(0.004 * offset.y, -0.15), 0.05)
                + 0.09 * sin(time * 0.23 + ring.phase * 1.7)
            let ca = cos(angle), sa = sin(angle), ci = cos(incline), si = sin(incline)
            var e1 = rotated(SIMD3(ca, sa, 0))
            var e2 = rotated(SIMD3(-sa * ci, ca * ci, si))
            let normal = simd_cross(e1, e2)
            // An orbit seen edge-on has its projected axes spread a little so that the plane stays invertible,
            // while the electron keeps the true axes and crosses the edge without a jump
            let trueE1 = e1
            let trueE2 = e2
            var det = e1.x * e2.y - e1.y * e2.x
            let waveFade = smooth(ORB_RING_WAVE_FLAT.from, ORB_RING_WAVE_FLAT.to, abs(det))
            let lift = (det < 0 ? -1 : 1) * max(abs(det), ORB_RING_MIN_DET) - det
            let l1 = e1.x * e1.x + e1.y * e1.y
            let l2 = e2.x * e2.x + e2.y * e2.y
            if l1 > l2 {
                e2.x += -e1.y * lift / l1
                e2.y += e1.x * lift / l1
            } else {
                e1.x += e2.y * lift / l2
                e1.y += -e2.x * lift / l2
            }
            det += lift
            let gs = SIMD2(e2.y, -e2.x) / det
            let gt = SIMD2(-e1.y, e1.x) / det

            let direction: Float = ring.speed < 0 ? -1 : 1
            let theta = ((time + electronLead) * ring.speed + ring.phase * 2).truncatingRemainder(dividingBy: 2 * .pi)
            let wavePhase = (time * lerp(1.1, 0.45, ready) * direction).truncatingRemainder(dividingBy: 2 * .pi)
            let sway = 1 + 0.2 * unrest * (2 * noise(time * 1.6 + ring.phase * 3) - 1)
            let base = (3.5 * (1 - ready) + 3.2 * ready) * boost * sway * waveFade
            let span = 6.3 * (1 - ready) * boost * sway * waveFade
            let p1 = ring.phase * 1.3 + time * 0.4
            let p2 = -ring.phase * 2.1 - time * 0.68
            let ct = cos(theta), st = sin(theta)
            let tangent = simd_length(SIMD2(ct * e2.x - st * e1.x, ct * e2.y - st * e1.y))
            let amplitude = min(
                base + span * (0.5 + 0.25 * sin(2 * theta + p1) + 0.25 * sin(3 * theta + p2)),
                radius * tangent * min(1.382 / ring.waves, 0.6 * tangent * tangent / abs(det))
            )
            let sensitivity = abs(simd_dot(SIMD2(normal.x, normal.y), ct * gt - st * gs)) / max(radius, 1)
            let swing = min(0.8 * amplitude, 0.8 / (ring.waves * sensitivity + 0.0001))
            let wave = ring.waves * theta - wavePhase
            let reach = radius + amplitude * sin(wave)
            let electron = reach * (ct * trueE1 + st * trueE2) + swing * cos(wave) * normal

            offsets.append(SIMD4(offset.x, offset.y, 0, 0))
            firstAxes.append(SIMD4(e1, 0))
            secondAxes.append(SIMD4(e2, 0))
            normals.append(SIMD4(normal, 0))
            shapes.append(SIMD4(radius, ring.waves, theta, wavePhase))
            waves.append(SIMD4(base, span, p1, p2))
            electrons.append(SIMD4(electron, direction))
        }
        return offsets + firstAxes + secondAxes + normals + shapes + waves + electrons
    }

    private func rotated(_ v: SIMD3<Float>) -> SIMD3<Float> {
        SIMD3(
            rotation[0] * v.x + rotation[1] * v.y + rotation[2] * v.z,
            rotation[3] * v.x + rotation[4] * v.y + rotation[5] * v.z,
            rotation[6] * v.x + rotation[7] * v.y + rotation[8] * v.z
        )
    }
}

private func lerp(_ a: Float, _ b: Float, _ k: Float) -> Float { a + (b - a) * k }

private func smooth(_ a: Float, _ b: Float, _ v: Float) -> Float {
    let u = min(max((v - a) / (b - a), 0), 1)
    return u * u * (3 - 2 * u)
}

/// The share of the way an exponential approach covers in a step
private func ease(_ elapsed: Float, _ rate: Float) -> Float { 1 - exp(-elapsed * rate) }

private func hash(_ n: Float) -> Float {
    let v = sin(Double(n) * 127.1) * 43758.5453
    return Float(v - v.rounded(.down))
}

private func noise(_ x: Float) -> Float {
    let i = floor(x)
    let f = x - i
    return lerp(hash(i), hash(i + 1), f * f * (3 - 2 * f))
}

/// `QuantumOrbView` for SwiftUI; `orbCentre` is where the orb's centre lies in the view, and `onMove` gets the
/// offset of the sphere from it
public struct QuantumOrbCanvas: UIViewRepresentable {
    private let mood: QuantumOrbMood
    private let orbCentre: CGPoint
    private let onMove: @MainActor (CGPoint) -> Void

    public init(mood: QuantumOrbMood, orbCentre: CGPoint, onMove: @escaping @MainActor (CGPoint) -> Void) {
        self.mood = mood
        self.orbCentre = orbCentre
        self.onMove = onMove
    }

    public func makeUIView(context: Context) -> QuantumOrbView {
        let view = QuantumOrbView()
        view.onMove = onMove
        view.orbCentre = orbCentre
        view.mood = mood
        return view
    }

    public func updateUIView(_ view: QuantumOrbView, context: Context) {
        view.onMove = onMove
        view.orbCentre = orbCentre
        view.mood = mood
    }
}
