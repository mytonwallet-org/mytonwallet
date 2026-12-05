package io.mywallet.app_air.uiagent.viewControllers.agent

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ImageDecoder
import android.graphics.Matrix
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import androidx.exifinterface.media.ExifInterface
import io.mywallet.app_air.walletcore.helpers.SupportLogsExport
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.max
import kotlin.math.roundToInt
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** The most files a message to support takes, as the server takes */
internal const val AGENT_SUPPORT_MAX_ATTACHMENTS = 4

/** The largest file the server takes */
internal const val AGENT_SUPPORT_MAX_ATTACHMENT_BYTES = 2L * 1024 * 1024

/** The largest video the server takes, which goes as picked, never transcoded */
internal const val AGENT_SUPPORT_MAX_VIDEO_BYTES = 25L * 1024 * 1024

// The videos the server takes, by the extension their copy gets. iOS cannot play WebM, so it goes on no platform.
private val VIDEO_EXTENSIONS = mapOf(
    "video/mp4" to "mp4",
    "video/quicktime" to "mov"
)
private const val POSTER_MAX_SIDE = 512
private const val POSTER_QUALITY = 80
private const val COPY_BUFFER_BYTES = 64 * 1024

private const val IMAGE_MIME = "image/jpeg"
private const val LOGS_MIME = "application/zip"
private const val IMAGE_MAX_SIDE = 2560

// The longest side a picture decodes at before it is scaled down, where `ImageDecoder` cannot scale it as it decodes
private const val IMAGE_DECODE_MAX_SIDE = IMAGE_MAX_SIDE * 3 / 2
private const val IMAGE_START_QUALITY = 85
private const val IMAGE_MIN_QUALITY = 55
private const val IMAGE_QUALITY_STEP = 10
private const val IMAGE_SCALE_STEP = 0.75f
private const val ATTACHMENTS_DIRECTORY = "agent-support-attachments"

// The copy of a log archive from a chat that the share sheet takes, replaced by the next one shared
private const val SHARED_FILES_DIRECTORY = "agent-support-shared"
private const val SHARED_LOGS_FILE_NAME = "logs.zip"
private const val FILE_URL_PREFIX = "file://"
private const val DOWNLOAD_TIMEOUT_MS = 30_000
private const val FILE_NAME_ID_LENGTH = 8

// Files of messages sent long ago, whose bubbles show the server's copies by now
private const val STALE_FILE_AGE_MS = 24 * 60 * 60 * 1000L

/**
 * A file the user sends to support, kept on the device until its message goes. It uploads once: a run sent again
 * references the [attachmentId] of the first upload, and a video's upload that failed midway continues from its
 * [chunkedUpload]. A file the server dropped, as one that no message took within an hour, uploads again.
 */
class AgentOutgoingAttachment internal constructor(
    val kind: AgentAttachmentKind,
    val mime: String,
    val fileName: String,
    val file: File,
    width: Int? = null,
    height: Int? = null,
    durationMs: Long? = null,
    internal val posterFile: File? = null
) {
    @Volatile
    var attachmentId: String? = null

    internal var chunkedUpload: AgentChunkedUpload? = null

    /** How the file shows in the user's bubble until the server's copy of the message loads */
    val messageAttachment = AgentMessageAttachment(
        id = "local-${UUID.randomUUID()}",
        kind = kind,
        url = "file://${file.absolutePath}",
        fileName = fileName,
        byteSize = file.length(),
        width = width,
        height = height,
        durationMs = durationMs,
        posterUrl = posterFile?.let { "file://${it.absolutePath}" }
    )
}

/** A video over [AGENT_SUPPORT_MAX_VIDEO_BYTES], which the user learns of before anything uploads */
internal class AgentVideoTooLargeException : Exception()

/** Prepares the files the user sends to support on the device, off the main thread */
internal object AgentSupportAttachmentFiles {
    // The files of attachments still held, as by a message that failed and waits for Retry, which the cleanup of old
    // files leaves
    private val heldPaths: MutableSet<String> = ConcurrentHashMap.newKeySet()

