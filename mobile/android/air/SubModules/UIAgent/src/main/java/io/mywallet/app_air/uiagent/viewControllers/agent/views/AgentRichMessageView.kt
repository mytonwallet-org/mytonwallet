package io.mywallet.app_air.uiagent.viewControllers.agent.views

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.view.Gravity
import android.view.MotionEvent
import android.view.ViewConfiguration
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.GridLayout
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import androidx.core.view.ViewCompat
import io.mywallet.app_air.uiagent.viewControllers.agent.MarkdownParser
import io.mywallet.app_air.uiagent.viewControllers.agent.agentChatBackgroundColor
import io.mywallet.app_air.uiagent.viewControllers.agent.agentTableBorderColor
import io.mywallet.app_air.uiagent.viewControllers.agent.agentTableHeaderColor
import io.mywallet.app_air.uiagent.viewControllers.agent.cells.setMessageMenuTapListener
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.extensions.setPaddingDpLocalized
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.helpers.adaptiveFontSize
import io.mywallet.app_air.uicomponents.helpers.spans.ExtraHitLinkMovementMethod
import io.mywallet.app_air.uicomponents.widgets.WLabel
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToInt

private const val MAX_RENDERED_TABLE_ROWS = 200
private const val MAX_RENDERED_TABLE_CELLS = 1_000

// As long as Telegram's Android app takes to fade a streamed table in
private const val ARRIVING_TABLE_ROW_FADE_DURATION = 200L

// The space between an answer's blocks, in dp
internal const val RICH_BLOCK_SPACING = 8

internal fun limitTableForRendering(table: MarkdownParser.Block.Table): MarkdownParser.Block.Table {
    val retainedRows = mutableListOf<List<MarkdownParser.TableCell>>()
    var remainingCells = MAX_RENDERED_TABLE_CELLS
    for (row in table.rows.take(MAX_RENDERED_TABLE_ROWS)) {
        if (remainingCells == 0) break
        val retainedRow = row.take(remainingCells)
        retainedRows.add(retainedRow)
        remainingCells -= retainedRow.size
    }

    val isTruncated = retainedRows.size < table.rows.size ||
        retainedRows.indices.any { retainedRows[it].size < table.rows[it].size }
    if (!isTruncated) return table

    val clampedRows = retainedRows.mapIndexed { rowIndex, row ->
        row.map { cell ->
            cell.copy(rowSpan = minOf(cell.rowSpan, retainedRows.size - rowIndex))
        }
    }
    val retainedTable = table.copy(rows = clampedRows)
    val columnCount = MarkdownParser.resolveTableGrid(retainedTable).columnCount.coerceAtLeast(1)
    val truncationRow = listOf(
        MarkdownParser.TableCell(
            text = "…",
            alignment = MarkdownParser.TableAlignment.CENTER,
            columnSpan = columnCount
        )
    )
    return retainedTable.copy(rows = clampedRows + listOf(truncationRow))
}

/** The block an answer still streaming writes into: its last, when that is text */
internal fun arrivingRichBlockIndex(
    blocks: List<MarkdownParser.Block>,
    isStreaming: Boolean
): Int? {
    if (!isStreaming || blocks.lastOrNull() !is MarkdownParser.Block.Text) return null
    return blocks.lastIndex
}

@SuppressLint("ViewConstructor")
class AgentRichMessageView(context: Context) : LinearLayout(context) {

    private var maximumContentWidth = 0
    private var isRenderingActive = true

    init {
        orientation = VERTICAL
        // An answer stands without a bubble, its text at the cell's margins
        setPaddingDpLocalized(0, 10, 0, 10)
    }

