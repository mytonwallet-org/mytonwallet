import Metal
import QuartzCore
import UIKit

@MainActor private enum AgentEdgeGlowResources {
    static let device = MTLCreateSystemDefaultDevice()
    static let pipeline: MTLRenderPipelineState? = {
        guard let device, let library = try? device.makeDefaultLibrary(bundle: .module),
              let vertex = library.makeFunction(name: "agentEdgeGlowVertex"),
              let fragment = library.makeFunction(name: "agentEdgeGlowFragment") else { return nil }
        let descriptor = MTLRenderPipelineDescriptor()
        descriptor.vertexFunction = vertex
        descriptor.fragmentFunction = fragment
        descriptor.colorAttachments[0].pixelFormat = .bgra8Unorm
        return try? device.makeRenderPipelineState(descriptor: descriptor)
    }()
    static let queue = device?.makeCommandQueue()
}

/// The Agent's blue and violet: the colours of the thinking glow's stretches and lights. The glow lays the deep pair on
/// dark, where it adds light, and the bright pair over light.
public enum AgentGlowPalette {
    public static let deepBlue = SIMD3<Float>(5, 109, 205) / 255
    public static let deepViolet = SIMD3<Float>(144, 70, 203) / 255
    public static let brightBlue = SIMD3<Float>(50, 158, 255) / 255
    public static let brightViolet = SIMD3<Float>(190, 118, 253) / 255

    /// Text in the Agent's colours takes the pair that stands out from the background: the deep one on light and the
    /// bright one on dark, the other way round from the glow
    public static let textBlue = makeTextColor(deep: deepBlue, bright: brightBlue)
    public static let textViolet = makeTextColor(deep: deepViolet, bright: brightViolet)

    private static func makeTextColor(deep: SIMD3<Float>, bright: SIMD3<Float>) -> UIColor {
        UIColor { traits in
            let rgb = traits.userInterfaceStyle == .dark ? bright : deep
            return UIColor(red: CGFloat(rgb.x), green: CGFloat(rgb.y), blue: CGFloat(rgb.z), alpha: 1)
        }
    }
}

/// The glow of the display's edge while the Agent thinks, as the Agent's field glows while it listens: a thin, almost
/// white core line along the rounded edge giving off a short bright bloom and a longer softer haze inward, with blue
/// and purple stretches running along it at their own speeds. The edge is brighter toward the bottom and toward both
/// sides alike, and faint lights drift behind the composer and the bottom bar, at half the strength they once had.
///
/// Place this view behind glass controls so their backdrop includes and refracts the moving light.
public final class AgentEdgeGlowView: UIView {
    public private(set) var isGlowing = false
    private var overlay: AgentEdgeGlowOverlayView?

    public override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        isAccessibilityElement = false
        backgroundColor = .clear
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    public override func didMoveToWindow() {
        super.didMoveToWindow()
        updateOverlay()
    }

    public override func layoutSubviews() {
        super.layoutSubviews()
        overlay?.updateFrame()
    }

    /// The glow is on screen and moving or fading: frames come while the app is active
    var isAnimating: Bool {
        overlay?.isAnimating == true
    }

    /// Without `animated`, a glow that ends goes at once, as when the Agent finished thinking while the app was away
    public func setGlowing(_ isGlowing: Bool, animated: Bool = true) {
        if !isGlowing, !animated {
            self.isGlowing = false
            overlay?.removeAtOnce()
            overlay = nil
            return
        }
        guard self.isGlowing != isGlowing else { return }
        self.isGlowing = isGlowing
        updateOverlay()
    }

    /// The glow is on screen, glowing or fading
    public var isShown: Bool {
        overlay?.superview != nil
    }

    private func updateOverlay() {
        if let overlay, overlay.superview == nil || overlay.window !== window {
            overlay.hide()
            self.overlay = nil
        }
        guard isGlowing else {
            overlay?.hide()
            return
        }
        guard let window, AgentEdgeGlowResources.pipeline != nil else { return }
        let overlay = self.overlay ?? makeOverlay(in: window)
        overlay.show()
    }

    private func makeOverlay(in window: UIWindow) -> AgentEdgeGlowOverlayView {
        let overlay = AgentEdgeGlowOverlayView(owner: self)
        addSubview(overlay)
        overlay.updateFrame()
        overlay.setNeedsLayout()
        self.overlay = overlay
        return overlay
    }
}

