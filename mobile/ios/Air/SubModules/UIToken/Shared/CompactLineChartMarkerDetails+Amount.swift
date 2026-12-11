import Foundation
import GraphKit
import UIKit
import WalletContext

extension CompactLineChartMarkerDetails {
    init(timestamp: TimeInterval, title: String, amount: String, amountColor: UIColor, isAmountHidden: Bool) {
        self.init(
            time: MwChartDateFormatter.portfolioChart.singleDateString(
                from: Date(timeIntervalSince1970: timestamp), includesTime: true
            ),
            title: title,
            value: isAmountHidden ? "***" : amount,
            valueColor: isAmountHidden ? .air.secondaryLabel : amountColor
        )
    }
}
