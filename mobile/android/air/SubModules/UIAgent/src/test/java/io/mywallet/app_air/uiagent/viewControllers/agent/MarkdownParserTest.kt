package io.mywallet.app_air.uiagent.viewControllers.agent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MarkdownParserTest {

    @Test
    fun `html table only displays approved link targets`() {
        val table = MarkdownParser.parseBlocks(
            """
                <table>
                <tr><td><a href="javascript:alert(1)">Script</a></td><td><a href="intent://scan">Intent</a></td></tr>
                <tr><td><a href="https://tonviewer.com">Web</a></td><td><a href="mtw://wallet">Wallet</a></td></tr>
                </table>
            """.trimIndent()
        ).filterIsInstance<MarkdownParser.Block.Table>().single()

        assertEquals(
            listOf(
                listOf("Script", "Intent"),
                listOf("Web (https://tonviewer.com)", "Wallet (mtw://wallet)")
            ),
            table.rows.map { row -> row.map(MarkdownParser.TableCell::text) }
        )
    }

    @Test
    fun `headings take their level and text without their marks`() {
        assertEquals(MarkdownParser.Heading(1, "Title"), MarkdownParser.parseHeading("# Title #"))
        assertEquals(
            MarkdownParser.Heading(2, "Section with **bold**"),
            MarkdownParser.parseHeading("   ## Section with **bold**  ")
        )
        assertEquals(
            MarkdownParser.Heading(6, "Small"),
            MarkdownParser.parseHeading("###### Small")
        )
        listOf("####### Seven", "#NoSpace", "    # Indented code", "\\# Escaped").forEach {
            assertNull(it, MarkdownParser.parseHeading(it))
        }
    }

    @Test
    fun `heading marks still arriving wait for their text`() {
        listOf("#", "##", "## ").forEach { assertNull(it, MarkdownParser.parseHeading(it)) }
        listOf("#", "##", "## ", "## **").forEach {
            assertTrue(it, MarkdownParser.isHeadingMarks(it))
        }
        listOf("## T", "#hashtag", "####### ").forEach {
            assertFalse(it, MarkdownParser.isHeadingMarks(it))
        }
        assertEquals(MarkdownParser.Heading(2, "T"), MarkdownParser.parseHeading("## T"))
    }

    @Test
    fun `list markers still arriving wait for their text`() {
        // A bullet whose bold text has not come in yet, as an answer streams it, shows neither
        listOf("-", "- ", "- **", "* ", "+ `", "1.", "12. **").forEach {
            assertTrue(it, MarkdownParser.isListMarks(it))
        }
        // Once its text comes, the item shows, its bold closed or still open
        listOf("- **Low**", "- **Lo", "1. Step", "**", "-1", "Plain").forEach {
            assertFalse(it, MarkdownParser.isListMarks(it))
        }
    }

    @Test
    fun `fences stand apart as code blocks with their language`() {
        val blocks = MarkdownParser.parseBlocks(
            "Run:\n```swift\nlet a = 1\n\nprint(a)\n```\n" +
                "Then\n```\n| A | B |\n| --- | --- |\n```\n" +
                "```js\nopen("
        )

        assertEquals(
            listOf(
                MarkdownParser.Block.Text("Run:"),
                MarkdownParser.Block.Code("swift", "let a = 1\n\nprint(a)"),
                MarkdownParser.Block.Text("Then"),
                MarkdownParser.Block.Code(null, "| A | B |\n| --- | --- |"),
                MarkdownParser.Block.Code("js", "open(")
            ),
            blocks
        )
    }

    @Test
    fun `a streaming table grows by its rows and never shows its markup`() {
        val answer = "Top coins:\n\n| Rank | Name |\n| --- | --- |\n" +
            "| 1 | Bitcoin |\n| 2 | Ethereum |\n\nBoth lead."
        var shownRows = 0
        for (length in 1..answer.length) {
            val split = MarkdownParser.splitStreamingTables(answer.take(length), isComplete = false)
            assertFalse(answer.take(length), '|' in split.arrivingText)
            val rows = MarkdownParser.parseBlocks(split.settledText)
                .filterIsInstance<MarkdownParser.Block.Table>().singleOrNull()?.rows.orEmpty()
            assertTrue(answer.take(length), rows.size >= shownRows)
            shownRows = rows.size
        }

        val arrivingRow = MarkdownParser.splitStreamingTables(
            answer.substringBefore("Ethereum"),
            isComplete = false
        )
        assertEquals(
            listOf(listOf("Rank", "Name"), listOf("1", "Bitcoin"), listOf("2", "")),
            MarkdownParser.parseBlocks(arrivingRow.settledText)
                .filterIsInstance<MarkdownParser.Block.Table>().single()
                .rows.map { row -> row.map(MarkdownParser.TableCell::text) }
        )
        assertEquals("", arrivingRow.arrivingText)

        val bare = "Asset | Value\n--- | ---\nBTC | 100\nETH | 40"
        for (length in 1..bare.length) {
            val split = MarkdownParser.splitStreamingTables(bare.take(length), isComplete = false)
            assertFalse(bare.take(length), '|' in split.arrivingText)
            if (split.settledLineCount > 0) assertEquals("", split.arrivingText)
        }

        val ended = MarkdownParser.splitStreamingTables(answer, isComplete = true)
        assertEquals(answer.substringBefore("Both"), ended.settledText + "\n")
        assertEquals("Both lead.", ended.arrivingText)
        val endedOnRow = MarkdownParser.splitStreamingTables(
            answer.substringBefore("\n\nBoth"),
            isComplete = true
        )
        assertEquals("", endedOnRow.arrivingText)
    }

    @Test
    fun `pipes that open no table show as they arrive`() {
        listOf(
            "Fees are 1 | 2\nPlain",
            "| not a table |\nPlain",
            "| A | B |\nnot a delimiter",
            "```\n| A | B |"
        ).forEach {
            assertEquals(
                it,
                it,
                MarkdownParser.splitStreamingTables(it, isComplete = false).arrivingText
            )
        }
    }

    @Test
    fun `a streaming table shows its header and the row still arriving as Telegram does`() {
        fun shownRows(text: String) = MarkdownParser.splitStreamingTables(text, isComplete = false)
            .let { MarkdownParser.parseBlocks(it.settledText) }
            .filterIsInstance<MarkdownParser.Block.Table>().singleOrNull()
            ?.rows?.map { row -> row.map(MarkdownParser.TableCell::text) }

        val table = "Intro\n\n| Token | Price |\n|---|---:|"
        assertEquals(null, shownRows("Intro\n\n| Token | Price |\n|"))
        assertEquals(listOf(listOf("Token", "Price")), shownRows("Intro\n\n| Token | Price |\n|:-"))
        assertEquals(listOf(listOf("Token", "Price")), shownRows("$table\n| "))
        assertEquals(listOf("TO", ""), shownRows("$table\n| TO")?.last())
        assertEquals(listOf("TON", "**3.4**"), shownRows("$table\n| TON | **3.4")?.last())
        assertEquals(listOf("TON", "3"), shownRows("$table\n| TON | 3\\")?.last())
        assertEquals(null, shownRows("```\n$table\n| TO"))
        assertEquals(
            "",
            MarkdownParser.splitStreamingTables("$table\n| TO", isComplete = false).arrivingText
        )
    }
}
