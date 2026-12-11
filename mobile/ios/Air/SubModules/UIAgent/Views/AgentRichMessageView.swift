import UIKit
import UIComponents

private enum AgentRichMessageMetrics {
    static let blockSpacing: CGFloat = 8
    static let captionSpacing: CGFloat = 6
    static let cellHorizontalPadding: CGFloat = 10
    static let cellVerticalPadding: CGFloat = 8
    static let minimumColumnWidth: CGFloat = 72
    static let maximumColumnWidth: CGFloat = 220
    static let minimumRowHeight: CGFloat = 36
    static let tableCornerRadius: CGFloat = 8
    static let tableBorderWidth: CGFloat = 1
    static let maximumRenderedRows = 200
    static let maximumRenderedCells = 1_000
    /// A streamed table's height follows its rows as they come in as an answer's text grows
    static let revealHeightSmoothingTau: TimeInterval = 0.14
    static let revealHeightFrameDtCap: TimeInterval = 0.05
    static let revealHeightSettleThreshold: CGFloat = 0.5
}

enum AgentMessageTableRenderer {
    static func limitedForRendering(_ table: AgentMessageTable) -> AgentMessageTable {
        var retainedRows: [[AgentMessageTableCell]] = []
        var remainingCells = AgentRichMessageMetrics.maximumRenderedCells

        for row in table.rows.prefix(AgentRichMessageMetrics.maximumRenderedRows) {
            guard remainingCells > 0 else { break }
            let retainedRow = Array(row.prefix(remainingCells))
            retainedRows.append(retainedRow)
            remainingCells -= retainedRow.count
        }

        let isTruncated = retainedRows.count < table.rows.count
            || retainedRows.indices.contains(where: { retainedRows[$0].count < table.rows[$0].count })
        guard isTruncated else { return table }

        let clampedRows = retainedRows.enumerated().map { rowIndex, row in
            row.map { cell in
                AgentMessageTableCell(
                    text: cell.text,
                    isHeader: cell.isHeader,
                    isPlainText: cell.isPlainText,
                    alignment: cell.alignment,
                    verticalAlignment: cell.verticalAlignment,
                    columnSpan: cell.columnSpan,
                    rowSpan: min(cell.rowSpan, retainedRows.count - rowIndex)
                )
            }
        }
        let retainedTable = AgentMessageTable(
            rows: clampedRows,
            title: table.title,
            isBordered: table.isBordered,
            isStriped: table.isStriped
        )
        let columnCount = max(AgentMessageBlockParser.resolveGrid(retainedTable).columnCount, 1)
        let truncationRow = [
            AgentMessageTableCell(
                text: "…",
                alignment: .center,
                columnSpan: columnCount
            ),
        ]
        return AgentMessageTable(
            rows: clampedRows + [truncationRow],
            title: table.title,
            isBordered: table.isBordered,
            isStriped: table.isStriped
        )
    }
}

@MainActor
final class AgentRichMessageView: UIStackView {
    private(set) var displayText = ""
    /// How far past the text's sides a table wider than the text scrolls, to the screen's edges for an answer without
    /// a bubble; it starts and ends lined up with the text. Takes effect at the next `configure`.
    var tableSideBleed: CGFloat = 0
    /// A table's height changed as the rows of a streamed table came in
    var onPreferredHeightChanged: (() -> Void)?

    override init(frame: CGRect) {
        super.init(frame: frame)
        axis = .vertical
        alignment = .fill
        spacing = AgentRichMessageMetrics.blockSpacing
    }

