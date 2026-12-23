package com.fluxa.connector.data.printer.raster

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.pdf.PdfDocument
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import com.fluxa.connector.domain.printer.DocumentFormat
import com.fluxa.connector.domain.printer.PrintPipelineException
import java.io.File
import java.io.FileInputStream
import java.util.Locale

/** Decode the actual spool bytes, not the job title or a potentially stale MIME label. */
object DocumentRenderer {
    fun isPdf(file: File): Boolean = DocumentFormat.detect(file) == DocumentFormat.PDF

    private inline fun <T> renderSafely(file: File, block: () -> T): T = try {
        block()
    } catch (e: PrintPipelineException) {
        throw e
    } catch (e: SecurityException) {
        throw PrintPipelineException("PDF_PASSWORD_OR_ACCESS_REQUIRED", "RENDER", "PDF is encrypted/password protected or access was denied. Upload an unlocked document. ${e.message.orEmpty()}", e)
    } catch (e: OutOfMemoryError) {
        throw PrintPipelineException("DOCUMENT_MEMORY_LIMIT", "RENDER", "Document exceeds available render memory; reduce its dimensions or resolution.", e)
    } catch (e: Exception) {
        throw PrintPipelineException("DOCUMENT_DECODE_FAILED", "RENDER", "Cannot decode ${file.length()} document bytes: ${e.javaClass.simpleName}: ${e.message ?: "no decoder detail"}", e)
    }

    /**
     * Parses EXIF IFD0 Orientation tag (0x0112) from JPEG APP1 header without external dependencies.
     * Returns 1..8 (defaults to 1 = normal upright if non-JPEG or missing EXIF tag).
     */
    fun readJpegExifOrientation(file: File): Int {
        if (!file.exists() || file.length() < 12L) return 1
        val header = ByteArray(minOf(file.length(), 65_536L).toInt())
        FileInputStream(file).use { input ->
            var offset = 0
            while (offset < header.size) {
                val read = input.read(header, offset, header.size - offset)
                if (read <= 0) break
                offset += read
            }
            return readJpegExifOrientation(header.copyOf(offset))
        }
    }

    fun readJpegExifOrientation(bytes: ByteArray): Int {
        if (bytes.size < 12) return 1
        // Check JPEG SOI marker FF D8
        if (bytes[0] != 0xFF.toByte() || bytes[1] != 0xD8.toByte()) return 1

        var pos = 2
        while (pos + 4 <= bytes.size) {
            if (bytes[pos] != 0xFF.toByte()) break
            while (pos < bytes.size && bytes[pos] == 0xFF.toByte()) pos++
            if (pos >= bytes.size) break
            val marker = bytes[pos].toInt() and 0xFF
            pos++
            if (marker == 0xD9 || marker == 0xDA) break // EOI or Start of Scan
            if (marker == 0x00 || marker in 0xD0..0xD8) continue
            if (pos + 2 > bytes.size) break
            val segLen = ((bytes[pos].toInt() and 0xFF) shl 8) or (bytes[pos + 1].toInt() and 0xFF)
            if (segLen < 2 || pos + segLen > bytes.size) break

            if (marker == 0xE1 && segLen >= 16) {
                val exifStart = pos + 2
                if (bytes[exifStart] == 'E'.code.toByte() &&
                    bytes[exifStart + 1] == 'x'.code.toByte() &&
                    bytes[exifStart + 2] == 'i'.code.toByte() &&
                    bytes[exifStart + 3] == 'f'.code.toByte() &&
                    bytes[exifStart + 4] == 0.toByte() &&
                    bytes[exifStart + 5] == 0.toByte()
                ) {
                    val tiffStart = exifStart + 6
                    val tiffEnd = pos + segLen
                    if (tiffStart + 8 <= tiffEnd) {
                        val littleEndian = when {
                            bytes[tiffStart] == 'I'.code.toByte() && bytes[tiffStart + 1] == 'I'.code.toByte() -> true
                            bytes[tiffStart] == 'M'.code.toByte() && bytes[tiffStart + 1] == 'M'.code.toByte() -> false
                            else -> return 1
                        }
                        fun u16(idx: Int): Int = if (littleEndian) {
                            (bytes[idx].toInt() and 0xFF) or ((bytes[idx + 1].toInt() and 0xFF) shl 8)
                        } else {
                            ((bytes[idx].toInt() and 0xFF) shl 8) or (bytes[idx + 1].toInt() and 0xFF)
                        }
                        fun u32(idx: Int): Long = if (littleEndian) {
                            (bytes[idx].toLong() and 0xFFL) or
                                ((bytes[idx + 1].toLong() and 0xFFL) shl 8) or
                                ((bytes[idx + 2].toLong() and 0xFFL) shl 16) or
                                ((bytes[idx + 3].toLong() and 0xFFL) shl 24)
                        } else {
                            ((bytes[idx].toLong() and 0xFFL) shl 24) or
                                ((bytes[idx + 1].toLong() and 0xFFL) shl 16) or
                                ((bytes[idx + 2].toLong() and 0xFFL) shl 8) or
                                (bytes[idx + 3].toLong() and 0xFFL)
                        }

                        if (u16(tiffStart + 2) != 0x002A) return 1
                        val ifd0Rel = u32(tiffStart + 4).toInt()
                        val ifd0 = tiffStart + ifd0Rel
                        if (ifd0Rel < 8 || ifd0 + 2 > tiffEnd) return 1
                        val entries = u16(ifd0)
                        for (i in 0 until entries) {
                            val entryOffset = ifd0 + 2 + i * 12
                            if (entryOffset + 12 > tiffEnd) break
                            val tag = u16(entryOffset)
                            if (tag == 0x0112) {
                                val value = u16(entryOffset + 8)
                                return if (value in 1..8) value else 1
                            }
                        }
                    }
                }
            }
            pos += segLen
        }
        return 1
    }

