//
//  TokenChartCell.swift
//
//  Created by Sina on 10/28/25.
//

import GraphKit
import UIKit
import UIActivityList
import UIComponents
import WalletCore
import WalletContext

private let BANNERS_SPACING: CGFloat = 16

final class TokenChartCell: FirstRowCell {

    override init(frame: CGRect) {
        super.init(frame: frame)
        setupViews()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    /// The banners of the token's long operations, above the chart
    private let banners = OperationBannerStackView()
    private var bannersData: [OperationDisplayData] = []
    private lazy var chartContainerView: TokenExpandableChartView? = nil
    private var chartTopConstraint: NSLayoutConstraint?
    var rangeInteractionBlockingGestureRecognizer: UIGestureRecognizer? {
        chartContainerView?.rangeInteractionBlockingGestureRecognizer
    }

    private func setupViews() {
        backgroundColor = .clear
        contentView.backgroundColor = .clear
        banners.translatesAutoresizingMaskIntoConstraints = false
        contentView.addSubview(banners)
        NSLayoutConstraint.activate([
            banners.topAnchor.constraint(equalTo: contentView.topAnchor),
            banners.leadingAnchor.constraint(equalTo: contentView.leadingAnchor),
            banners.trailingAnchor.constraint(equalTo: contentView.trailingAnchor),
        ])
    }

    func setup(onHeightChange: @escaping () -> Void) {
        guard chartContainerView == nil else {
            return
        }
        chartContainerView = TokenExpandableChartView(onHeightChange: onHeightChange)
        contentView.addSubview(chartContainerView!)
        NSLayoutConstraint.activate([
            chartContainerView!.leadingAnchor.constraint(equalTo: contentView.leadingAnchor),
            chartContainerView!.trailingAnchor.constraint(equalTo: contentView.trailingAnchor),
        ])
        updateChartTop()
    }

    func configure(token: ApiToken,
                   showsTokenIcon: Bool = false,
                   historyData: [[Double]]?,
                   backfill: ApiPriceHistoryBackfill?,
                   isHistoryRestored: Bool,
                   historyLoadingState: TokenHistoryLoadingState,
                   onPeriodChange: @escaping (ApiPriceHistoryPeriod) -> Void,
                   onAnalyze: (() -> Void)?) {
        chartContainerView?.configure(token: token,
                                      showsTokenIcon: showsTokenIcon,
                                      historyData: historyData,
                                      backfill: backfill,
                                      isHistoryRestored: isHistoryRestored,
                                      historyLoadingState: historyLoadingState,
                                      onPeriodChange: onPeriodChange,
                                      onAnalyze: onAnalyze)
    }

    func setActivityMarkers(_ markers: [CompactLineChartMarker]) {
        chartContainerView?.setAnnotations(markers: markers, levels: [])
    }

    /// Returns whether the cell takes another height, which its section's layout then has to follow
    @discardableResult
    func configure(banners data: [OperationDisplayData]) -> Bool {
        guard data != bannersData else { return false }
        bannersData = data
        let width = contentView.bounds.width
        let previousHeight = measureBannersHeight(width: width)
        banners.configure(data)
        updateChartTop()
        return measureBannersHeight(width: width) != previousHeight
    }

    /// The banners take as many lines as the width leaves them, as long titles in Russian do on a narrow screen
    override func preferredLayoutAttributesFitting(_ layoutAttributes: UICollectionViewLayoutAttributes) -> UICollectionViewLayoutAttributes {
        guard let chartContainerView else { return super.preferredLayoutAttributesFitting(layoutAttributes) }
        let attributes = layoutAttributes.copy() as! UICollectionViewLayoutAttributes
        attributes.size.height = measureBannersHeight(width: attributes.size.width) + chartContainerView.height
        return attributes
    }

    private func updateChartTop() {
        guard let chartContainerView else { return }
        chartTopConstraint?.isActive = false
        chartTopConstraint = banners.isHidden
            ? chartContainerView.topAnchor.constraint(equalTo: contentView.topAnchor)
            : chartContainerView.topAnchor.constraint(equalTo: banners.bottomAnchor, constant: BANNERS_SPACING)
        chartTopConstraint?.isActive = true
    }

    /// With the space under them
    private func measureBannersHeight(width: CGFloat) -> CGFloat {
        guard !banners.isHidden, width > 0 else { return 0 }
        let size = banners.systemLayoutSizeFitting(
            CGSize(width: width, height: UIView.layoutFittingCompressedSize.height),
            withHorizontalFittingPriority: .required,
            verticalFittingPriority: .fittingSizeLevel
        )
        return ceil(size.height) + BANNERS_SPACING
    }
}