    @available(*, unavailable)
    required init(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    func hitTestTableSideBleed(at point: CGPoint, with event: UIEvent?) -> UIView? {
        guard tableSideBleed > 0, !isHidden, !bounds.contains(point),
              bounds.insetBy(dx: -tableSideBleed, dy: 0).contains(point) else { return nil }
        for case let block as AgentTableBlockView in arrangedSubviews where block.scrollView.alwaysBounceHorizontal {
            let scrollView = block.scrollView
            if let hit = scrollView.hitTest(convert(point, to: scrollView), with: event) {
                return hit
            }
        }
        return nil
    }

    func configure(
        source: String,
        textColor: UIColor,
        maximumContentWidth: CGFloat,
        detectsLinks: Bool,
        markdownProfile: AgentMessageMarkdownProfile,
        onURLTap: ((URL) -> Void)?
    ) {
        configure(
            blocks: AgentMessageBlockParser.parse(source),
            textColor: textColor,
            maximumContentWidth: maximumContentWidth,
            detectsLinks: detectsLinks,
            markdownProfile: markdownProfile,
            onURLTap: onURLTap
        )
    }

    /// `isStreaming`: the answer is still arriving, at the end of its last block, where a marker not yet closed waits
    /// for its text rather than showing. `revealsTableText`: the tables are a streamed answer's, whose text new to them
    /// comes in as the answer's text does while the view is on screen.
    func configure(
        blocks: [AgentMessageBlock],
        textColor: UIColor,
        maximumContentWidth: CGFloat,
        detectsLinks: Bool,
        markdownProfile: AgentMessageMarkdownProfile,
        baseFont: UIFont = AgentMessageTextRenderer.baseFont,
        isStreaming: Bool = false,
        reusingTables: Bool = false,
        revealsTableText: Bool = false,
        onURLTap: ((URL) -> Void)?
    ) {
        let previousViews = arrangedSubviews
        displayText = blocks.map { block in
            switch block {
            case .text(let text):
                return AgentTextLinks.copyText(text)
            case .table(let table):
                return ([table.title] + table.rows.flatMap { $0.map(\.text) })
                    .compactMap { $0 }
                    .joined(separator: "\n")
            case .code(let code):
                return code.text
            }
        }.joined(separator: "\n")

        for (index, block) in blocks.enumerated() {
            let previous = index < previousViews.count ? previousViews[index] : nil
            let view: UIView
            switch block {
            case .text(let text):
                view = makeTextView(
                    text: text,
                    textColor: textColor,
                    detectsLinks: detectsLinks,
                    markdownProfile: markdownProfile,
                    baseFont: baseFont,
                    isArriving: isStreaming && index == blocks.count - 1,
                    onURLTap: onURLTap
                )
            case .table(let table):
                let tableView: AgentTableBlockView
                if reusingTables, let existing = previous as? AgentTableBlockView,
                   existing.scrollView.sideBleed == tableSideBleed {
                    tableView = existing
                } else {
                    tableView = AgentTableBlockView()
                }
                tableView.scrollView.onShownHeightChanged = { [weak self] in self?.onPreferredHeightChanged?() }
                tableView.configure(
                    table: table,
                    textColor: textColor,
                    maximumContentWidth: maximumContentWidth,
                    sideBleed: tableSideBleed,
                    detectsLinks: detectsLinks,
                    markdownProfile: markdownProfile,
                    baseFont: baseFont,
                    revealsNewText: revealsTableText && window != nil,
                    onURLTap: onURLTap
                )
                view = tableView
            case .code(let code):
                let codeView = AgentCodeBlockView()
                codeView.configure(code: code, baseFont: baseFont)
                codeView.onCopy = { AgentClipboard.copy(code.text) }
                // A code block spans the text's full width, whatever its lines' lengths
                let fullWidth = codeView.widthAnchor.constraint(equalToConstant: maximumContentWidth)
                fullWidth.priority = .defaultHigh
                fullWidth.isActive = true
                view = codeView
            }
            guard view !== previous else { continue }
            previous?.removeFromSuperview()
            insertArrangedSubview(view, at: index)
            view.widthAnchor.constraint(lessThanOrEqualToConstant: maximumContentWidth).isActive = true
        }
        previousViews.dropFirst(blocks.count).forEach { $0.removeFromSuperview() }
    }

    private func makeTextView(
        text: String,
        textColor: UIColor,
        detectsLinks: Bool,
        markdownProfile: AgentMessageMarkdownProfile,
        baseFont: UIFont,
        isArriving: Bool,
        onURLTap: ((URL) -> Void)?
    ) -> AgentRichTextView {
        let textView = AgentRichTextView()
        textView.configure(
            text: text,
            textColor: textColor,
            detectsLinks: detectsLinks,
            markdownProfile: markdownProfile,
            baseFont: baseFont,
            isArriving: isArriving,
            onURLTap: onURLTap
        )
        return textView
    }
}

@MainActor
private final class AgentRichTextView: UITextView, UITextViewDelegate {
    private var onURLTap: ((URL) -> Void)?
    private var linkMenu: AgentLinkMenu?

    override var canBecomeFirstResponder: Bool { false }

    override var selectedTextRange: UITextRange? {
        get { nil }
        set { }
    }

