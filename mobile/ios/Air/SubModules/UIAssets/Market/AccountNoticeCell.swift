import UIComponents
import UIKit

final class AccountNoticeCell: UICollectionViewCell {
    private let notice = NativeTradeNoticeView(frame: .zero)

    override init(frame: CGRect) {
        super.init(frame: frame)
        contentView.addStretchedToBounds(subview: notice)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { nil }

    func configure(message: String, actionTitle: String? = nil, onAction: (() -> Void)? = nil) {
        notice.onAction = onAction
        notice.update(.init(title: "", message: message, isInformational: true, actionTitle: actionTitle), animated: false)
    }

    override func preferredLayoutAttributesFitting(_ layoutAttributes: UICollectionViewLayoutAttributes) -> UICollectionViewLayoutAttributes {
        let attributes = layoutAttributes.copy() as! UICollectionViewLayoutAttributes
        attributes.size.height = notice.sizeThatFits(CGSize(width: attributes.size.width, height: .greatestFiniteMagnitude)).height
        return attributes
    }
}
