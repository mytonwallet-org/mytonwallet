
import SwiftUI
import UIKit
import WalletContext

public struct SegmentedControlItem: Identifiable, Equatable, Hashable, Sendable {
    
    public let id: String
    var title: String
    var contextMenuProvider: SegmentedControlContextMenuProvider?
    var hidesMenuIcon: Bool
    var isDeletable: Bool
    var accessibilityIdentifier: String?
    /// The title's color while selected, in place of the model's primary color
    var selectedColor: UIColor?
    public let viewController: WSegmentedControllerContent
        
    public init(
        id: String,
        title: String,
        contextMenuProvider: SegmentedControlContextMenuProvider? = nil,
        hidesMenuIcon: Bool = false,
        isDeletable: Bool = true,
        accessibilityIdentifier: String? = nil,
        selectedColor: UIColor? = nil,
        viewController: WSegmentedControllerContent
    ) {
        self.id = id
        self.title = title
        self.contextMenuProvider = contextMenuProvider
        self.hidesMenuIcon = hidesMenuIcon
        self.isDeletable = isDeletable
        self.accessibilityIdentifier = accessibilityIdentifier
        self.selectedColor = selectedColor
        self.viewController = viewController
    }
    
    public static func ==(lhs: SegmentedControlItem, rhs: SegmentedControlItem) -> Bool {
        lhs.id == rhs.id
            && lhs.title == rhs.title
            && lhs.selectedColor == rhs.selectedColor
    }
    
    public func hash(into hasher: inout Hasher) {
        hasher.combine(id)
        hasher.combine(title)
    }
    
    var shouldShowMenuIconWhenActive: Bool {
        contextMenuProvider != nil && !hidesMenuIcon
    }
    
    var canHaveAccessoryView: Bool {
        shouldShowMenuIconWhenActive
    }
}