    /**
     * While the answer [isStreaming], its last text holds back the markup it has opened, as plain answers do, and its
     * last table's last cell is still arriving. Its text takes [fontSize] and [textLineHeight], in sp, as an answer
     * without blocks does, so it keeps its lines when the blocks replace it. The tables of an answer streamed in, under
     * [tableRevealKey], reveal their cells' text as the answer's text reveals.
     */
    fun configure(
        blocks: List<MarkdownParser.Block>,
        maximumContentWidth: Int,
        codeColor: Int,
        onUrlClick: ((String) -> Unit)?,
        detectsUrls: Boolean,
        onLongClickListener: OnLongClickListener,
        onClickListener: OnClickListener,
        onCopyCode: (String) -> Unit,
        isStreaming: Boolean,
        fontSize: Float = adaptiveFontSize(),
        textLineHeight: Float? = null,
        tableRevealKey: String? = null
    ) {
        this.maximumContentWidth = maximumContentWidth
        val arrivingIndex = arrivingRichBlockIndex(blocks, isStreaming)

        blocks.forEachIndexed { index, block ->
            val previous = getChildAt(index)
            val child = when (block) {
                is MarkdownParser.Block.Text -> createTextView(
                    block.value,
                    maximumContentWidth,
                    codeColor,
                    onUrlClick,
                    detectsUrls,
                    onLongClickListener,
                    onClickListener,
                    isStreaming = index == arrivingIndex,
                    fontSize = fontSize,
                    textLineHeight = textLineHeight
                )

                is MarkdownParser.Block.Table -> (
                    previous as? AgentTableBlockView
                        ?: AgentTableBlockView(context).also {
                            it.setRenderingActive(isRenderingActive)
                        }
                    ).apply {
                    configure(
                        block,
                        maximumContentWidth,
                        codeColor,
                        onUrlClick,
                        detectsUrls,
                        onLongClickListener,
                        onClickListener,
                        tableRevealKey?.let {
                            AgentTableReveal(
                                "$it#$index",
                                isArriving = isStreaming && index == blocks.lastIndex
                            )
                        }
                    )
                }

                is MarkdownParser.Block.Code -> AgentCodeBlockView(context).apply {
                    configure(
                        block,
                        adaptiveFontSize() * MarkdownParser.getSpSize(),
                        onLongClickListener,
                        onClickListener
                    )
                    onCopy = onCopyCode
                }
            }
            if (child === previous) return@forEachIndexed
            if (previous != null) removeViewAt(index)
            addView(
                child,
                index,
                LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply {
                    if (index > 0) topMargin = RICH_BLOCK_SPACING.dp
                }
            )
        }
        if (childCount > blocks.size) removeViews(blocks.size, childCount - blocks.size)
    }

    /** Pauses the reveal of the tables' text while the chat isn't drawn */
    fun setRenderingActive(isActive: Boolean) {
        isRenderingActive = isActive
        for (index in 0 until childCount) {
            (getChildAt(index) as? AgentTableBlockView)?.setRenderingActive(isActive)
        }
    }

    private fun createTextView(
        value: String,
        maximumContentWidth: Int,
        codeColor: Int,
        onUrlClick: ((String) -> Unit)?,
        detectsUrls: Boolean,
        onLongClickListener: OnLongClickListener,
        onClickListener: OnClickListener,
        isStreaming: Boolean,
        fontSize: Float,
        textLineHeight: Float?
    ) = WLabel(context).apply {
        setStyle(fontSize)
        textLineHeight?.let { setLineHeight(it) }
        setTextColor(WColor.PrimaryText.color)
        isSingleLine = false
        maxLines = Int.MAX_VALUE
        ellipsize = null
        maxWidth = maximumContentWidth
        useCustomEmoji = true
        movementMethod = ExtraHitLinkMovementMethod(2.dp, 2.dp)
        text =
            MarkdownParser.parse(
                value,
                codeColor,
                null,
                onUrlClick,
                detectsUrls,
                textSize = textSize,
                isStreaming = isStreaming
            )
        setOnLongClickListener(onLongClickListener)
        setMessageMenuTapListener(onClickListener)
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val maximumWidth = maximumContentWidth + paddingLeft + paddingRight
        val constrainedWidthSpec = if (maximumWidth > 0) {
            val availableWidth = when (MeasureSpec.getMode(widthMeasureSpec)) {
                MeasureSpec.UNSPECIFIED -> maximumWidth
                else -> minOf(MeasureSpec.getSize(widthMeasureSpec), maximumWidth)
            }
            MeasureSpec.makeMeasureSpec(
                availableWidth,
                MeasureSpec.AT_MOST
            )
        } else {
            widthMeasureSpec
        }
        super.onMeasure(constrainedWidthSpec, heightMeasureSpec)
    }
}

@SuppressLint("ViewConstructor")
private class AgentTableBlockView(context: Context) : LinearLayout(context) {

    private val tableView = AgentTableView(context)