    /**
     * The picture or video at [uri] as the server takes it: a picture as [prepareImage] makes it, a video as
     * [prepareVideo] does
     */
    suspend fun prepareMedia(context: Context, uri: Uri): AgentOutgoingAttachment {
        val mime = withContext(Dispatchers.IO) { context.contentResolver.getType(uri) }
        return if (mime?.startsWith("video/") == true) {
            prepareVideo(context, uri)
        } else {
            prepareImage(context, uri)
        }
    }

    /**
     * The picture at [uri] as a JPEG the server takes: turned upright, its longest side at most 2560 px and at most
     * 2 MiB. The new encoding carries none of the original's metadata, as its location.
     */
    private suspend fun prepareImage(context: Context, uri: Uri): AgentOutgoingAttachment =
        prepareOnIo { writeImage(context, decodeUpright(context, uri)) }

    /** [screenshot] as a picture the server takes, as [prepareImage] makes one; [screenshot] is recycled */
    suspend fun prepareScreenshot(context: Context, screenshot: Bitmap): AgentOutgoingAttachment =
        prepareOnIo { writeImage(context, screenshot) }

    // [bitmap] is recycled
    private fun writeImage(context: Context, bitmap: Bitmap): AgentOutgoingAttachment {
        val image = encodeJpeg(flattenAlpha(fitLongestSide(bitmap, IMAGE_MAX_SIDE)))
        val id = UUID.randomUUID().toString().take(FILE_NAME_ID_LENGTH)
        val file = File(getDirectory(context), "photo-$id.jpg").apply { writeBytes(image.bytes) }
        heldPaths.add(file.path)
        return AgentOutgoingAttachment(
            AgentAttachmentKind.IMAGE,
            IMAGE_MIME,
            file.name,
            file,
            image.width,
            image.height
        )
    }

    /** The archive of the app's logs within the server's limit, as the debug menu shares it */
    suspend fun prepareLogs(context: Context): AgentOutgoingAttachment {
        val archive =
            SupportLogsExport.buildArchive(
                context,
                maxByteSize = AGENT_SUPPORT_MAX_ATTACHMENT_BYTES
            )
        return prepareOnIo {
            check(archive.length() <= AGENT_SUPPORT_MAX_ATTACHMENT_BYTES) { "logs_too_large" }
            // A copy of its own, as the debug menu's next archive replaces this one
            val file = archive.copyTo(File(getDirectory(context), archive.name), overwrite = true)
            heldPaths.add(file.path)
            AgentOutgoingAttachment(AgentAttachmentKind.LOGS, LOGS_MIME, file.name, file)
        }
    }

    /**
     * A copy of the video at [uri], as picked, with its size, length and first frame read from it.
     * Throws [AgentVideoTooLargeException] for a video over [AGENT_SUPPORT_MAX_VIDEO_BYTES].
     */
    private suspend fun prepareVideo(context: Context, uri: Uri): AgentOutgoingAttachment =
        prepareOnIo {
            val resolver = context.contentResolver
            val mime = checkNotNull(resolver.getType(uri)?.lowercase())
            val extension = checkNotNull(VIDEO_EXTENSIONS[mime]) { "unsupported video" }
            val byteSize = resolver.query(uri, arrayOf(OpenableColumns.SIZE), null, null, null)
                ?.use { cursor ->
                    if (cursor.moveToFirst() && !cursor.isNull(0)) cursor.getLong(0) else null
                }
            if (byteSize != null && byteSize > AGENT_SUPPORT_MAX_VIDEO_BYTES) {
                throw AgentVideoTooLargeException()
            }
            val id = UUID.randomUUID().toString().take(FILE_NAME_ID_LENGTH)
            val directory = getDirectory(context)
            val file = File(directory, "video-$id.$extension")
            val posterFile = File(directory, "video-$id-poster.jpg")
            try {
                checkNotNull(resolver.openInputStream(uri)).use { input ->
                    copyAtMost(input, file, AGENT_SUPPORT_MAX_VIDEO_BYTES)
                }
                val metadata = readVideoMetadata(file, posterFile)
                heldPaths.add(file.path)
                heldPaths.add(posterFile.path)
                AgentOutgoingAttachment(
                    AgentAttachmentKind.VIDEO,
                    mime,
                    file.name,
                    file,
                    metadata.width,
                    metadata.height,
                    metadata.durationMs,
                    posterFile.takeIf { it.exists() }
                )
            } catch (e: Throwable) {
                file.delete()
                posterFile.delete()
                throw e
            }
        }

