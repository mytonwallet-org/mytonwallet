import Foundation

public enum ToastIcon: Equatable {
    case animatedCopy
    /// The bundle's `<name>.tgs`, drawn in a square of `size` centred where the icon goes, playing once as the copy
    /// animation does and resting on its last frame
    case animation(name: String, size: CGFloat)
    case symbolImage(String)
    /// A check on a green circle, or a cross on a red one, as how an operation ended
    case outcome(isSuccess: Bool)
    case networkImage(URL)
}

/// A toast as Telegram's undo overlay: dark glass 12 pt from the screen's edges with 14 pt white text on up to two
/// lines. It fades in as it grows from 96% on a spring, and fades out as it shrinks back.
public struct ToastConfig {
    /// What the toast is about, for toasts that can read alike and open different things
    public var id: String?
    public var icon: ToastIcon?
    public var message: String
    public var duration: Double
    public var actionTitle: String?
    public var action: (() -> ())?
    /// A tap opens the details of what the toast tells, such as how an operation ended: a chevron ends it, and a light
    /// sweeps across it as it comes
    public var opensDetails: Bool

    public init(id: String? = nil, icon: ToastIcon? = nil, message: String, duration: Double? = nil, actionTitle: String? = nil,
                opensDetails: Bool = false, action: (() -> ())? = nil) {
        self.id = id
        self.icon = icon
        self.message = message
        self.duration = duration ?? 3.0
        self.actionTitle = actionTitle
        self.opensDetails = opensDetails
        self.action = action
    }
}