    init {
        orientation = VERTICAL
        addView(tableView, LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
    }

    fun configure(
        table: MarkdownParser.Block.Table,
        maximumWidth: Int,
        codeColor: Int,
        onUrlClick: ((String) -> Unit)?,
        detectsUrls: Boolean,
        onLongClickListener: OnLongClickListener,
        onClickListener: OnClickListener,
        reveal: AgentTableReveal?
    ) {
        if (childCount > 1) removeViewAt(0)
        table.title?.takeIf { it.isNotBlank() }?.let { title ->
            addView(
                WLabel(context).apply {
                    setStyle(adaptiveFontSize(), WFont.Medium)
                    setTextColor(WColor.PrimaryText.color)
                    isSingleLine = false
                    maxLines = Int.MAX_VALUE
                    maxWidth = maximumWidth
                    useCustomEmoji = true
                    movementMethod = ExtraHitLinkMovementMethod(2.dp, 2.dp)
                    text =
                        MarkdownParser.parse(
                            title,
                            codeColor,
                            null,
                            onUrlClick,
                            detectsUrls,
                            textSize = textSize
                        )
                    setOnLongClickListener(onLongClickListener)
                    setMessageMenuTapListener(onClickListener)
                    ViewCompat.setAccessibilityHeading(this, true)
                },
                0,
                LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply {
                    bottomMargin = 6.dp
                }
            )
        }
        tableView.configure(
            table,
            maximumWidth,
            codeColor,
            onUrlClick,
            detectsUrls,
            onLongClickListener,
            onClickListener,
            reveal
        )
    }

    fun setRenderingActive(isActive: Boolean) = tableView.setRenderingActive(isActive)
}

@SuppressLint("ViewConstructor")
private class AgentTableView(context: Context) : HorizontalScrollView(context) {

    private val tableLayout = AgentTableLayout(context)
    private var maximumWidth = 0
    private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop
    private var downX = 0f
    private var downY = 0f
    private var handlesOverflowGesture = false
    private var horizontalDragStarted = false

    init {
        isHorizontalScrollBarEnabled = false
        isHorizontalFadingEdgeEnabled = true
        setFadingEdgeLength(12.dp)
        isFillViewport = false
        overScrollMode = OVER_SCROLL_IF_CONTENT_SCROLLS
        addView(tableLayout, LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
    }

    fun configure(
        table: MarkdownParser.Block.Table,
        maximumWidth: Int,
        codeColor: Int,
        onUrlClick: ((String) -> Unit)?,
        detectsUrls: Boolean,
        onLongClickListener: OnLongClickListener,
        onClickListener: OnClickListener,
        reveal: AgentTableReveal?
    ) {
        this.maximumWidth = maximumWidth
        tableLayout.configure(
            table,
            codeColor,
            onUrlClick,
            detectsUrls,
            onLongClickListener,
            onClickListener,
            reveal
        )
        setOnLongClickListener(onLongClickListener)
        setMessageMenuTapListener(onClickListener)
    }

    fun setRenderingActive(isActive: Boolean) = tableLayout.setRenderingActive(isActive)

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                downX = event.x
                downY = event.y
                horizontalDragStarted = false
                handlesOverflowGesture = canScrollHorizontally(-1) || canScrollHorizontally(1)
                if (handlesOverflowGesture) parent?.requestDisallowInterceptTouchEvent(true)
            }

            MotionEvent.ACTION_MOVE -> {
                if (handlesOverflowGesture && !horizontalDragStarted) {
                    val dx = abs(event.x - downX)
                    val dy = abs(event.y - downY)
                    if (dx > touchSlop && dx >= dy) {
                        horizontalDragStarted = true
                    } else if (dy > touchSlop && dy > dx) {
                        handlesOverflowGesture = false
                        parent?.requestDisallowInterceptTouchEvent(false)
                    }
                }
            }

            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                handlesOverflowGesture = false
                parent?.requestDisallowInterceptTouchEvent(false)
            }
        }
        return super.dispatchTouchEvent(event)
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val constrainedWidthSpec = if (maximumWidth > 0) {
            val availableWidth = when (MeasureSpec.getMode(widthMeasureSpec)) {
                MeasureSpec.UNSPECIFIED -> maximumWidth
                else -> minOf(MeasureSpec.getSize(widthMeasureSpec), maximumWidth)
            }
            MeasureSpec.makeMeasureSpec(availableWidth, MeasureSpec.AT_MOST)
        } else {
            widthMeasureSpec
        }
        super.onMeasure(constrainedWidthSpec, heightMeasureSpec)
    }

    // The table's fading edges fade into the chat's background, which an answer stands on
    override fun getSolidColor(): Int = agentChatBackgroundColor
}