/// The radius of the display's rounded corners, from a table of iPhone panels keyed by native resolution
@MainActor public enum AgentDisplayCornerRadius {
    private struct Panel {
        let nativeSize: CGSize
        /// Width in points at the standard Display Zoom setting
        let pointWidth: CGFloat
        /// Corner radius in points at the standard Display Zoom setting
        let radius: CGFloat
    }

    private static let panels: [Panel] = [
        // iPhone X, XS, 11 Pro
        Panel(nativeSize: CGSize(width: 1125, height: 2436), pointWidth: 375, radius: 39),
        // iPhone XS Max, 11 Pro Max
        Panel(nativeSize: CGSize(width: 1242, height: 2688), pointWidth: 414, radius: 39),
        // iPhone XR, 11
        Panel(nativeSize: CGSize(width: 828, height: 1792), pointWidth: 414, radius: 41.5),
        // iPhone 12 mini, 13 mini
        Panel(nativeSize: CGSize(width: 1080, height: 2340), pointWidth: 375, radius: 44),
        // iPhone 12, 12 Pro, 13, 13 Pro, 14, 16e
        Panel(nativeSize: CGSize(width: 1170, height: 2532), pointWidth: 390, radius: 47.33),
        // iPhone 12 Pro Max, 13 Pro Max, 14 Plus
        Panel(nativeSize: CGSize(width: 1284, height: 2778), pointWidth: 428, radius: 53.33),
        // iPhone 14 Pro, 15, 15 Pro, 16
        Panel(nativeSize: CGSize(width: 1179, height: 2556), pointWidth: 393, radius: 55),
        // iPhone 14 Pro Max, 15 Plus, 15 Pro Max, 16 Plus
        Panel(nativeSize: CGSize(width: 1290, height: 2796), pointWidth: 430, radius: 55),
        // iPhone 16 Pro, 17, 17 Pro
        Panel(nativeSize: CGSize(width: 1206, height: 2622), pointWidth: 402, radius: 62),
        // iPhone 16 Pro Max, 17 Pro Max
        Panel(nativeSize: CGSize(width: 1320, height: 2868), pointWidth: 440, radius: 62),
        // iPhone Air
        Panel(nativeSize: CGSize(width: 1260, height: 2736), pointWidth: 420, radius: 62),
    ]

    public static func getRadius(for window: UIWindow) -> CGFloat {
        let screen = window.windowScene?.screen ?? window.screen
        let native = screen.nativeBounds.size
        let nativeSize = CGSize(width: min(native.width, native.height), height: max(native.width, native.height))
        let windowSize = window.bounds.size
        let screenSize = screen.bounds.size
        let isFillingScreen = abs(windowSize.width - screenSize.width) < 1 && abs(windowSize.height - screenSize.height) < 1
        let hasHomeIndicator = window.safeAreaInsets.bottom > 0
        guard isFillingScreen else {
            // A window in iPad multitasking has its own small rounding
            return hasHomeIndicator ? 10 : 0
        }
        if let panel = panels.first(where: { $0.nativeSize == nativeSize }), screen.nativeScale > 0 {
            // The physical rounding is fixed; Display Zoom changes how many pixels a point covers
            return panel.radius * (panel.nativeSize.width / panel.pointWidth) / screen.nativeScale
        }
        // iPads round their corners by model, the latest iPad Pro much more than earlier ones: the system knows by how
        // much, as it does for the iPhones above
        if let radius = getSystemRadius(of: screen) {
            return radius
        }
        if window.traitCollection.userInterfaceIdiom == .pad {
            return hasHomeIndicator ? 18 : 0
        }
        return hasHomeIndicator ? 55 : 0
    }

    private static func getSystemRadius(of screen: UIScreen) -> CGFloat? {
        let key = PrivateAPI.displayCornerRadius
        guard screen.responds(to: key.selector),
              let radius = (screen.value(forKey: key.string) as? NSNumber)?.doubleValue,
              radius > 0 else { return nil }
        return CGFloat(radius)
    }
}