    /** Parses 1-based page range strings like "1-3,5" into 0-based page indices. */
    fun parsePageRange(pageRange: String?, totalPages: Int): List<Int> {
        require(totalPages > 0) { "Total pages must be positive" }
        if (pageRange.isNullOrBlank()) return (0 until totalPages).toList()

        val result = linkedSetOf<Int>()
        for (token in pageRange.split(',')) {
            val trimmed = token.trim()
            if (trimmed.isEmpty()) {
                throw PrintPipelineException("INVALID_PAGE_RANGE", "RENDER", "Empty segment in page range '$pageRange'")
            }
            if ('-' in trimmed) {
                val bounds = trimmed.split('-')
                if (bounds.size != 2) {
                    throw PrintPipelineException("INVALID_PAGE_RANGE", "RENDER", "Invalid page range segment '$trimmed'")
                }
                val start = bounds[0].trim().toIntOrNull()
                    ?: throw PrintPipelineException("INVALID_PAGE_RANGE", "RENDER", "Invalid start page in '$trimmed'")
                val end = bounds[1].trim().toIntOrNull()
                    ?: throw PrintPipelineException("INVALID_PAGE_RANGE", "RENDER", "Invalid end page in '$trimmed'")
                if (start < 1 || end < start || end > totalPages) {
                    throw PrintPipelineException("INVALID_PAGE_RANGE", "RENDER", "Page range '$trimmed' out of bounds (1..$totalPages)")
                }
                for (p in start..end) result.add(p - 1)
            } else {
                val page = trimmed.toIntOrNull()
                    ?: throw PrintPipelineException("INVALID_PAGE_RANGE", "RENDER", "Invalid page number '$trimmed'")
                if (page < 1 || page > totalPages) {
                    throw PrintPipelineException("INVALID_PAGE_RANGE", "RENDER", "Page $page out of bounds (1..$totalPages)")
                }
                result.add(page - 1)
            }
        }
        return result.toList()
    }

