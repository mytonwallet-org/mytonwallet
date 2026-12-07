import UIKit
import WalletContext

public class WChartSegmentedControl: UISegmentedControl {
    
    private var isFirstRender = true
    private var backgroundLayer: CALayer?

    /// Lets the pan of a scroll view holding the control begin on a drag that goes more up or down than sideways, while
    /// a sideways one slides the selection. UIKit's default keeps every drag that starts on a segmented control on it.
    public override func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        if let pan = gestureRecognizer as? UIPanGestureRecognizer, pan.view is UIScrollView {
            let translation = pan.translation(in: self)
            if abs(translation.y) > abs(translation.x) { return true }
        }
        return super.gestureRecognizerShouldBegin(gestureRecognizer)
    }

    public override func layoutSubviews(){
        super.layoutSubviews()
                
        if #available(iOS 26, *) {
           if isFirstRender {
               for subview in subviews {
                   if subview is UIImageView {
                       subview.isHidden = true                       
                   }
               }
               isFirstRender = false
           }
        } else {            
            let imageViews = subviews.compactMap { $0 as? UIImageView }.prefix(numberOfSegments)
            imageViews.forEach { $0.isHidden = true }            

            if let selectorImageView {
                let inset: CGFloat = 5
                selectorImageView.bounds = selectorImageView.bounds.insetBy(dx: inset, dy: inset)
                selectorImageView.image = nil
                selectorImageView.layer.cornerRadius = selectorImageView.bounds.height / 2
                selectorImageView.layer.masksToBounds = true
                selectorImageView.layer.removeAnimation(forKey: "SelectionBounds")
                selectorImageView.isHidden = false
            }

            // Recreate every time since it may be unpredictably covered by other subviews
            backgroundLayer?.removeFromSuperlayer()
            let l = CALayer()
            l.frame = bounds
            layer.insertSublayer(l, at: 0)
            backgroundLayer = l
        }
        
        layer.cornerRadius = bounds.height / 2
        updateTheme()
    }
        
    private func updateTheme() {
        if #available(iOS 26, *) {
            selectedSegmentTintColor = UIColor.air.groupedItem
            backgroundColor = UIColor.air.headerBackground
        } else {
            backgroundLayer?.backgroundColor = UIColor.air.headerBackground.resolvedColor(with: traitCollection).cgColor
            selectorImageView?.layer.backgroundColor  = UIColor.air.groupedItem.resolvedColor(with: traitCollection).cgColor
        }
    }
    
    private var selectorImageView: UIImageView? {
        let selectorIndex = numberOfSegments
        guard subviews.indices.contains(selectorIndex), let imageView = subviews[selectorIndex] as? UIImageView else {
            return nil
        }
        return imageView
    }
}