/// Matches `AgentEdgeGlowUniforms` in `AgentEdgeGlow.metal`: five `float4`, 80 bytes
private struct AgentEdgeGlowUniforms {
    /// Window size and the strip's origin in the window, in points
    var frame: SIMD4<Float>
    /// Drawable pixels per point, display corner radius, time, opacity
    var parameters: SIMD4<Float>
    /// Dark appearance, a reserved value, how far up the drifting lights reach, and how much brighter a calm edge glows
    var appearance: SIMD4<Float>
    /// The Agent's blue and violet for the appearance, or the two colours of a calm edge, in their first three
    /// components; the blue's fourth is 1 for the Agent's running stretches and 0 for a calm edge
    var blue: SIMD4<Float>
    var purple: SIMD4<Float>
}

/// The edge's light standing still, as the end of a confirmed action shows it: calm, in the two colours of the action's
/// icon, shading from the first at the top to the second at the bottom, without the stretches and the drifting lights.
/// Drawn once into images of the four strips along the edges, so Core Animation shows and moves it on its own, smooth
/// while the app is busy, as it is closing the flow under that end.
@MainActor public enum AgentEdgeGlowStill {
    public struct Strip {
        /// In the rectangle drawn, in points
        public let frame: CGRect
        public let image: CGImage
    }

    /// Draws the light along the edges of a rounded rectangle of `size`, as of the window's display it shows in, such as
    /// the window itself with the display's rounding or a sheet in its middle with its own. `boost` brightens the calm
    /// edge, up to the strength of the Agent's stretches at about 1.6. The strips' frames are in the rectangle.
    public static func draw(size: CGSize, cornerRadius: CGFloat, in window: UIWindow, colors: (UIColor, UIColor),
                            boost: Float) -> [Strip] {
        guard let device = AgentEdgeGlowResources.device, let pipeline = AgentEdgeGlowResources.pipeline,
              let queue = AgentEdgeGlowResources.queue, let command = queue.makeCommandBuffer() else { return [] }
        let scale = window.windowScene?.screen.scale ?? window.traitCollection.displayScale
        let isDark = window.traitCollection.userInterfaceStyle == .dark
        func makeComponents(_ color: UIColor) -> SIMD3<Float> {
            var red: CGFloat = 0, green: CGFloat = 0, blue: CGFloat = 0, alpha: CGFloat = 0
            color.resolvedColor(with: window.traitCollection).getRed(&red, green: &green, blue: &blue, alpha: &alpha)
            return SIMD3(Float(red), Float(green), Float(blue))
        }
        // As the overlay cuts them, without the drifting lights at the bottom
        let depth = ceil(max(32, cornerRadius - max(0, cornerRadius - 32) * 0.7071)) + 2
        let frames = [
            CGRect(x: 0, y: 0, width: size.width, height: depth),
            CGRect(x: size.width - depth, y: depth, width: depth, height: size.height - depth * 2),
            CGRect(x: 0, y: size.height - depth, width: size.width, height: depth),
            CGRect(x: 0, y: depth, width: depth, height: size.height - depth * 2),
        ].filter { $0.width > 0 && $0.height > 0 }
        var textures: [(CGRect, MTLTexture)] = []
        for frame in frames {
            let width = Int(ceil(frame.width * scale))
            let height = Int(ceil(frame.height * scale))
            let descriptor = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .bgra8Unorm, width: width, height: height,
                                                                      mipmapped: false)
            descriptor.usage = [.renderTarget, .shaderRead]
            descriptor.storageMode = .shared
            guard let texture = device.makeTexture(descriptor: descriptor) else { continue }
            let pass = MTLRenderPassDescriptor()
            pass.colorAttachments[0].texture = texture
            pass.colorAttachments[0].loadAction = .clear
            pass.colorAttachments[0].storeAction = .store
            pass.colorAttachments[0].clearColor = MTLClearColorMake(0, 0, 0, 0)
            guard let encoder = command.makeRenderCommandEncoder(descriptor: pass) else { continue }
            var uniforms = AgentEdgeGlowUniforms(
                frame: SIMD4(Float(size.width), Float(size.height), Float(frame.minX), Float(frame.minY)),
                parameters: SIMD4(Float(scale), Float(cornerRadius), 0, 1),
                appearance: SIMD4(isDark ? 1 : 0, 0, 0, boost),
                blue: SIMD4(makeComponents(colors.0), 0),
                purple: SIMD4(makeComponents(colors.1), 1)
            )
            encoder.setRenderPipelineState(pipeline)
            encoder.setFragmentBytes(&uniforms, length: MemoryLayout<AgentEdgeGlowUniforms>.stride, index: 0)
            encoder.drawPrimitives(type: .triangleStrip, vertexStart: 0, vertexCount: 4)
            encoder.endEncoding()
            textures.append((frame, texture))
        }
        command.commit()
        command.waitUntilCompleted()
        return textures.compactMap { frame, texture in
            let bytesPerRow = texture.width * 4
            var bytes = [UInt8](repeating: 0, count: bytesPerRow * texture.height)
            texture.getBytes(&bytes, bytesPerRow: bytesPerRow,
                             from: MTLRegionMake2D(0, 0, texture.width, texture.height), mipmapLevel: 0)
            // The shader's colours come premultiplied, in BGRA
            guard let provider = CGDataProvider(data: Data(bytes) as CFData),
                  let image = CGImage(width: texture.width, height: texture.height, bitsPerComponent: 8, bitsPerPixel: 32,
                                      bytesPerRow: bytesPerRow, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                      bitmapInfo: CGBitmapInfo(rawValue: CGBitmapInfo.byteOrder32Little.rawValue
                                          | CGImageAlphaInfo.premultipliedFirst.rawValue),
                                      provider: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent)
            else { return nil }
            return Strip(frame: frame, image: image)
        }
    }
}

