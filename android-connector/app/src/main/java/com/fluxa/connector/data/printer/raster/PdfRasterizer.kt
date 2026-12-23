package com.fluxa.connector.data.printer.raster

import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import com.fluxa.connector.data.printer.escpos.EscPosEncoder
import com.fluxa.connector.domain.printer.PrintPipelineException
import java.io.File

/**
 * Memory-safe Android PDF rasterizer for thermal and POS receipt printers.
 * Renders PDF pages directly at target dot width to avoid double ARGB_8888 allocations.
 */
object PdfRasterizer {

    const val WIDTH_58MM_DOTS = 384
    const val WIDTH_80MM_DOTS = 576

    private inline fun <T> rasterSafely(file: File, block: () -> T): T = try {
        block()
    } catch (e: PrintPipelineException) {
        throw e
    } catch (e: SecurityException) {
        throw PrintPipelineException(
            "PDF_PASSWORD_OR_ACCESS_REQUIRED",
            "RENDER",
            "PDF is encrypted/password protected or access was denied. Upload an unlocked document. ${e.message.orEmpty()}",
            e
        )
    } catch (e: OutOfMemoryError) {
        throw PrintPipelineException(
            "DOCUMENT_MEMORY_LIMIT",
            "RENDER",
            "Document exceeds available render memory; reduce its dimensions or use Android Print Service.",
            e
        )
    } catch (e: Exception) {
        throw PrintPipelineException(
            "DOCUMENT_DECODE_FAILED",
            "RENDER",
            "Cannot rasterize ${file.length()} document bytes: ${e.javaClass.simpleName}: ${e.message ?: "no decoder detail"}",
            e
        )
    }

    /**
     * Rasterizes a spooled PDF or image document page-by-page into ESC/POS thermal command chunks.
     *
     * @param pdfFile Verified PDF or image document from local spool.
     * @param targetWidthDots Target print width (384 for 58mm, 576 for 80mm).
     * @param luminanceThreshold Threshold (0-255) for black pixel conversion.
     * @param onPage Callback invoked for each successfully encoded ESC/POS page.
     * @return Total pages processed.
     */
    fun rasterizeToEscPos(
        pdfFile: File,
        targetWidthDots: Int = WIDTH_80MM_DOTS,
        luminanceThreshold: Int = 160,
        pageRange: String? = null,
        onPage: (pageIndex: Int, totalPages: Int, escPosData: ByteArray) -> Unit
    ): Int {
        if (!pdfFile.exists() || pdfFile.length() == 0L) {
            throw IllegalArgumentException("PDF file does not exist or is empty: ${pdfFile.absolutePath}")
        }

        require(targetWidthDots in 1..2048)

        if (!DocumentRenderer.isPdf(pdfFile)) {
            if (!pageRange.isNullOrBlank()) {
                DocumentRenderer.parsePageRange(pageRange, 1)
            }
            val encoded = rasterSafely(pdfFile) {
                val source = DocumentRenderer.renderPage(pdfFile, 0, maxDimension = targetWidthDots * 2)
                var bitmap: Bitmap? = null
                try {
                    val height = (source.height.toLong() * targetWidthDots / source.width)
                        .coerceAtLeast(1).toInt()
                    if (height > 16384) {
                        throw PrintPipelineException("DOCUMENT_TOO_TALL", "RENDER", "Document is too tall for thermal output")
                    }
                    bitmap = Bitmap.createScaledBitmap(source, targetWidthDots, height, true)
                    if (bitmap !== source) {
                        source.recycle()
                    }
                    EscPosEncoder.buildThermalPrintJob(
                        width = targetWidthDots,
                        height = height,
                        packedBitmap = convertBitmapTo1BitMonochrome(bitmap, luminanceThreshold),
                        cut = true
                    )
                } finally {
                    if (bitmap != null && !bitmap.isRecycled) bitmap.recycle()
                    if (!source.isRecycled) source.recycle()
                }
            }
            // Propagate transport failures outside rasterSafely so caller errors are not masked.
            onPage(0, 1, encoded)
            return 1
        }

        val descriptor = rasterSafely(pdfFile) {
            ParcelFileDescriptor.open(pdfFile, ParcelFileDescriptor.MODE_READ_ONLY)
        }
        return descriptor.use { pfd ->
            val renderer = rasterSafely(pdfFile) { PdfRenderer(pfd) }
            renderer.use { pdfRenderer ->
                val totalPages = rasterSafely(pdfFile) {
                    val count = pdfRenderer.pageCount
                    require(count > 0) { "PDF has no pages" }
                    count
                }
                val selectedPages = DocumentRenderer.parsePageRange(pageRange, totalPages)
                selectedPages.forEachIndexed { idx, pageIndex ->
                    val encoded = rasterSafely(pdfFile) {
                        pdfRenderer.openPage(pageIndex).use { page ->
                            require(page.width > 0 && page.height > 0) { "PDF page ${pageIndex + 1} has invalid zero dimensions" }
                            val height = (page.height.toLong() * targetWidthDots / page.width)
                                .coerceAtLeast(1).toInt()
                            if (height > 16384) {
                                throw PrintPipelineException("DOCUMENT_TOO_TALL", "RENDER", "Document is too tall for thermal output")
                            }
                            val bitmap = Bitmap.createBitmap(targetWidthDots, height, Bitmap.Config.ARGB_8888)
                            try {
                                bitmap.eraseColor(Color.WHITE)
                                page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_PRINT)
                                EscPosEncoder.buildThermalPrintJob(
                                    width = targetWidthDots,
                                    height = height,
                                    packedBitmap = convertBitmapTo1BitMonochrome(bitmap, luminanceThreshold),
                                    cut = idx == selectedPages.lastIndex
                                )
                            } finally {
                                if (!bitmap.isRecycled) bitmap.recycle()
                            }
                        }
                    }
                    // Propagate render AND transport failures. Never substitute a blank receipt.
                    onPage(idx, selectedPages.size, encoded)
                }
                selectedPages.size
            }
        }
    }

    /**
     * Converts an ARGB Bitmap into a packed 1-bit monochrome byte array (MSB first).
     */
    fun convertBitmapTo1BitMonochrome(bitmap: Bitmap, luminanceThreshold: Int = 160): ByteArray {
        val width = bitmap.width
        val height = bitmap.height
        val bytesPerRow = (width + 7) / 8
        val packed = ByteArray(bytesPerRow * height)

        val pixels = IntArray(width)

        for (y in 0 until height) {
            bitmap.getPixels(pixels, 0, width, 0, y, width, 1)
            for (x in 0 until width) {
                val pixel = pixels[x]
                val r = (pixel shr 16) and 0xFF
                val g = (pixel shr 8) and 0xFF
                val b = pixel and 0xFF

                // Standard luminance formula
                val luminance = (0.299 * r + 0.587 * g + 0.114 * b).toInt()
                if (luminance < luminanceThreshold) {
                    val byteIndex = y * bytesPerRow + (x / 8)
                    val bitOffset = 7 - (x % 8)
                    packed[byteIndex] = (packed[byteIndex].toInt() or (1 shl bitOffset)).toByte()
                }
            }
        }

        return packed
    }
}
