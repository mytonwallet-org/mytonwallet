package io.mywallet.app_air.uicomponents.widgets.chart

import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import androidx.annotation.ColorInt
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.helpers.WFont
import io.mywallet.app_air.uicomponents.helpers.typeface
import io.mywallet.app_air.walletbasecontext.theme.WColor
import io.mywallet.app_air.walletbasecontext.theme.color
import io.mywallet.app_air.walletbasecontext.utils.WDateFormatter
import kotlin.math.max

/** The bubble beside a selected moment of a chart: a title over rows of a label and a value */
class WChartBubble {
    class Row(
        val label: String,
        val value: String,
        @param:ColorInt val valueColor: Int,
        @param:ColorInt val dotColor: Int? = null,
        /** A secondary line under [label] */
        val caption: String? = null
    )

    private val padding = 10f.dp
    private val lineHeight = 18f.dp
    private val offset = 12f.dp
    private val radius = 12f.dp
    private val valueGap = 12f.dp
    private val dotSpace = 14f.dp
    private val dotRadius = 4f.dp
    private val backgroundPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        setShadowLayer(8f.dp, 0f, 2f.dp, SHADOW_COLOR)
    }
    private val dotPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val textPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        textSize = 13f.dp
        typeface = WFont.Regular.typeface
    }
    private val boldPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        textSize = 13f.dp
        typeface = WFont.Bold.typeface
    }
    private val rect = RectF()

    /** How many lines of text fit in a bubble no taller than [height] */
    fun lineCapacity(height: Float): Int = ((height - padding * 2 + 4f.dp) / lineHeight).toInt()

    /** [isTitleEmphasized] draws [title] bold in the text color rather than in the secondary one */
    fun draw(
        canvas: Canvas,
        content: RectF,
        x: Float,
        title: String?,
        rows: List<Row>,
        isTitleEmphasized: Boolean = false
    ) {
        val titlePaint = if (isTitleEmphasized) boldPaint else textPaint
        val labelLeft = if (rows.any { it.dotColor != null }) dotSpace else 0f
        val width = padding * 2 + maxOf(
            title?.let(titlePaint::measureText) ?: 0f,
            labelLeft + rows.maxOf { textPaint.measureText(it.label) } + valueGap +
                rows.maxOf { boldPaint.measureText(it.value) },
            labelLeft + rows.maxOf { row -> row.caption?.let(textPaint::measureText) ?: 0f }
        )
        val lineCount =
            (if (title == null) 0 else 1) + rows.sumOf { if (it.caption == null) 1 else 2 }
        val height = lineHeight * lineCount + padding * 2 - 4f.dp
        val left = if (x + offset + width <= content.right) {
            x + offset
        } else {
            max(content.left, x - offset - width)
        }
        rect.set(left, content.top, left + width, content.top + height)
        backgroundPaint.color = WColor.Background.color
        canvas.drawRoundRect(rect, radius, radius, backgroundPaint)

        var baseline = rect.top + padding + 13f.dp
        if (title != null) {
            titlePaint.color =
                if (isTitleEmphasized) WColor.PrimaryText.color else WColor.SecondaryText.color
            canvas.drawText(title, rect.left + padding, baseline, titlePaint)
        } else {
            baseline -= lineHeight
        }
        for (row in rows) {
            baseline += lineHeight
            row.dotColor?.let {
                dotPaint.color = it
                canvas.drawCircle(
                    rect.left + padding + dotRadius,
                    baseline - 4.5f.dp,
                    dotRadius,
                    dotPaint
                )
            }
            textPaint.color = WColor.PrimaryText.color
            canvas.drawText(row.label, rect.left + padding + labelLeft, baseline, textPaint)
            boldPaint.color = row.valueColor
            canvas.drawText(
                row.value,
                rect.right - padding - boldPaint.measureText(row.value),
                baseline,
                boldPaint
            )
            row.caption?.let {
                baseline += lineHeight
                textPaint.color = WColor.SecondaryText.color
                canvas.drawText(it, rect.left + padding + labelLeft, baseline, textPaint)
            }
        }
    }

    companion object {
        private const val SHADOW_COLOR = 0x33000000
        private const val TIME_PATTERN = "d MMM, HH:mm"

        fun formatTime(timestamp: Long): String =
            WDateFormatter.ofActiveLanguage(TIME_PATTERN).format(timestamp)
    }
}