    /**
     * Runs [prepare] off the main thread. A file it made after its caller was cancelled, as by its chat closing, is
     * deleted: `withContext` drops the result of a block that completes after that, and nothing else would own the file.
     */
    private suspend fun prepareOnIo(
        prepare: () -> AgentOutgoingAttachment
    ): AgentOutgoingAttachment {
        var prepared: AgentOutgoingAttachment? = null
        try {
            return withContext(Dispatchers.IO) { prepare().also { prepared = it } }
        } catch (e: CancellationException) {
            prepared?.let(::delete)
            throw e
        }
    }

    /**
     * A copy of the file of [attachment] to share, under the file's name: of the device's own file the user sent, which
     * goes once the server's copy replaces its message while the share sheet may still read it, or of the server's
     * read from its link. Throws when the link no longer serves it. Each copy has a directory of its own, as the app an
     * earlier share went to may read its file later, so only old copies go.
     */
    suspend fun getShareableFile(context: Context, attachment: AgentMessageAttachment): File =
        withContext(Dispatchers.IO) {
            val sharedDirectory = File(context.cacheDir, SHARED_FILES_DIRECTORY)
            val staleBefore = System.currentTimeMillis() - STALE_FILE_AGE_MS
            sharedDirectory.listFiles { file -> file.lastModified() < staleBefore }
                ?.forEach { it.deleteRecursively() }
            val directory = File(sharedDirectory, UUID.randomUUID().toString()).apply { mkdirs() }
            // A name of a directory, as `..`, names no file of its own
            val name = attachment.fileName?.let { File(it).name }
                ?.takeIf { it.isNotBlank() && it != "." && it != ".." }
                ?: SHARED_LOGS_FILE_NAME
            val file = File(directory, name)
            if (attachment.url.startsWith(FILE_URL_PREFIX)) {
                val source = File(attachment.url.removePrefix(FILE_URL_PREFIX))
                check(source.isFile) { "missing file" }
                return@withContext source.copyTo(file)
            }
            val connection = URL(attachment.url).openConnection() as HttpURLConnection
            try {
                connection.connectTimeout = DOWNLOAD_TIMEOUT_MS
                connection.readTimeout = DOWNLOAD_TIMEOUT_MS
                check(connection.responseCode == HttpURLConnection.HTTP_OK) {
                    "status ${connection.responseCode}"
                }
                connection.inputStream.use { input ->
                    copyAtMost(input, file, AGENT_SUPPORT_MAX_ATTACHMENT_BYTES)
                }
            } catch (e: Throwable) {
                directory.deleteRecursively()
                throw e
            } finally {
                connection.disconnect()
            }
            file
        }

    fun delete(attachment: AgentOutgoingAttachment) {
        attachment.file.delete()
        attachment.posterFile?.delete()
        heldPaths.remove(attachment.file.path)
        attachment.posterFile?.let { heldPaths.remove(it.path) }
    }

    // A provider may give no size, so the copy itself stops past the limit
    private fun copyAtMost(input: InputStream, file: File, maxBytes: Long) {
        file.outputStream().use { output ->
            val buffer = ByteArray(COPY_BUFFER_BYTES)
            var copied = 0L
            while (true) {
                val read = input.read(buffer)
                if (read < 0) break
                copied += read
                if (copied > maxBytes) throw AgentVideoTooLargeException()
                output.write(buffer, 0, read)
            }
        }
    }

    private class VideoMetadata(val width: Int?, val height: Int?, val durationMs: Long?)

