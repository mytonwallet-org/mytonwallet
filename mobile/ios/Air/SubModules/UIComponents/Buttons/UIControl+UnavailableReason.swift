import UIKit
import WalletCore

extension UIControl {
    /// While the control is disabled, a tap on it shows `reason` in a toast and VoiceOver reads it as the hint. The control
    /// keeps its disabled look, and once enabled it acts as usual. Call it once the control is in its superview.
    public func setUnavailableReason(_ reason: String?) {
        accessibilityHint = reason
        let cover = superview?.subviews.lazy.compactMap { $0 as? UnavailableReasonCover }.first { $0.control === self }
            ?? reason.flatMap { _ in UnavailableReasonCover(covering: self) }
        cover?.reason = reason
    }
}

/// A disabled control lets taps through to whatever is behind it, so a view over it takes them instead
private final class UnavailableReasonCover: UIView {
    weak var control: UIControl?
    var reason: String?

    init?(covering control: UIControl) {
        guard let superview = control.superview else { return nil }
        self.control = control
        super.init(frame: .zero)
        isAccessibilityElement = false
        translatesAutoresizingMaskIntoConstraints = false
        superview.insertSubview(self, aboveSubview: control)
        NSLayoutConstraint.activate([
            leadingAnchor.constraint(equalTo: control.leadingAnchor),
            trailingAnchor.constraint(equalTo: control.trailingAnchor),
            topAnchor.constraint(equalTo: control.topAnchor),
            bottomAnchor.constraint(equalTo: control.bottomAnchor),
        ])
        addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(showReason)))
    }
    @available(*, unavailable) required init?(coder: NSCoder) { nil }

    /// An enabled or hidden control takes its own touches
    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        guard reason != nil, let control, !control.isEnabled, !control.isHidden else { return false }
        return super.point(inside: point, with: event)
    }

    @objc private func showReason() {
        guard let reason else { return }
        AppActions.showToast(message: reason)
    }
}
