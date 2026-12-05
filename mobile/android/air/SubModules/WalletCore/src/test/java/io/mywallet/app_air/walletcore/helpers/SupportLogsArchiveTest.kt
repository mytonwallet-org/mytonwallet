package io.mywallet.app_air.walletcore.helpers

import java.io.File
import java.util.Random
import java.util.zip.ZipFile
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SupportLogsArchiveTest {
    @Test
    fun keepsTheNewestWholeLinesOfNativeLogsWhenTheArchiveIsOverItsLimit() {
        val random = Random(7)
        // Random hex barely compresses, so the logs are well over the limit inside the archive too
        val lines = List(4_000) { index ->
            "line-$index\t" + List(24) { "%08x".format(random.nextInt()) }.joinToString("")
        }
        val archive = File.createTempFile("support-logs", ".zip").apply { deleteOnExit() }

        writeSupportLogsArchive(
            archive,
            lines.joinToString("\n", postfix = "\n"),
            diagnostics = "{}\n",
            sdkLogs = JSONArray(),
            sdkLogsError = null,
            maxByteSize = MAX_BYTE_SIZE
        )

        assertTrue(archive.length() <= MAX_BYTE_SIZE)
        val entries = ZipFile(archive).use { zip ->
            zip.entries().toList().associate { entry ->
                entry.name to zip.getInputStream(entry).readBytes().toString(Charsets.UTF_8)
            }
        }
        val keptLines = entries.getValue("native-logs.tsv").removeSuffix("\n").split("\n")
        assertTrue(keptLines.size in 2 until lines.size)
        assertEquals(lines.takeLast(keptLines.size), keptLines)
        assertEquals("{}\n", entries["diagnostics.json"])
        assertEquals("[]\n", entries["sdk-logs.json"])
    }

    @Test
    fun keepsTheNewestSdkLogEntriesAsJsonOnceNoNativeLogsAreLeft() {
        val random = Random(11)
        val messages = List(4_000) { index ->
            "sdk-$index " + List(24) { "%08x".format(random.nextInt()) }.joinToString("")
        }
        val archive = File.createTempFile("support-logs", ".zip").apply { deleteOnExit() }

        writeSupportLogsArchive(
            archive,
            nativeLogs = "native\n",
            diagnostics = "{}\n",
            sdkLogs = JSONArray(messages.map { JSONObject().put("message", it) }),
            sdkLogsError = null,
            maxByteSize = MAX_BYTE_SIZE
        )

        assertTrue(archive.length() <= MAX_BYTE_SIZE)
        val kept = JSONArray(
            ZipFile(archive).use { zip ->
                zip.getInputStream(
                    zip.getEntry("sdk-logs.json")
                ).readBytes().toString(Charsets.UTF_8)
            }
        )
        val keptMessages = List(kept.length()) { kept.getJSONObject(it).getString("message") }
        assertTrue(keptMessages.size in 2 until messages.size)
        assertEquals(messages.takeLast(keptMessages.size), keptMessages)
    }

    private companion object {
        const val MAX_BYTE_SIZE = 64L * 1024
    }
}