    // The size as the video shows, turned by its rotation, and its first frame as a JPEG in [posterFile]
    private fun readVideoMetadata(file: File, posterFile: File): VideoMetadata {
        val retriever = MediaMetadataRetriever()
        try {
            retriever.setDataSource(file.absolutePath)
            fun read(key: Int) = retriever.extractMetadata(key)?.toLongOrNull()
            val width = read(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toInt()
            val height = read(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toInt()
            val rotation = read(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION) ?: 0L
            val isTurned = rotation % 180 != 0L
            // The first frame is only a preview: a video whose frame cannot be read goes without it
            try {
                readPosterFrame(retriever)?.let { frame ->
                    posterFile.outputStream().use {
                        frame.compress(Bitmap.CompressFormat.JPEG, POSTER_QUALITY, it)
                    }
                    frame.recycle()
                }
            } catch (_: Exception) {
                posterFile.delete()
            }
            return VideoMetadata(
                width = (if (isTurned) height else width)?.takeIf { it > 0 },
                height = (if (isTurned) width else height)?.takeIf { it > 0 },
                durationMs = read(MediaMetadataRetriever.METADATA_KEY_DURATION)
            )
        } finally {
            retriever.release()
        }
    }

    /** The link of a file of [frame], the first frame of the video [attachmentId], for the media viewer to fly in */
    fun writePoster(context: Context, attachmentId: String, frame: Bitmap): String {
        val file = File(getDirectory(context), "poster-$attachmentId.jpg")
        if (!file.exists()) {
            file.outputStream().use {
                frame.compress(Bitmap.CompressFormat.JPEG, POSTER_QUALITY, it)
            }
        }
        return "file://${file.absolutePath}"
    }

    private fun getDirectory(context: Context): File {
        val directory = File(context.cacheDir, ATTACHMENTS_DIRECTORY).apply { mkdirs() }
        val staleBefore = System.currentTimeMillis() - STALE_FILE_AGE_MS
        directory.listFiles { file -> file.lastModified() < staleBefore && file.path !in heldPaths }
            ?.forEach { it.delete() }
        return directory
    }

    private fun decodeUpright(context: Context, uri: Uri): Bitmap {
        // `ImageDecoder` turns the picture by its orientation itself
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            val source = ImageDecoder.createSource(context.contentResolver, uri)
            return ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
                decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
                // The picture decodes at its final size, so no larger bitmap is made on the way
                val factor = IMAGE_MAX_SIDE.toFloat() / max(info.size.width, info.size.height)
                if (factor < 1) {
                    decoder.setTargetSize(
                        (info.size.width * factor).roundToInt().coerceAtLeast(1),
                        (info.size.height * factor).roundToInt().coerceAtLeast(1)
                    )
                }
            }
        }
        val resolver = context.contentResolver
        fun open(): InputStream = checkNotNull(resolver.openInputStream(uri))
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        open().use { BitmapFactory.decodeStream(it, null, bounds) }
        val options = BitmapFactory.Options().apply {
            inSampleSize = getSampleSize(max(bounds.outWidth, bounds.outHeight))
        }
        val bitmap = checkNotNull(open().use { BitmapFactory.decodeStream(it, null, options) })
        val orientation = open().use {
            ExifInterface(it).getAttributeInt(
                ExifInterface.TAG_ORIENTATION,
                ExifInterface.ORIENTATION_NORMAL
            )
        }
        return applyOrientation(bitmap, orientation)
    }

    /**
     * The smallest power of two that brings the decoded picture's longest side within half again the limit, so the
     * bitmap decoded before [fitLongestSide] scales it stays small; the picture keeps at least three quarters of the
     * limit's sharpness
     */
    private fun getSampleSize(longestSide: Int): Int {
        var sampleSize = 1
        while (longestSide / sampleSize > IMAGE_DECODE_MAX_SIDE) sampleSize *= 2
        return sampleSize
    }