    override init(frame: CGRect, textContainer: NSTextContainer?) {
        super.init(frame: frame, textContainer: textContainer)
        backgroundColor = .clear
        isEditable = false
        isScrollEnabled = false
        dataDetectorTypes = []
        textContainerInset = .zero
        self.textContainer.lineFragmentPadding = 0
        self.textContainer.maximumNumberOfLines = 0
        self.textContainer.lineBreakMode = .byWordWrapping
        textDragInteraction?.isEnabled = false
        delegate = self
        linkMenu = AgentLinkMenu(source: self, linkAt: { [weak self] point in
            self?.linkValue(at: point) as? URL
        }, open: { [weak self] url in self?.onURLTap?(url) })
        linkTextAttributes = AgentMessageTextRenderer.linkTextAttributes(color: tintColor)
        setContentCompressionResistancePriority(UILayoutPriority(999), for: .vertical)
        setContentHuggingPriority(UILayoutPriority(999), for: .vertical)
        setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    func configure(
        text: String,
        textColor: UIColor,
        detectsLinks: Bool,
        markdownProfile: AgentMessageMarkdownProfile,
        rendersMarkdown: Bool = true,
        baseFont: UIFont = AgentMessageTextRenderer.baseFont,
        isHeader: Bool = false,
        alignment: AgentMessageTableAlignment = .start,
        isArriving: Bool = false,
        onURLTap: ((URL) -> Void)?
    ) {
        self.onURLTap = onURLTap
        let isInteractive = detectsLinks || AgentTextLinks.containsLinks(text)
        isSelectable = isInteractive
        isUserInteractionEnabled = isInteractive

        let attributedText = NSMutableAttributedString(
            attributedString: AgentMessageTextRenderer.makeAttributedText(
                text,
                textColor: textColor,
                rendersMarkdown: rendersMarkdown,
                detectsLinks: detectsLinks,
                markdownProfile: markdownProfile,
                isStreaming: isArriving,
                baseFont: baseFont,
                linkColor: tintColor
            )
        )
        let fullRange = NSRange(location: 0, length: attributedText.length)
        if isHeader, fullRange.length > 0 {
            // A header is semibold, as Telegram's are, and a face without that weight, as Persian's, takes its bold
            attributedText.enumerateAttribute(.font, in: fullRange) { value, range, _ in
                let font = (value as? UIFont) ?? baseFont
                let traits = font.fontDescriptor.symbolicTraits
                let headerFont: UIFont
                if font.fontName.hasPrefix("."), !traits.contains(.traitMonoSpace) {
                    headerFont = .systemFont(ofSize: font.pointSize, weight: traits.contains(.traitBold) ? .bold : .semibold)
                } else if let descriptor = font.fontDescriptor.withSymbolicTraits(traits.union(.traitBold)) {
                    headerFont = UIFont(descriptor: descriptor, size: font.pointSize)
                } else {
                    return
                }
                attributedText.addAttribute(.font, value: headerFont, range: range)
            }
        }
        if fullRange.length > 0 {
            attributedText.enumerateAttribute(.paragraphStyle, in: fullRange) { value, range, _ in
                let paragraphStyle = ((value as? NSParagraphStyle)?.mutableCopy() as? NSMutableParagraphStyle)
                    ?? NSMutableParagraphStyle()
                paragraphStyle.alignment = alignment.textAlignment
                attributedText.addAttribute(.paragraphStyle, value: paragraphStyle, range: range)
            }
        }
        self.attributedText = attributedText
        accessibilityLabel = attributedText.string
        if isHeader {
            accessibilityTraits.insert(.header)
        } else {
            accessibilityTraits.remove(.header)
        }
    }

    override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
        false
    }

    override func tintColorDidChange() {
        super.tintColorDidChange()
        linkTextAttributes = AgentMessageTextRenderer.linkTextAttributes(color: tintColor)
    }

    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        guard super.point(inside: point, with: event) else { return false }
        return linkValue(at: point) != nil
    }

    func textView(
        _ textView: UITextView,
        shouldInteractWith url: URL,
        in characterRange: NSRange,
        interaction: UITextItemInteraction
    ) -> Bool {
        guard interaction == .invokeDefaultAction else { return false }
        onURLTap?(url)
        return false
    }

    func textView(_ textView: UITextView, shouldInteractWith url: URL, in characterRange: NSRange) -> Bool {
        onURLTap?(url)
        return false
    }

    private func linkValue(at point: CGPoint) -> Any? {
        guard textStorage.length > 0 else { return nil }
        let containerPoint = CGPoint(
            x: point.x - textContainerInset.left,
            y: point.y - textContainerInset.top
        )
        let glyphIndex = layoutManager.glyphIndex(
            for: containerPoint,
            in: textContainer,
            fractionOfDistanceThroughGlyph: nil
        )
        guard glyphIndex < layoutManager.numberOfGlyphs else { return nil }
        let glyphRect = layoutManager.boundingRect(
            forGlyphRange: NSRange(location: glyphIndex, length: 1),
            in: textContainer
        )
        guard glyphRect.contains(containerPoint) else { return nil }
        let characterIndex = layoutManager.characterIndexForGlyph(at: glyphIndex)
        guard characterIndex < textStorage.length else { return nil }
        return textStorage.attribute(.link, at: characterIndex, effectiveRange: nil)
    }
}

private extension AgentMessageTableAlignment {
    var textAlignment: NSTextAlignment {
        switch self {
        case .start: .natural
        case .center: .center
        case .end: .right
        }
    }
}

@MainActor
private final class AgentTableBlockView: UIStackView {
    let scrollView = AgentTableScrollView()

    override init(frame: CGRect) {
        super.init(frame: frame)
        axis = .vertical
        alignment = .fill
        spacing = AgentRichMessageMetrics.captionSpacing
    }

