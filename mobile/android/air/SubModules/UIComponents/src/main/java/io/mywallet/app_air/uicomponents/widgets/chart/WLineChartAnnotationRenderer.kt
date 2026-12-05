package io.mywallet.app_air.uicomponents.widgets.chart

import android.graphics.Canvas
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.drawable.Drawable
import androidx.core.content.ContextCompat
import com.github.mikephil.charting.components.YAxis
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.helpers.typeface
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.utils.colorWithAlpha
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

internal class WLineChartAnnotationRenderer(private val chart: WLineChartView) {
    private enum class PinnedDirection { UP, DOWN }

    private class PlacedLevel(
        val level: WLineChartAnnotations.Level,
        val lineY: Float?,
        val labelY: Float,
        val pinnedDirection: PinnedDirection?
    )

    val markerOuterRadius = 10f.dp
    private val markerRadius = 8f.dp
    private val markerIconSize = 14.dp
    private val labelHeight = 16f.dp
    private val labelSpacing = 18f.dp
    private val labelInset = 16f.dp
    private val labelPadding = 6f.dp
    private val chevronWidth = 6f.dp
    private val chevronHeight = 3.5f.dp
    private val chevronSpacing = 3f.dp

    private val levelPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 1f.dp
        pathEffect = DashPathEffect(floatArrayOf(4f.dp, 4f.dp), 0f)
    }
    private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val labelPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        textSize = 11f.dp
        typeface = WFont.Medium.typeface
    }
    private val chevronPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 1.5f.dp
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
    }
    private val bubble = WChartBubble()
    private val levelPath = Path()
    private val chevronPath = Path()
    private val labelRect = RectF()
    private val point = FloatArray(2)
    private val icons = HashMap<Int, Drawable?>()

    fun drawLevelLines(canvas: Canvas, annotations: WLineChartAnnotations) {
        val content = chart.viewPortHandler.contentRect
        for (placed in placeLevels(annotations.levels)) {
            val lineY = placed.lineY ?: continue
            levelPaint.color = placed.level.color.color
            levelPath.rewind()
            levelPath.moveTo(content.left, lineY)
            levelPath.lineTo(content.right, lineY)
            canvas.drawPath(levelPath, levelPaint)
        }
    }

    fun drawLabelsAndMarkers(canvas: Canvas, annotations: WLineChartAnnotations) {
        for (placed in placeLevels(annotations.levels)) drawLabel(canvas, placed)
        val highlightedX = chart.highlighted?.firstOrNull()?.x?.takeIf {
            chart.isDrawMarkersEnabled
        }
        val detailedMarkers = highlightedX?.let {
            findMarkersNear(annotations.markers, it)
        }.orEmpty()
        drawMarkers(canvas, annotations.markers, detailedMarkers)
        if (highlightedX != null && detailedMarkers.isNotEmpty()) {
            drawDetails(canvas, detailedMarkers, toPixels(highlightedX, 0f)[0])
        }
    }

    private fun findMarkersNear(
        markers: List<WLineChartAnnotations.Marker>,
        highlightedX: Float
    ): List<WLineChartAnnotations.Marker> {
        val data = chart.data ?: return emptyList()
        val highlightedPx = toPixels(highlightedX, 0f)[0]
        val entryCount = data.maxEntryCountSet?.entryCount ?: 0
        val radius = max(
            markerOuterRadius,
            chart.viewPortHandler.contentWidth() / max(1, entryCount - 1) / 2
        )
        return markers
            .filter { it.details != null && it.time.toFloat() >= data.xMin }
            .map { it to abs(toPixels(min(it.time.toFloat(), data.xMax), 0f)[0] - highlightedPx) }
            .filter { (_, distance) -> distance <= radius }
            .sortedWith(
                compareBy<Pair<WLineChartAnnotations.Marker, Float>> {
                    it.second
                }.thenByDescending { it.first.time }
            )
            .map { it.first }
    }

    private fun drawDetails(
        canvas: Canvas,
        markers: List<WLineChartAnnotations.Marker>,
        posX: Float
    ) {
        val lineCapacity = bubble.lineCapacity(chart.height - chart.viewPortHandler.contentTop())
        var shownCount = min(MAX_DETAILED_MARKERS, markers.size)
        while (shownCount > 1 &&
            shownCount * LINES_PER_TRADE + (
                if (markers.size >
                    shownCount
                ) {
                    1
                } else {
                    0
                }
                ) > lineCapacity
        ) {
            shownCount--
        }
        val shownDetails = markers.take(shownCount).sortedByDescending {
            it.time
        }.map { it.details!! }
        val isSingle = shownDetails.size == 1
        val isMasked = WGlobalStorage.getIsSensitiveDataProtectionOn()
        val textColor = WColor.PrimaryText.color
        val rows = shownDetails.map {
            WChartBubble.Row(
                it.title,
                if (isMasked) SENSITIVE_DATA_MASK else it.value,
                if (isMasked) WColor.SecondaryText.color else it.valueColor.color,
                caption = if (isSingle) null else it.time
            )
        }
        val hiddenCount = markers.size - shownCount
        bubble.draw(
            canvas,
            chart.viewPortHandler.contentRect,
            posX,
            if (isSingle) shownDetails.first().time else null,
            if (hiddenCount > 0 && shownCount * LINES_PER_TRADE < lineCapacity) {
                rows + WChartBubble.Row("+$hiddenCount", "", textColor)
            } else {
                rows
            },
            isTitleEmphasized = true
        )
    }

    private fun placeLevels(levels: List<WLineChartAnnotations.Level>): List<PlacedLevel> {
        val content = chart.viewPortHandler.contentRect
        if (levels.isEmpty() || content.height() < labelHeight) return emptyList()
        val middle = content.centerY()
        val placed = ArrayList<PlacedLevel>(levels.size)
        val byDistance = levels.map { it to toPixels(0f, it.value.toFloat())[1] }
            .sortedByDescending { (_, y) -> abs(y - middle) }
        for ((level, y) in byDistance) {
            var labelY = y.coerceIn(content.top + labelHeight / 2, content.bottom - labelHeight / 2)
            for (other in placed) {
                if (abs(other.labelY - labelY) < labelSpacing) {
                    labelY = if (labelY > middle) {
                        other.labelY - labelSpacing
                    } else {
                        other.labelY + labelSpacing
                    }
                }
            }
            val pinnedDirection = when {
                y < content.top -> PinnedDirection.UP
                y > content.bottom -> PinnedDirection.DOWN
                else -> null
            }
            placed.add(
                PlacedLevel(level, y.takeIf { pinnedDirection == null }, labelY, pinnedDirection)
            )
        }
        placed.reverse()
        return placed
    }

    private fun drawLabel(canvas: Canvas, placed: PlacedLevel) {
        val color = placed.level.color.color
        val chevronSpace = if (placed.pinnedDirection == null) 0f else chevronWidth + chevronSpacing
        val left = chart.viewPortHandler.contentLeft() + labelInset
        labelRect.set(
            left,
            placed.labelY - labelHeight / 2,
            left + labelPadding * 2 + chevronSpace + labelPaint.measureText(placed.level.label),
            placed.labelY + labelHeight / 2
        )
        val radius = labelHeight / 2
        fillPaint.color = WColor.Background.color
        canvas.drawRoundRect(labelRect, radius, radius, fillPaint)
        fillPaint.color = color.colorWithAlpha(placed.level.labelBackgroundAlpha)
        canvas.drawRoundRect(labelRect, radius, radius, fillPaint)

        var textX = labelRect.left + labelPadding
        placed.pinnedDirection?.let { direction ->
            drawChevron(canvas, textX + chevronWidth / 2, placed.labelY, direction, color)
            textX += chevronSpace
        }
        labelPaint.color = color
        val baseline = placed.labelY - (labelPaint.ascent() + labelPaint.descent()) / 2
        canvas.drawText(placed.level.label, textX, baseline, labelPaint)
    }

    private fun drawChevron(
        canvas: Canvas,
        centerX: Float,
        centerY: Float,
        direction: PinnedDirection,
        color: Int
    ) {
        val halfWidth = chevronWidth / 2
        val halfHeight = if (direction ==
            PinnedDirection.UP
        ) {
            -chevronHeight / 2
        } else {
            chevronHeight / 2
        }
        chevronPath.rewind()
        chevronPath.moveTo(centerX - halfWidth, centerY - halfHeight)
        chevronPath.lineTo(centerX, centerY + halfHeight)
        chevronPath.lineTo(centerX + halfWidth, centerY - halfHeight)
        chevronPaint.color = color
        canvas.drawPath(chevronPath, chevronPaint)
    }

    private fun drawMarkers(
        canvas: Canvas,
        markers: List<WLineChartAnnotations.Marker>,
        detailedMarkers: List<WLineChartAnnotations.Marker>
    ) {
        val data = chart.data ?: return
        val highlightedX = chart.highlighted?.firstOrNull()?.x
        for (marker in markers.sortedBy { it.time }) {
            val time = marker.time.toFloat()
            if (time < data.xMin) continue
            val x = min(time, data.xMax)
            val (pointX, centerY) = toPixels(x, marker.value.toFloat())
            val centerX = pointX.coerceIn(
                markerOuterRadius,
                max(
                    markerOuterRadius,
                    chart.width - markerOuterRadius
                )
            )
            val dimmedLayer = if (highlightedX != null && x > highlightedX &&
                marker !in detailedMarkers
            ) {
                canvas.saveLayerAlpha(
                    centerX - markerOuterRadius,
                    centerY - markerOuterRadius,
                    centerX + markerOuterRadius,
                    centerY + markerOuterRadius,
                    DIMMED_ALPHA
                )
            } else {
                null
            }
            fillPaint.color = WColor.Background.color
            canvas.drawCircle(centerX, centerY, markerOuterRadius, fillPaint)
            fillPaint.color = marker.color.color
            canvas.drawCircle(centerX, centerY, markerRadius, fillPaint)
            getIcon(marker.icon)?.let { icon ->
                val left = centerX.roundToInt() - markerIconSize / 2
                val top = centerY.roundToInt() - markerIconSize / 2
                icon.setBounds(left, top, left + markerIconSize, top + markerIconSize)
                icon.draw(canvas)
            }
            dimmedLayer?.let(canvas::restoreToCount)
        }
    }

    private fun toPixels(x: Float, value: Float): FloatArray {
        point[0] = x
        point[1] = value
        chart.getTransformer(YAxis.AxisDependency.LEFT).pointValuesToPixel(point)
        return point
    }

    private fun getIcon(res: Int) = icons.getOrPut(res) {
        ContextCompat.getDrawable(chart.context, res)?.mutate()
    }

    private companion object {
        const val DIMMED_ALPHA = 64
        const val MAX_DETAILED_MARKERS = 3

        /** A single trade under the time in the title, or each trade over its own time */
        const val LINES_PER_TRADE = 2
        const val SENSITIVE_DATA_MASK = "***"
    }
}