    private fun applyOrientation(bitmap: Bitmap, orientation: Int): Bitmap {
        val matrix = Matrix()
        when (orientation) {
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.setScale(-1f, 1f)

            ExifInterface.ORIENTATION_ROTATE_180 -> matrix.setRotate(180f)

            ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.setScale(1f, -1f)

            ExifInterface.ORIENTATION_TRANSPOSE -> {
                matrix.setRotate(90f)
                matrix.postScale(-1f, 1f)
            }

            ExifInterface.ORIENTATION_ROTATE_90 -> matrix.setRotate(90f)

            ExifInterface.ORIENTATION_TRANSVERSE -> {
                matrix.setRotate(-90f)
                matrix.postScale(-1f, 1f)
            }

            ExifInterface.ORIENTATION_ROTATE_270 -> matrix.setRotate(-90f)

            else -> return bitmap
        }
        val oriented =
            Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
        if (oriented !== bitmap) bitmap.recycle()
        return oriented
    }

    private fun fitLongestSide(bitmap: Bitmap, maxSide: Int): Bitmap {
        val longestSide = max(bitmap.width, bitmap.height)
        if (longestSide <= maxSide) return bitmap
        return scale(bitmap, maxSide.toFloat() / longestSide)
    }

    private fun scale(bitmap: Bitmap, factor: Float): Bitmap {
        val scaled = Bitmap.createScaledBitmap(
            bitmap,
            (bitmap.width * factor).roundToInt().coerceAtLeast(1),
            (bitmap.height * factor).roundToInt().coerceAtLeast(1),
            true
        )
        if (scaled !== bitmap) bitmap.recycle()
        return scaled
    }

    // A JPEG has no transparency, which would turn black: the picture lies on white instead
    private fun flattenAlpha(bitmap: Bitmap): Bitmap {
        if (!bitmap.hasAlpha()) return bitmap
        val flat = Bitmap.createBitmap(bitmap.width, bitmap.height, Bitmap.Config.ARGB_8888)
        Canvas(flat).apply {
            drawColor(Color.WHITE)
            drawBitmap(bitmap, 0f, 0f, null)
        }
        bitmap.recycle()
        return flat
    }

    private class EncodedImage(val bytes: ByteArray, val width: Int, val height: Int)

    // Lower qualities first, then smaller sizes, until the picture fits the server's limit; [source] is recycled
    private fun encodeJpeg(source: Bitmap): EncodedImage {
        var bitmap = source
        while (true) {
            for (quality in IMAGE_START_QUALITY downTo IMAGE_MIN_QUALITY step IMAGE_QUALITY_STEP) {
                val bytes = ByteArrayOutputStream().use { stream ->
                    // An encoder that fails leaves the stream empty, which is no picture
                    check(bitmap.compress(Bitmap.CompressFormat.JPEG, quality, stream)) {
                        "jpeg_encoding_failed"
                    }
                    stream.toByteArray()
                }
                if (bytes.size <= AGENT_SUPPORT_MAX_ATTACHMENT_BYTES) {
                    val image = EncodedImage(bytes, bitmap.width, bitmap.height)
                    bitmap.recycle()
                    return image
                }
            }
            bitmap = scale(bitmap, IMAGE_SCALE_STEP)
        }
    }
}

/** The first frame of the video [retriever] reads, its longest side at most 512 px; null when it has none */
internal fun readPosterFrame(retriever: MediaMetadataRetriever): Bitmap? {
    val option = MediaMetadataRetriever.OPTION_CLOSEST_SYNC
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
        return retriever.getScaledFrameAtTime(0, option, POSTER_MAX_SIDE, POSTER_MAX_SIDE)
    }
    val frame = retriever.getFrameAtTime(0, option) ?: return null
    val longestSide = max(frame.width, frame.height)
    if (longestSide <= POSTER_MAX_SIDE) return frame
    val factor = POSTER_MAX_SIDE.toFloat() / longestSide
    val scaled = Bitmap.createScaledBitmap(
        frame,
        (frame.width * factor).roundToInt().coerceAtLeast(1),
        (frame.height * factor).roundToInt().coerceAtLeast(1),
        true
    )
    if (scaled !== frame) frame.recycle()
    return scaled
}