/// Passthrough overlay over a whole window. It renders the glow only into four strips along the edges, the bottom one
/// tall enough for the drifting lights, so the rest of the window is never recomposited because of it.
@MainActor
private final class AgentEdgeGlowOverlayView: UIView {
    private typealias Uniforms = AgentEdgeGlowUniforms

    /// The motion repeats over this period, as in the shader, so the time wraps without a jump
    private static let motionPeriod: CFTimeInterval = 24
    /// The glow comes in slowly and goes a little faster, each eased at both ends
    private static let fadeInDuration: CFTimeInterval = 0.7
    private static let fadeOutDuration: CFTimeInterval = 0.4
    /// The shader draws the edge's light up to 32 pt in from the rounded edge
    private static let glowDepth: CGFloat = 32
    /// The drifting lights reach this far up from the bottom, behind the composer and the bottom bar
    private static let lightsHeight: CGFloat = 150

    private weak var owner: UIView?
    private let strips: [AgentEdgeGlowStripView]
    private lazy var clock = GlassMotionClock(
        frameRateRange: CAFrameRateRange(minimum: 30, maximum: 60, preferred: 60)
    ) { [weak self] _ in self?.tick() }
    private var startTime = CACurrentMediaTime()
    private var fadeStart: CFTimeInterval = 0
    private var fadeFrom: Float = 0
    private var fadeTarget: Float = 0
    /// `hide` asked the glow to leave
    private var isHiding = false
    private var cornerRadius: CGFloat = 0
    private let inFlight = DispatchSemaphore(value: 2)
    /// Kept from the app's notifications rather than read from its state, which is still the background's as the app
    /// is about to enter the foreground
    private var isInBackground = UIApplication.shared.applicationState == .background

    var isAnimating: Bool {
        superview != nil && clock.isRunning
    }