    @available(*, unavailable)
    required init(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    /// `sideBleed`: how far past the stack's sides the table scrolls. `revealsNewText`: text new to a streamed table
    /// on screen comes in as an answer's text does.
    func configure(
        table: AgentMessageTable,
        textColor: UIColor,
        maximumContentWidth: CGFloat,
        sideBleed: CGFloat,
        detectsLinks: Bool,
        markdownProfile: AgentMessageMarkdownProfile,
        baseFont: UIFont,
        revealsNewText: Bool,
        onURLTap: ((URL) -> Void)?
    ) {
        (arrangedSubviews.first as? AgentRichTextView)?.removeFromSuperview()
        if let title = table.title, !title.isEmpty {
            let caption = AgentRichTextView()
            caption.configure(
                text: title,
                textColor: textColor,
                detectsLinks: detectsLinks,
                markdownProfile: markdownProfile,
                baseFont: baseFont,
                isHeader: true,
                onURLTap: onURLTap
            )
            caption.accessibilityTraits.insert(.header)
            insertArrangedSubview(caption, at: 0)
        }

        scrollView.configure(
            table: table,
            textColor: textColor,
            maximumContentWidth: maximumContentWidth,
            detectsLinks: detectsLinks,
            markdownProfile: markdownProfile,
            baseFont: baseFont,
            revealsNewText: revealsNewText,
            onURLTap: onURLTap
        )
        guard scrollView.superview == nil else { return }
        guard sideBleed > 0 else {
            addArrangedSubview(scrollView)
            return
        }
        // The table scrolls in a view reaching `sideBleed` past each side, its ends inset by as much, so it starts
        // and ends lined up with the text
        scrollView.sideBleed = sideBleed
        let row = UIView()
        scrollView.translatesAutoresizingMaskIntoConstraints = false
        row.addSubview(scrollView)
        NSLayoutConstraint.activate([
            scrollView.topAnchor.constraint(equalTo: row.topAnchor),
            scrollView.bottomAnchor.constraint(equalTo: row.bottomAnchor),
            scrollView.leadingAnchor.constraint(equalTo: row.leadingAnchor, constant: -sideBleed),
            scrollView.trailingAnchor.constraint(equalTo: row.trailingAnchor, constant: sideBleed),
        ])
        addArrangedSubview(row)
    }
}

@MainActor
private final class AgentTableScrollView: UIScrollView {
    private let tableView = AgentTableGridView()
    private var maximumContentWidth: CGFloat = 0
    /// The table's height changed as the rows of a streamed table came in
    var onShownHeightChanged: (() -> Void)?
    /// How far the view reaches past the text on each side, which its content is inset by
    var sideBleed: CGFloat = 0 {
        didSet {
            contentInset = UIEdgeInsets(top: 0, left: sideBleed, bottom: 0, right: sideBleed)
            contentOffset.x = -sideBleed
            invalidateIntrinsicContentSize()
        }
    }