    fun pageCount(file: File): Int = renderSafely(file) {
        if (!isPdf(file)) {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeFile(file.absolutePath, bounds)
            require(bounds.outWidth > 0 && bounds.outHeight > 0) { "Image signature is recognized, but its pixel data is corrupt or unsupported by this Android version" }
            1
        } else ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY).use { descriptor ->
            PdfRenderer(descriptor).use { require(it.pageCount > 0) { "PDF has no pages" }; it.pageCount }
        }
    }

    fun renderPage(file: File, pageIndex: Int = 0, maxDimension: Int = 2048): Bitmap =
        renderSafely(file) { decodePage(file, pageIndex, maxDimension) }

    private fun decodePage(file: File, pageIndex: Int, maxDimension: Int): Bitmap {
        require(maxDimension in 1..4096)
        if (isPdf(file)) {
            return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY).use { descriptor ->
                PdfRenderer(descriptor).use { renderer ->
                    renderer.openPage(pageIndex).use { page ->
                        require(page.width > 0 && page.height > 0) { "PDF page ${pageIndex + 1} has invalid dimensions (${page.width}x${page.height})" }
                        val scale = maxDimension.toFloat() / maxOf(page.width, page.height)
                        val bitmap = Bitmap.createBitmap(
                            (page.width * scale).toInt().coerceAtLeast(1),
                            (page.height * scale).toInt().coerceAtLeast(1), Bitmap.Config.ARGB_8888
                        )
                        try {
                            bitmap.eraseColor(Color.WHITE)
                            page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_PRINT)
                            bitmap
                        } catch (error: Exception) {
                            bitmap.recycle()
                            throw error
                        }
                    }
                }
            }
        }
        require(pageIndex == 0) { "Images contain only one page" }
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.absolutePath, bounds)
        require(bounds.outWidth > 0 && bounds.outHeight > 0) { "Unsupported or corrupt image" }
        var sample = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / sample > maxDimension) sample *= 2
        val decoded = BitmapFactory.decodeFile(file.absolutePath, BitmapFactory.Options().apply {
            inSampleSize = sample
        }) ?: throw IllegalArgumentException("Unable to decode image")

        val exifOrientation = readJpegExifOrientation(file)
        val w = decoded.width.toFloat()
        val h = decoded.height.toFloat()
        val swapsAxes = exifOrientation in 5..8
        val outWidth = if (swapsAxes) decoded.height else decoded.width
        val outHeight = if (swapsAxes) decoded.width else decoded.height

        val matrix = Matrix().apply {
            when (exifOrientation) {
                2 -> setScale(-1f, 1f).also { postTranslate(w, 0f) }
                3 -> setRotate(180f).also { postTranslate(w, h) }
                4 -> setScale(1f, -1f).also { postTranslate(0f, h) }
                5 -> {
                    setScale(-1f, 1f)
                    postRotate(-90f)
                }
                6 -> {
                    setRotate(90f)
                    postTranslate(h, 0f)
                }
                7 -> {
                    setScale(-1f, 1f)
                    postRotate(90f)
                    postTranslate(h, w)
                }
                8 -> {
                    setRotate(270f)
                    postTranslate(0f, w)
                }
            }
        }

        // Flatten transparency onto opaque white AND apply EXIF orientation in a single pass.
        return try {
            Bitmap.createBitmap(outWidth, outHeight, Bitmap.Config.ARGB_8888).also { target ->
                target.eraseColor(Color.WHITE)
                Canvas(target).drawBitmap(decoded, matrix, Paint(Paint.FILTER_BITMAP_FLAG))
            }
        } finally {
            decoded.recycle()
        }
    }

    /**
     * Converts a decoded image (with EXIF orientation applied) into a sized PDF page
     * matching paperSize & orientation cleanly without clipping or stretching.
     */
    fun imageToPdf(
        file: File,
        destination: File,
        paperSize: String = "A4",
        orientation: String = "PORTRAIT"
    ) {
        val bitmap = renderPage(file)
        val (baseW, baseH) = when (paperSize.uppercase(Locale.ROOT)) {
            "LETTER", "NA_LETTER" -> 612 to 792
            "LEGAL" -> 612 to 1008
            else -> 595 to 842
        }
        val landscape = when {
            orientation.equals("LANDSCAPE", ignoreCase = true) -> true
            orientation.equals("AUTO", ignoreCase = true) -> bitmap.width > bitmap.height
            else -> false
        }
        val pageWidth = if (landscape) baseH else baseW
        val pageHeight = if (landscape) baseW else baseH

        val document = PdfDocument()
        try {
            val page = document.startPage(PdfDocument.PageInfo.Builder(pageWidth, pageHeight, 1).create())
            try {
                val scale = minOf(pageWidth.toFloat() / bitmap.width, pageHeight.toFloat() / bitmap.height)
                val drawWidth = bitmap.width * scale
                val drawHeight = bitmap.height * scale
                page.canvas.drawColor(Color.WHITE)
                page.canvas.drawBitmap(
                    bitmap,
                    null,
                    RectF(
                        (pageWidth - drawWidth) / 2f,
                        (pageHeight - drawHeight) / 2f,
                        (pageWidth + drawWidth) / 2f,
                        (pageHeight + drawHeight) / 2f
                    ),
                    Paint(Paint.FILTER_BITMAP_FLAG)
                )
            } finally {
                document.finishPage(page)
            }
            destination.outputStream().use { document.writeTo(it) }
        } finally {
            document.close()
            bitmap.recycle()
        }
    }
}