    init(owner: UIView) {
        self.owner = owner
        strips = (0..<4).map { _ in AgentEdgeGlowStripView() }
        super.init(frame: .zero)
        isUserInteractionEnabled = false
        isAccessibilityElement = false
        accessibilityElementsHidden = true
        backgroundColor = .clear
        for strip in strips {
            addSubview(strip)
        }
        NotificationCenter.default.addObserver(self, selector: #selector(handleDidEnterBackground), name: UIApplication.didEnterBackgroundNotification, object: nil)
        // The glow resumes once the app is active again, from where its time and its fade stand by then: still glowing,
        // or gone if the Agent stopped thinking meanwhile
        NotificationCenter.default.addObserver(self, selector: #selector(handleDidBecomeActive), name: UIApplication.didBecomeActiveNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(handlePlaybackChange), name: UIAccessibility.reduceMotionStatusDidChangeNotification, object: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        nil
    }

    func updateFrame() {
        guard let owner, let window = owner.window else { return }
        let pane = owner.convert(owner.bounds, to: window).intersection(window.bounds)
        guard !pane.isEmpty else { return }
        let windowFrame = abs(pane.width - window.bounds.width) < 1 ? window.bounds : pane
        let nextFrame = owner.convert(windowFrame, from: window)
        if frame != nextFrame {
            frame = nextFrame
            setNeedsLayout()
            layoutIfNeeded()
        }
    }

    /// Fades in from the current opacity. A glow that comes anew starts at a random point of its motion, so that the
    /// lights are never where they were the last time; one that comes back while it still fades out goes on.
    func show() {
        let now = CACurrentMediaTime()
        if getOpacity(at: now) <= 0 {
            startTime = now - .random(in: 0..<Self.motionPeriod)
        }
        fade(to: 1)
    }

    /// Fades out from the current opacity and leaves the window
    func hide() {
        fade(to: 0)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let fillsWindow = window.map { abs(frame.width - $0.bounds.width) < 1 } ?? false
        cornerRadius = fillsWindow ? window.map { AgentDisplayCornerRadius.getRadius(for: $0) } ?? 0 : 20
        // Deep enough that the strips cover the band also where it curves in along a rounded corner: the band's
        // inner edge is a quarter circle of radius `cornerRadius - glowDepth`, reaching furthest on the diagonal
        let innerRadius: CGFloat = max(0, cornerRadius - Self.glowDepth)
        let cornerDepth: CGFloat = cornerRadius - innerRadius * 0.7071
        let depth: CGFloat = ceil(max(Self.glowDepth, cornerDepth)) + 2
        let bottomDepth = min(max(depth, Self.lightsHeight), bounds.height / 2)
        let width = bounds.width
        let height = bounds.height
        let sideHeight = max(0, height - depth - bottomDepth)
        let frames = [
            CGRect(x: 0, y: 0, width: width, height: min(depth, height)),
            CGRect(x: max(0, width - depth), y: depth, width: min(depth, width), height: sideHeight),
            CGRect(x: 0, y: max(0, height - bottomDepth), width: width, height: min(bottomDepth, height)),
            CGRect(x: 0, y: depth, width: min(depth, width), height: sideHeight),
        ]
        let scale = min(2, window?.screen.scale ?? traitCollection.displayScale)
        for (strip, frame) in zip(strips, frames) {
            strip.frame = frame
            strip.metalLayer?.contentsScale = scale
            strip.metalLayer?.drawableSize = CGSize(
                width: max(1, ceil(frame.width * scale)),
                height: max(1, ceil(frame.height * scale))
            )
        }
        if !clock.isRunning { render() }
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        handlePlaybackChange()
    }

    private func fade(to target: Float) {
        isHiding = target == 0
        let now = CACurrentMediaTime()
        fadeFrom = getOpacity(at: now)
        fadeTarget = target
        fadeStart = now
        if target == 0 && fadeFrom <= 0 {
            finishHiding()
            return
        }
        handlePlaybackChange()
    }

    private func finishHiding() {
        clock.stop()
        removeFromSuperview()
    }

    /// Leaves the window without a fade
    func removeAtOnce() {
        fadeFrom = 0
        fadeTarget = 0
        finishHiding()
    }

    /// Fade at a constant rate, so reversing it midway takes only as long as the distance back
    private func getOpacity(at time: CFTimeInterval) -> Float {
        let distance = abs(fadeTarget - fadeFrom)
        guard distance > 0 else { return fadeTarget }
        let duration = fadeTarget > fadeFrom ? Self.fadeInDuration : Self.fadeOutDuration
        let progress = Float(max(0, time - fadeStart) / duration) / distance
        return fadeFrom + (fadeTarget - fadeFrom) * min(1, progress)
    }

    /// The opacity drawn: the fade eased at both ends, so the glow neither pops in nor cuts off
    private func getShownOpacity(at time: CFTimeInterval) -> Float {
        let value = min(1, max(0, getOpacity(at: time)))
        return value * value * (3 - 2 * value)
    }

    @objc private func handleDidEnterBackground() {
        isInBackground = true
        handlePlaybackChange()
    }

    @objc private func handleDidBecomeActive() {
        isInBackground = false
        handlePlaybackChange()
    }

    @objc private func handlePlaybackChange() {
        guard window != nil else {
            clock.stop()
            return
        }
        let currentOpacity = getOpacity(at: CACurrentMediaTime())
        // A fade out that ran its time without frames, as in the background, ends here: its last frame would otherwise
        // stay on screen
        if isHiding, currentOpacity <= 0 {
            finishHiding()
            return
        }
        let isVisible = fadeTarget > 0 || currentOpacity > 0
        let isFading = currentOpacity != fadeTarget
        // With Reduce Motion the lights stand still, so frames are only needed while the glow fades
        let shouldRun = isVisible && !isInBackground && (isFading || !UIAccessibility.isReduceMotionEnabled)
        if shouldRun {
            clock.start()
        } else {
            clock.pause()
            if isVisible { render() }
        }
    }

    private func tick() {
        updateFrame()
        let currentOpacity = getOpacity(at: CACurrentMediaTime())
        render()
        guard currentOpacity == fadeTarget else { return }
        if fadeTarget == 0 {
            finishHiding()
        } else if UIAccessibility.isReduceMotionEnabled {
            // The still glow keeps its last frame without further frames
            handlePlaybackChange()
        }
    }

    private func render() {
        // Work submitted to the GPU from the background is rejected
        guard window != nil, UIApplication.shared.applicationState != .background,
              let pipeline = AgentEdgeGlowResources.pipeline, let queue = AgentEdgeGlowResources.queue,
              bounds.width > 0, bounds.height > 0,
              inFlight.wait(timeout: .now()) == .success else { return }
        guard let command = queue.makeCommandBuffer() else {
            inFlight.signal()
            return
        }
        let now = CACurrentMediaTime()
        let currentOpacity = getShownOpacity(at: now)
        let time = UIAccessibility.isReduceMotionEnabled
            ? 0
            : (now - startTime).truncatingRemainder(dividingBy: Self.motionPeriod)
        let style = owner?.traitCollection.userInterfaceStyle ?? traitCollection.userInterfaceStyle
        let isDark = style == .dark
        let blue = isDark ? AgentGlowPalette.deepBlue : AgentGlowPalette.brightBlue
        let purple = isDark ? AgentGlowPalette.deepViolet : AgentGlowPalette.brightViolet
        for strip in strips {
            guard let metalLayer = strip.metalLayer, strip.bounds.width > 0, strip.bounds.height > 0,
                  let drawable = metalLayer.nextDrawable() else { continue }
            let pass = MTLRenderPassDescriptor()
            pass.colorAttachments[0].texture = drawable.texture
            pass.colorAttachments[0].loadAction = .clear
            pass.colorAttachments[0].storeAction = .store
            pass.colorAttachments[0].clearColor = MTLClearColorMake(0, 0, 0, 0)
            guard let encoder = command.makeRenderCommandEncoder(descriptor: pass) else { continue }
            var uniforms = Uniforms(
                frame: SIMD4(
                    Float(bounds.width),
                    Float(bounds.height),
                    Float(strip.frame.minX),
                    Float(strip.frame.minY)
                ),
                parameters: SIMD4(
                    Float(drawable.texture.width) / Float(strip.bounds.width),
                    Float(cornerRadius),
                    Float(time),
                    currentOpacity
                ),
                appearance: SIMD4(isDark ? 1 : 0, 0, Float(Self.lightsHeight), 0),
                blue: SIMD4(blue, 1),
                purple: SIMD4(purple, 1)
            )
            encoder.setRenderPipelineState(pipeline)
            encoder.setFragmentBytes(&uniforms, length: MemoryLayout<Uniforms>.stride, index: 0)
            encoder.drawPrimitives(type: .triangleStrip, vertexStart: 0, vertexCount: 4)
            encoder.endEncoding()
            command.present(drawable)
        }
        command.addCompletedHandler { [inFlight] _ in inFlight.signal() }
        command.commit()
    }
}

/// One edge strip of the overlay, backed by its own Metal layer
private final class AgentEdgeGlowStripView: UIView {
    override class var layerClass: AnyClass { CAMetalLayer.self }

    var metalLayer: CAMetalLayer? { layer as? CAMetalLayer }

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        isOpaque = false
        backgroundColor = .clear
        if let metalLayer {
            metalLayer.device = AgentEdgeGlowResources.device
            metalLayer.pixelFormat = .bgra8Unorm
            metalLayer.framebufferOnly = true
            metalLayer.isOpaque = false
            // The colours are sRGB, as measured from the reference
            metalLayer.colorspace = CGColorSpace(name: CGColorSpace.sRGB)
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }
}