    override init(frame: CGRect) {
        super.init(frame: frame)
        showsHorizontalScrollIndicator = false
        showsVerticalScrollIndicator = false
        alwaysBounceHorizontal = false
        alwaysBounceVertical = false
        isDirectionalLockEnabled = true
        delaysContentTouches = false
        contentInsetAdjustmentBehavior = .never
        addSubview(tableView)
        setContentCompressionResistancePriority(.defaultHigh, for: .horizontal)
        setContentHuggingPriority(.required, for: .vertical)
        tableView.onShownHeightChanged = { [weak self] in
            guard let self else { return }
            invalidateIntrinsicContentSize()
            setNeedsLayout()
            onShownHeightChanged?()
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    /// The table's width up to the text's, and the room past each side it scrolls into, so a wide table takes the
    /// text's full width rather than its width less that room
    override var intrinsicContentSize: CGSize {
        let tableSize = tableView.intrinsicContentSize
        return CGSize(
            width: min(tableSize.width, maximumContentWidth) + 2 * sideBleed,
            height: tableSize.height
        )
    }

    func configure(
        table: AgentMessageTable,
        textColor: UIColor,
        maximumContentWidth: CGFloat,
        detectsLinks: Bool,
        markdownProfile: AgentMessageMarkdownProfile,
        baseFont: UIFont,
        revealsNewText: Bool,
        onURLTap: ((URL) -> Void)?
    ) {
        self.maximumContentWidth = maximumContentWidth
        tableView.configure(
            table: table,
            textColor: textColor,
            detectsLinks: detectsLinks,
            markdownProfile: markdownProfile,
            baseFont: baseFont,
            revealsNewText: revealsNewText,
            onURLTap: onURLTap
        )
        invalidateIntrinsicContentSize()
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let tableSize = tableView.intrinsicContentSize
        tableView.frame = CGRect(origin: .zero, size: tableSize)
        contentSize = tableSize
        alwaysBounceHorizontal = tableSize.width + 2 * sideBleed > bounds.width + 0.5
    }
}

/// A table's colors over the answer's bubble, as Telegram's incoming tables: the header row darker by black in the light
/// theme and lighter by white in the dark one, and the borders likewise
enum AgentTableColors {
    static let headerFill = UIColor.label.withAlphaComponent(0.05)
    static let border = UIColor.label.withAlphaComponent(0.12)
}

@MainActor
private final class AgentTableGridView: UIView {
    private struct RenderedCell {
        let view: AgentTableCellView
        let placement: AgentPlacedTableCell
    }

    /// What the cells are drawn with, which a cell keeps its view under only while it stays the same
    private struct CellStyle: Equatable {
        let textColor: UIColor
        let detectsLinks: Bool
        let markdownProfile: AgentMessageMarkdownProfile
        let baseFont: UIFont
        let opensLinks: Bool
    }

    /// A cell's place in the grid, which a cell growing as its text streams in keeps
    private struct CellPlace: Hashable {
        let row: Int
        let column: Int
    }

    /// The height shown changed, as the rows of a streamed table come in
    var onShownHeightChanged: (() -> Void)?
    private var renderedCells: [RenderedCell] = []
    private var cellStyle: CellStyle?
    private var tableSize = CGSize(width: 1, height: 1)
    private var rowOrigins: [CGFloat] = []
    private var isBordered = true
    /// Brings a streamed table's characters in at the pace an answer's text comes in
    private var revealPacer: AgentTextRevealController?
    /// The cells whose characters wait to come in, in reading order, each with how many of its characters
    private var revealQueue: [(view: AgentTableCellView, count: Int)] = []
    private var queuedCharacterCount = 0
    private var revealedCharacterCount = 0
    private var revealTickID: UUID?
    /// The rows above the first one none of whose characters has come in, which alone show with their lines
    private var shownRowCount = Int.max
    /// The table shows down to its shown rows, the height following them as they come in
    private var shownHeight: CGFloat = 1
    private var lastHeightTime: CFTimeInterval?

    override init(frame: CGRect) {
        super.init(frame: frame)
        isOpaque = false
        clipsToBounds = true
        contentMode = .redraw
        layer.cornerRadius = AgentRichMessageMetrics.tableCornerRadius
        layer.cornerCurve = .continuous
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    deinit {
        if let revealTickID {
            DispatchQueue.main.async {
                AgentDisplayLinkDriver.shared.remove(revealTickID)
            }
        }
    }

    override var intrinsicContentSize: CGSize { CGSize(width: tableSize.width, height: shownHeight) }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        // A chat out of sight shows its tables whole
        if window == nil {
            completeReveal()
        }
    }

    /// The text comes in as an answer's does only while the app's animations run
    private var canAnimateReveal: Bool {
        UIView.areAnimationsEnabled && !UIAccessibility.isReduceMotionEnabled
    }

    /// A cell at the same place with the same content and style keeps its view, so a table still arriving makes views
    /// for the row arriving alone rather than for every row it shows. With `revealsNewText`, for a streamed table on
    /// screen, text new to the table comes in as an answer's text does, the cell growing with it keeping its view.
    func configure(
        table: AgentMessageTable,
        textColor: UIColor,
        detectsLinks: Bool,
        markdownProfile: AgentMessageMarkdownProfile,
        baseFont: UIFont,
        revealsNewText: Bool,
        onURLTap: ((URL) -> Void)?
    ) {
        if !canAnimateReveal {
            completeReveal()
        }
        let isRevealing = revealsNewText && canAnimateReveal
        let table = AgentMessageTableRenderer.limitedForRendering(table)
        let grid = AgentMessageBlockParser.resolveGrid(table)
        isBordered = table.isBordered
        let style = CellStyle(
            textColor: textColor,
            detectsLinks: detectsLinks,
            markdownProfile: markdownProfile,
            baseFont: baseFont,
            opensLinks: onURLTap != nil
        )
        let isSameStyle = style == cellStyle
        cellStyle = style
        let previousCells = Dictionary(
            renderedCells.map { (CellPlace(row: $0.placement.row, column: $0.placement.column), $0) },
            uniquingKeysWith: { first, _ in first }
        )

        var cells: [RenderedCell] = []
        cells.reserveCapacity(grid.cells.count)
        for placement in grid.cells {
            let previous = previousCells[CellPlace(row: placement.row, column: placement.column)]
            if isSameStyle, let previous, previous.placement == placement {
                cells.append(previous)
                continue
            }
            let isGrowing = isSameStyle && previous.map { Self.isSameShape(placement, $0.placement) } == true
            let cellView = isGrowing ? previous!.view : AgentTableCellView(
                verticalAlignment: placement.cell.verticalAlignment
            )
            let previousText = previous?.view.text
            let previousReveal = isGrowing ? previous!.view.textReveal : nil
            cellView.configure(
                cell: placement.cell,
                textColor: textColor,
                detectsLinks: detectsLinks,
                markdownProfile: markdownProfile,
                baseFont: baseFont,
                onURLTap: onURLTap
            )
            if cellView.superview !== self {
                addSubview(cellView)
            }
            cells.append(RenderedCell(view: cellView, placement: placement))
            guard isRevealing else { continue }
            // A cell takes in the text past what it showed, a cell new to the table all of it
            var keptStartTimes: [CFTimeInterval] = []
            if let previousText {
                guard cellView.text.hasPrefix(previousText) else { continue }
                keptStartTimes = previousReveal?.startTimes
                    ?? Array(repeating: -.infinity, count: previousText.count)
            }
            let addedCount = cellView.beginReveal(keeping: keptStartTimes) - (previousReveal?.waitingCount ?? 0)
            if addedCount > 0 {
                revealQueue.append((cellView, addedCount))
                queuedCharacterCount += addedCount
            }
        }
        let keptViews = Set(cells.map { ObjectIdentifier($0.view) })
        for cell in renderedCells where !keptViews.contains(ObjectIdentifier(cell.view)) {
            cell.view.removeFromSuperview()
        }
        // Characters of cells gone from the table count as come in
        let goneEntries = revealQueue.filter { !keptViews.contains(ObjectIdentifier($0.view)) }
        revealedCharacterCount += goneEntries.reduce(0) { $0 + $1.count }
        revealQueue.removeAll { !keptViews.contains(ObjectIdentifier($0.view)) }
        renderedCells = cells
        applyGridLayout(grid: grid)
        updateReveal(isArriving: revealsNewText)
        setNeedsDisplay()
        invalidateIntrinsicContentSize()
    }

    /// Two placements of a cell alike but for its text
    private static func isSameShape(_ placement: AgentPlacedTableCell, _ other: AgentPlacedTableCell) -> Bool {
        let cell = placement.cell
        let otherCell = other.cell
        return cell.isHeader == otherCell.isHeader && cell.isPlainText == otherCell.isPlainText
            && cell.alignment == otherCell.alignment && cell.verticalAlignment == otherCell.verticalAlignment
            && cell.columnSpan == otherCell.columnSpan && cell.rowSpan == otherCell.rowSpan
    }

    /// Paces the characters waiting to come in, or once the table has stopped arriving lets them catch up, and shows
    /// the rows that have come in
    private func updateReveal(isArriving: Bool) {
        let isRevealInProgress = !revealQueue.isEmpty || renderedCells.contains { $0.view.textReveal != nil }
        guard isRevealInProgress else {
            completeReveal()
            return
        }
        let pacer = revealPacer ?? AgentTextRevealController(initialRevealedCount: 0, initialLength: 0)
        revealPacer = pacer
        if isArriving {
            pacer.observeUpdate(latestLength: queuedCharacterCount, at: CACurrentMediaTime())
        } else {
            pacer.finalize(finalLength: queuedCharacterCount)
        }
        updateShownRows()
        // A table new to the answer starts from its first row, which grows in with its first characters
        let shownRowsHeight = getShownRowsHeight()
        if shownRowsHeight < shownHeight {
            setShownHeight(shownRowsHeight)
        }
        if revealTickID == nil {
            revealTickID = AgentDisplayLinkDriver.shared.add { [weak self] in
                self?.handleRevealTick()
            }
        }
    }

    private func handleRevealTick() {
        guard window != nil, canAnimateReveal else {
            completeReveal()
            return
        }
        let now = CACurrentMediaTime()
        if let revealPacer {
            revealCharacters(revealPacer.tick(now: now).revealedGlyphCount - revealedCharacterCount, at: now)
        }
        var isAnimating = false
        for cell in renderedCells where cell.view.updateReveal(at: now) {
            isAnimating = true
        }
        updateShownRows()
        let isHeightSettled = updateShownHeight(at: now)
        guard revealQueue.isEmpty, !isAnimating, isHeightSettled else { return }
        stopRevealTicks()
        if revealPacer?.isFinalizing == true {
            completeReveal()
        }
    }

    /// Brings in the next `count` waiting characters, in reading order
    private func revealCharacters(_ count: Int, at time: CFTimeInterval) {
        var remaining = count
        while remaining > 0, !revealQueue.isEmpty {
            let entry = revealQueue[0]
            let revealed = min(remaining, entry.count)
            entry.view.textReveal?.reveal(revealed, at: time)
            remaining -= revealed
            revealedCharacterCount += revealed
            if revealed == entry.count {
                revealQueue.removeFirst()
            } else {
                revealQueue[0].count -= revealed
            }
        }
    }

    /// The rows show down to the first one none of whose characters has come in, its lines coming with its first
    private func updateShownRows() {
        var waitingRows = Set<Int>()
        var startedRows = Set<Int>()
        for cell in renderedCells {
            if cell.view.textReveal?.isWaitingWhole == true {
                waitingRows.insert(cell.placement.row)
            } else if !cell.view.text.isEmpty {
                startedRows.insert(cell.placement.row)
            }
        }
        let rowCount = waitingRows.subtracting(startedRows).min() ?? Int.max
        guard rowCount != shownRowCount else { return }
        shownRowCount = rowCount
        setNeedsDisplay()
    }

    private func getShownRowsHeight() -> CGFloat {
        rowOrigins.indices.contains(shownRowCount) ? rowOrigins[shownRowCount] : tableSize.height
    }

    /// Moves the height shown toward the shown rows' as an answer's text grows; `true` once it is there
    private func updateShownHeight(at time: CFTimeInterval) -> Bool {
        let target = getShownRowsHeight()
        guard abs(target - shownHeight) >= AgentRichMessageMetrics.revealHeightSettleThreshold else {
            setShownHeight(target)
            lastHeightTime = nil
            return true
        }
        let elapsed = min(time - (lastHeightTime ?? time), AgentRichMessageMetrics.revealHeightFrameDtCap)
        lastHeightTime = time
        let smoothing = min(1, elapsed / AgentRichMessageMetrics.revealHeightSmoothingTau)
        setShownHeight(shownHeight + (target - shownHeight) * smoothing)
        return false
    }

    private func setShownHeight(_ height: CGFloat) {
        guard height != shownHeight else { return }
        shownHeight = height
        invalidateIntrinsicContentSize()
        onShownHeightChanged?()
    }

    /// Shows the whole table at once, every cell's text in
    private func completeReveal() {
        stopRevealTicks()
        for cell in renderedCells {
            cell.view.finishReveal()
        }
        revealPacer = nil
        revealQueue = []
        queuedCharacterCount = 0
        revealedCharacterCount = 0
        lastHeightTime = nil
        if shownRowCount != Int.max {
            shownRowCount = Int.max
            setNeedsDisplay()
        }
        setShownHeight(tableSize.height)
    }

    private func stopRevealTicks() {
        guard let revealTickID else { return }
        AgentDisplayLinkDriver.shared.remove(revealTickID)
        self.revealTickID = nil
    }

    override func draw(_ rect: CGRect) {
        guard let context = UIGraphicsGetCurrentContext() else { return }
        context.saveGState()
        UIBezierPath(
            roundedRect: bounds,
            cornerRadius: AgentRichMessageMetrics.tableCornerRadius
        ).addClip()

        // Telegram's grey table: the header row a shade off the bubble, the other rows on the bubble itself
        let shownCells = renderedCells.filter { $0.placement.row < shownRowCount }
        AgentTableColors.headerFill.setFill()
        for renderedCell in shownCells where renderedCell.placement.cell.isHeader {
            context.fill(renderedCell.view.frame)
        }

        if isBordered {
            let lineWidth = AgentRichMessageMetrics.tableBorderWidth
            context.setStrokeColor(AgentTableColors.border.cgColor)
            context.setLineWidth(lineWidth)
            for renderedCell in shownCells {
                let frame = renderedCell.view.frame
                if frame.minX > 0 {
                    context.move(to: CGPoint(x: frame.minX, y: frame.minY))
                    context.addLine(to: CGPoint(x: frame.minX, y: frame.maxY))
                }
                if frame.minY > 0 {
                    context.move(to: CGPoint(x: frame.minX, y: frame.minY))
                    context.addLine(to: CGPoint(x: frame.maxX, y: frame.minY))
                }
            }
            context.strokePath()
            AgentTableColors.border.setStroke()
            let inset = lineWidth / 2
            let border = UIBezierPath(
                roundedRect: bounds.insetBy(dx: inset, dy: inset),
                cornerRadius: AgentRichMessageMetrics.tableCornerRadius - inset
            )
            border.lineWidth = lineWidth
            border.stroke()
        }
        context.restoreGState()
    }

    private func applyGridLayout(grid: AgentMessageTableGrid) {
        let columnCount = max(grid.columnCount, 1)
        let rowCount = max(grid.rowCount, 1)
        var columnWidths = Array(
            repeating: AgentRichMessageMetrics.minimumColumnWidth,
            count: columnCount
        )
        var rowHeights = Array(
            repeating: AgentRichMessageMetrics.minimumRowHeight,
            count: rowCount
        )

        for renderedCell in renderedCells where renderedCell.placement.cell.columnSpan == 1 {
            let column = renderedCell.placement.column
            guard columnWidths.indices.contains(column) else { continue }
            columnWidths[column] = max(
                columnWidths[column],
                min(renderedCell.view.naturalWidth, AgentRichMessageMetrics.maximumColumnWidth)
            )
        }
        for renderedCell in renderedCells where renderedCell.placement.cell.columnSpan > 1 {
            let columns = renderedCell.placement.column..<min(
                renderedCell.placement.column + renderedCell.placement.cell.columnSpan,
                columnCount
            )
            guard !columns.isEmpty else { continue }
            let currentWidth = columns.reduce(CGFloat.zero) { $0 + columnWidths[$1] }
            let desiredWidth = min(
                renderedCell.view.naturalWidth,
                AgentRichMessageMetrics.maximumColumnWidth * CGFloat(columns.count)
            )
            distribute(max(0, desiredWidth - currentWidth), across: columns, values: &columnWidths)
        }

        for renderedCell in renderedCells where renderedCell.placement.cell.rowSpan == 1 {
            let row = renderedCell.placement.row
            guard rowHeights.indices.contains(row) else { continue }
            let width = spannedSize(
                values: columnWidths,
                start: renderedCell.placement.column,
                span: renderedCell.placement.cell.columnSpan
            )
            rowHeights[row] = max(rowHeights[row], renderedCell.view.height(forWidth: width))
        }
        for renderedCell in renderedCells where renderedCell.placement.cell.rowSpan > 1 {
            let rows = renderedCell.placement.row..<min(
                renderedCell.placement.row + renderedCell.placement.cell.rowSpan,
                rowCount
            )
            guard !rows.isEmpty else { continue }
            let width = spannedSize(
                values: columnWidths,
                start: renderedCell.placement.column,
                span: renderedCell.placement.cell.columnSpan
            )
            let currentHeight = rows.reduce(CGFloat.zero) { $0 + rowHeights[$1] }
            distribute(
                max(0, renderedCell.view.height(forWidth: width) - currentHeight),
                across: rows,
                values: &rowHeights
            )
        }

        let columnOrigins = origins(for: columnWidths)
        rowOrigins = origins(for: rowHeights)
        for renderedCell in renderedCells {
            let placement = renderedCell.placement
            guard columnOrigins.indices.contains(placement.column),
                  rowOrigins.indices.contains(placement.row) else { continue }
            renderedCell.view.frame = CGRect(
                x: columnOrigins[placement.column],
                y: rowOrigins[placement.row],
                width: spannedSize(
                    values: columnWidths,
                    start: placement.column,
                    span: placement.cell.columnSpan
                ),
                height: spannedSize(
                    values: rowHeights,
                    start: placement.row,
                    span: placement.cell.rowSpan
                )
            )
        }
        tableSize = CGSize(
            width: ceil(columnWidths.reduce(0, +)),
            height: ceil(rowHeights.reduce(0, +))
        )
    }

    private func distribute(
        _ amount: CGFloat,
        across indices: Range<Int>,
        values: inout [CGFloat]
    ) {
        guard amount > 0, !indices.isEmpty else { return }
        let increment = amount / CGFloat(indices.count)
        for index in indices where values.indices.contains(index) {
            values[index] += increment
        }
    }

    private func origins(for values: [CGFloat]) -> [CGFloat] {
        var result: [CGFloat] = []
        result.reserveCapacity(values.count)
        var origin: CGFloat = 0
        for value in values {
            result.append(origin)
            origin += value
        }
        return result
    }

    private func spannedSize(values: [CGFloat], start: Int, span: Int) -> CGFloat {
        guard start < values.count else { return 0 }
        return values[start..<min(start + max(span, 1), values.count)].reduce(0, +)
    }
}

@MainActor
private final class AgentTableCellView: UIView {
    /// The cell's text coming in, while it does
    private(set) var textReveal: AgentTableTextReveal?
    /// The text the cell shows, or brings in
    private(set) var text = ""
    private let textView = AgentRichTextView()
    private let verticalAlignment: AgentMessageTableVerticalAlignment

    init(verticalAlignment: AgentMessageTableVerticalAlignment) {
        self.verticalAlignment = verticalAlignment
        super.init(frame: .zero)
        isOpaque = false
        addSubview(textView)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    var naturalWidth: CGFloat {
        guard let attributedText = textView.attributedText, attributedText.length > 0 else {
            return AgentRichMessageMetrics.minimumColumnWidth
        }
        let textWidth = attributedText.boundingRect(
            with: CGSize(
                width: AgentRichMessageMetrics.maximumColumnWidth
                    - AgentRichMessageMetrics.cellHorizontalPadding * 2,
                height: CGFloat.greatestFiniteMagnitude
            ),
            options: [.usesLineFragmentOrigin, .usesFontLeading],
            context: nil
        ).width
        return ceil(textWidth) + AgentRichMessageMetrics.cellHorizontalPadding * 2
    }

    func configure(
        cell: AgentMessageTableCell,
        textColor: UIColor,
        detectsLinks: Bool,
        markdownProfile: AgentMessageMarkdownProfile,
        baseFont: UIFont,
        onURLTap: ((URL) -> Void)?
    ) {
        textReveal = nil
        textView.configure(
            text: cell.text,
            textColor: textColor,
            detectsLinks: detectsLinks && !cell.isPlainText,
            markdownProfile: markdownProfile,
            rendersMarkdown: !cell.isPlainText,
            baseFont: baseFont,
            isHeader: cell.isHeader,
            alignment: cell.alignment,
            onURLTap: onURLTap
        )
        text = textView.attributedText?.string ?? ""
    }

    /// Starts bringing in the text's characters past those of `startTimes`, which carry on as they were; returns how
    /// many wait to come in
    func beginReveal(keeping startTimes: [CFTimeInterval]) -> Int {
        let reveal = AgentTableTextReveal(textView: textView, keeping: startTimes)
        guard !reveal.isFinished else {
            reveal.finish()
            return 0
        }
        textReveal = reveal
        return reveal.waitingCount
    }

    /// Shows the text's characters as far as they have come in by `time`; `false` once the whole text shows
    func updateReveal(at time: CFTimeInterval) -> Bool {
        guard let textReveal else { return false }
        textReveal.update(at: time)
        guard textReveal.isFinished else { return true }
        finishReveal()
        return false
    }

    /// Shows the whole text at once
    func finishReveal() {
        textReveal?.finish()
        textReveal = nil
    }

    func height(forWidth width: CGFloat) -> CGFloat {
        let textWidth = max(width - AgentRichMessageMetrics.cellHorizontalPadding * 2, 1)
        let height = textView.sizeThatFits(CGSize(
            width: textWidth,
            height: .greatestFiniteMagnitude
        )).height
        return max(
            ceil(height) + AgentRichMessageMetrics.cellVerticalPadding * 2,
            AgentRichMessageMetrics.minimumRowHeight
        )
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let horizontalPadding = AgentRichMessageMetrics.cellHorizontalPadding
        let verticalPadding = AgentRichMessageMetrics.cellVerticalPadding
        let availableWidth = max(bounds.width - horizontalPadding * 2, 1)
        let availableHeight = max(bounds.height - verticalPadding * 2, 1)
        let measuredHeight = min(
            textView.sizeThatFits(CGSize(
                width: availableWidth,
                height: .greatestFiniteMagnitude
            )).height,
            availableHeight
        )
        let originY: CGFloat = switch verticalAlignment {
        case .top:
            verticalPadding
        case .middle:
            (bounds.height - measuredHeight) / 2
        case .bottom:
            bounds.height - verticalPadding - measuredHeight
        }
        textView.frame = CGRect(
            x: horizontalPadding,
            y: originY,
            width: availableWidth,
            height: measuredHeight
        )
    }
}