/** How a table streamed in reveals its cells' text, under [key], its last row still streaming while [isArriving] */
private class AgentTableReveal(val key: String, val isArriving: Boolean)

private class AgentTableLayout(context: Context) : GridLayout(context) {

    private class CellView(
        val view: StreamingRevealLabel,
        val placement: MarkdownParser.PlacedTableCell,
        val isArriving: Boolean
    )

    // What the cells' labels are made with besides their cells
    private data class LabelInputs(
        val codeColor: Int,
        val textColor: Int,
        val fontSize: Float,
        val onUrlClick: ((String) -> Unit)?,
        val detectsUrls: Boolean,
        val onLongClickListener: OnLongClickListener,
        val onClickListener: OnClickListener
    )

    // Telegram's grey table: the header row a shade off the bubble, the other rows on the bubble itself
    private val linePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = agentTableBorderColor
        style = Paint.Style.STROKE
        strokeWidth = 1f.dp
    }
    private val headerPaint = Paint().apply {
        color = agentTableHeaderColor
    }
    private val cellViews = mutableListOf<CellView>()
    private var labelInputs: LabelInputs? = null
    private var bordered = true
    private var isRenderingActive = true

    // The first of the rows a table still arriving gained, whose lines fade in
    private var arrivingRow = Int.MAX_VALUE
    private var arrivingRowAlpha = 1f
    private var arrivingRowAnimator: ValueAnimator? = null

    init {
        orientation = HORIZONTAL
        alignmentMode = ALIGN_BOUNDS
        isColumnOrderPreserved = true
        isRowOrderPreserved = true
        clipToOutline = true
    }

    /**
     * With [reveal], the cells' text comes in as an answer's streamed text does: a cell the table gains reveals its
     * text, and the cells of the arriving row go on revealing their text as it grows
     */
    fun configure(
        table: MarkdownParser.Block.Table,
        codeColor: Int,
        onUrlClick: ((String) -> Unit)?,
        detectsUrls: Boolean,
        onLongClickListener: OnLongClickListener,
        onClickListener: OnClickListener,
        reveal: AgentTableReveal?
    ) {
        val previousRowCount =
            cellViews.maxOfOrNull { it.placement.row + it.placement.cell.rowSpan } ?: 0
        val grid = MarkdownParser.resolveTableGrid(limitTableForRendering(table))
        val inputs = LabelInputs(
            codeColor,
            WColor.PrimaryText.color,
            adaptiveFontSize(),
            onUrlClick,
            detectsUrls,
            onLongClickListener,
            onClickListener
        )
        // A table still arriving keeps the labels of the cells it had where they stand, so its
        // arriving cell's text changes in the same label
        val keptCount = if (inputs == labelInputs) {
            cellViews.zip(grid.cells).takeWhile { (cellView, placement) ->
                cellView.placement.isInPlaceOf(placement)
            }.size
        } else {
            0
        }
        labelInputs = inputs
        removeViews(keptCount, childCount - keptCount)
        cellViews.subList(keptCount, cellViews.size).clear()
        bordered = table.bordered
        background = GradientDrawable().apply {
            setColor(Color.TRANSPARENT)
            cornerRadius = 8f.dp
        }

        columnCount = grid.columnCount.coerceAtLeast(1)
        rowCount = grid.rowCount.coerceAtLeast(1)
        // Every cell of the arriving row streams, as the parser fills the row out with empty cells
        // that take their text as it comes
        val streamingRow = if (reveal?.isArriving == true) grid.cells.lastOrNull()?.row else null
        val shownCellCount = reveal?.let { shownCellCounts[it.key] } ?: 0
        reveal?.let { shownCellCounts[it.key] = max(shownCellCount, grid.cells.size) }
        grid.cells.forEachIndexed { index, placement ->
            val isArriving = placement.row == streamingRow
            if (index >= keptCount) {
                val label = addCell(placement, isArriving, inputs)
                showText(label, placement, isArriving, index >= shownCellCount, inputs, reveal)
                return@forEachIndexed
            }
            val cellView = cellViews[index]
            if (cellView.placement == placement && cellView.isArriving == isArriving) {
                return@forEachIndexed
            }
            cellViews[index] = CellView(cellView.view, placement, isArriving)
            showText(cellView.view, placement, isArriving, isNew = false, inputs, reveal)
        }
        fadeInRows(after = previousRowCount, rowCount = grid.rowCount)
    }

    /** Pauses the reveal of the cells' text while the chat isn't drawn */
    fun setRenderingActive(isActive: Boolean) {
        isRenderingActive = isActive
        cellViews.forEach { it.view.setRenderingActive(isActive) }
    }

    private fun addCell(
        placement: MarkdownParser.PlacedTableCell,
        isArriving: Boolean,
        inputs: LabelInputs
    ): StreamingRevealLabel {
        val cell = placement.cell
        val label = StreamingRevealLabel(context).apply {
            hasFixedSize = true
            setRenderingActive(isRenderingActive)
            setStyle(
                inputs.fontSize,
                if (cell.header) WFont.Medium else WFont.Regular
            )
            setTextColor(inputs.textColor)
            isSingleLine = false
            maxLines = Int.MAX_VALUE
            ellipsize = null
            minimumWidth = 72.dp * cell.columnSpan
            maxWidth = 220.dp * cell.columnSpan
            gravity = verticalGravity(cell.verticalAlignment) or
                horizontalGravity(cell.alignment)
            setPadding(10.dp, 8.dp, 10.dp, 8.dp)
            useCustomEmoji = true
            movementMethod = ExtraHitLinkMovementMethod(2.dp, 2.dp)
            setOnLongClickListener(inputs.onLongClickListener)
            setMessageMenuTapListener(inputs.onClickListener)
            ViewCompat.setAccessibilityHeading(this, cell.header)
        }
        val layoutParams = LayoutParams(
            spec(placement.row, cell.rowSpan, FILL),
            spec(placement.column, cell.columnSpan, FILL)
        ).apply {
            width = WRAP_CONTENT
            height = WRAP_CONTENT
        }
        addView(label, layoutParams)
        cellViews.add(CellView(label, placement, isArriving))
        return label
    }

    /**
     * Shows the cell's text, which with [reveal] comes in as an answer's does: a cell the table gains, [isNew], reveals
     * it whole, a cell of the arriving row as it grows, and a cell whose row stopped arriving finishes revealing it
     */
    private fun showText(
        label: StreamingRevealLabel,
        placement: MarkdownParser.PlacedTableCell,
        isArriving: Boolean,
        isNew: Boolean,
        inputs: LabelInputs,
        reveal: AgentTableReveal?
    ) {
        val cell = placement.cell
        val text = if (cell.isPlainText) {
            cell.text
        } else {
            MarkdownParser.parse(
                cell.text,
                inputs.codeColor,
                null,
                inputs.onUrlClick,
                inputs.detectsUrls,
                textSize = label.textSize
            )
        }
        if (reveal == null) {
            label.text = text
            return
        }
        val key = "${reveal.key}:${placement.row}:${placement.column}"
        if (isNew && !isArriving) label.setTextWithReveal(text, isStreaming = true, key = key)
        label.setTextWithReveal(text, isStreaming = isArriving, key = key)
    }

    // The same place and look, whatever the text
    private fun MarkdownParser.PlacedTableCell.isInPlaceOf(
        other: MarkdownParser.PlacedTableCell
    ): Boolean = row == other.row && column == other.column &&
        cell.header == other.cell.header && cell.alignment == other.cell.alignment &&
        cell.verticalAlignment == other.cell.verticalAlignment &&
        cell.columnSpan == other.cell.columnSpan && cell.rowSpan == other.cell.rowSpan

    /**
     * Fades in the lines of the rows a table still arriving gains, whose text reveals as it comes. In E2E, with
     * animators off, they show at once.
     */
    private fun fadeInRows(after: Int, rowCount: Int) {
        val canAnimate = isAttachedToWindow &&
            (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || ValueAnimator.areAnimatorsEnabled())
        if (after == 0 || rowCount <= after || !canAnimate) return
        arrivingRowAnimator?.cancel()
        arrivingRow = after
        arrivingRowAlpha = 0f
        arrivingRowAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = ARRIVING_TABLE_ROW_FADE_DURATION
            addUpdateListener {
                arrivingRowAlpha = it.animatedValue as Float
                invalidate()
            }
            addListener(object : AnimatorListenerAdapter() {
                override fun onAnimationEnd(animation: Animator) {
                    if (arrivingRowAnimator !== animation) return
                    arrivingRowAnimator = null
                    arrivingRow = Int.MAX_VALUE
                    arrivingRowAlpha = 1f
                    invalidate()
                }
            })
            start()
        }
    }

    override fun dispatchDraw(canvas: Canvas) {
        val arrivingTop = cellViews
            .filter { it.placement.row >= arrivingRow }
            .minOfOrNull { it.view.top }
            ?.takeIf { arrivingRowAlpha < 1f }
        drawFadingIn(canvas, arrivingTop, ::drawHeaderFills)
        super.dispatchDraw(canvas)
        if (bordered) drawFadingIn(canvas, arrivingTop, ::drawLines)
    }

    // [draw] whole over [arrivingTop], and under it as far as the arriving rows have faded in
    private fun drawFadingIn(canvas: Canvas, arrivingTop: Int?, draw: (Canvas) -> Unit) {
        if (arrivingTop == null) {
            draw(canvas)
            return
        }
        canvas.save()
        canvas.clipRect(0, 0, width, arrivingTop)
        draw(canvas)
        canvas.restore()
        val saveCount = canvas.saveLayerAlpha(
            0f,
            arrivingTop.toFloat(),
            width.toFloat(),
            height.toFloat(),
            (arrivingRowAlpha * 255).roundToInt()
        )
        canvas.clipRect(0, arrivingTop, width, height)
        draw(canvas)
        canvas.restoreToCount(saveCount)
    }

    private fun drawHeaderFills(canvas: Canvas) {
        cellViews.filter { it.placement.cell.header }.forEach { cellView ->
            val view = cellView.view
            canvas.drawRect(
                view.left.toFloat(),
                view.top.toFloat(),
                view.right.toFloat(),
                view.bottom.toFloat(),
                headerPaint
            )
        }
    }

    private fun drawLines(canvas: Canvas) {
        cellViews.forEach { cellView ->
            val view = cellView.view
            if (view.left > 0) {
                canvas.drawLine(
                    view.left.toFloat(),
                    view.top.toFloat(),
                    view.left.toFloat(),
                    view.bottom.toFloat(),
                    linePaint
                )
            }
            if (view.top > 0) {
                canvas.drawLine(
                    view.left.toFloat(),
                    view.top.toFloat(),
                    view.right.toFloat(),
                    view.top.toFloat(),
                    linePaint
                )
            }
        }
        val halfStroke = linePaint.strokeWidth / 2f
        canvas.drawRoundRect(
            halfStroke,
            halfStroke,
            width - halfStroke,
            height - halfStroke,
            8f.dp,
            8f.dp,
            linePaint
        )
    }

    private fun horizontalGravity(alignment: MarkdownParser.TableAlignment): Int = when (
        alignment
    ) {
        MarkdownParser.TableAlignment.START -> Gravity.START
        MarkdownParser.TableAlignment.CENTER -> Gravity.CENTER_HORIZONTAL
        MarkdownParser.TableAlignment.END -> Gravity.END
    }

    private fun verticalGravity(alignment: MarkdownParser.TableVerticalAlignment): Int = when (
        alignment
    ) {
        MarkdownParser.TableVerticalAlignment.TOP -> Gravity.TOP
        MarkdownParser.TableVerticalAlignment.MIDDLE -> Gravity.CENTER_VERTICAL
        MarkdownParser.TableVerticalAlignment.BOTTOM -> Gravity.BOTTOM
    }

    private companion object {
        const val MAX_SHOWN_TABLES = 64

        // How many cells each table streamed in has shown, so a table bound again to another view, as a chat's list
        // binds its rows again, reveals only the cells it gains
        val shownCellCounts = object : LinkedHashMap<String, Int>() {
            override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Int>?) =
                size > MAX_SHOWN_TABLES
        }
    }
}
