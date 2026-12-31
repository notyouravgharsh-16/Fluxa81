package com.fluxa.connector.data.printer.pwg

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import com.fluxa.connector.domain.printer.PrintConfig
import com.fluxa.connector.domain.printer.PrinterCapabilities
import java.io.BufferedOutputStream
import java.io.File
import java.io.OutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.roundToInt

/**
 * Minimal PWG 5102.4 (PWG Raster, "RaS2") encoder so FLUXA Android can print headless
 * over IPP to consumer Wi-Fi printers that advertise `image/pwg-raster` without `application/pdf`.
 */
object PwgRasterEncoder {

    const val MIME_TYPE = "image/pwg-raster"
    const val HEADER_SIZE_BYTES = 1796
    val SYNC_WORD = byteArrayOf('R'.code.toByte(), 'a'.code.toByte(), 'S'.code.toByte(), '2'.code.toByte())

    private const val CUPS_CSPACE_SW = 18    // sGray (8-bit monochrome)
    private const val CUPS_CSPACE_SRGB = 19  // sRGB (24-bit color)
    private const val DEFAULT_DPI = 200      // Balanced print quality and low RAM on Android devices

    /**
     * Encodes a PDF or image file into a PWG Raster (`RaS2`) stream.
     */
    fun encodeFile(
        sourceFile: File,
        outputFile: File,
        config: PrintConfig = PrintConfig(),
        capabilities: PrinterCapabilities? = null
    ) {
        val dpi = resolveDpi(capabilities)
        val useColor = config.color && (capabilities?.colorSupported != false)
        val (pageWidthPts, pageHeightPts) = resolvePageSizePoints(config.paperSize, config.orientation)

        val isPdf = sourceFile.inputStream().use { input ->
            val magic = ByteArray(4)
            input.read(magic) == 4 &&
                magic[0] == '%'.code.toByte() &&
                magic[1] == 'P'.code.toByte() &&
                magic[2] == 'D'.code.toByte() &&
                magic[3] == 'F'.code.toByte()
        }

        BufferedOutputStream(outputFile.outputStream(), 64 * 1024).use { out ->
            out.write(SYNC_WORD)

            if (isPdf) {
                ParcelFileDescriptor.open(sourceFile, ParcelFileDescriptor.MODE_READ_ONLY).use { pfd ->
                    PdfRenderer(pfd).use { renderer ->
                        val pageIndices = resolvePageIndices(renderer.pageCount, config.pageRange)
                        val totalPages = pageIndices.size
                        for (index in pageIndices) {
                            renderer.openPage(index).use { page ->
                                val widthPx = ((pageWidthPts / 72.0) * dpi).roundToInt().coerceAtLeast(1)
                                val heightPx = ((pageHeightPts / 72.0) * dpi).roundToInt().coerceAtLeast(1)
                                val bitmap = Bitmap.createBitmap(widthPx, heightPx, Bitmap.Config.ARGB_8888)
                                try {
                                    bitmap.eraseColor(Color.WHITE)
                                    page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_PRINT)
                                    writePageFromBitmap(
                                        out = out,
                                        bitmap = bitmap,
                                        dpi = dpi,
                                        pageWidthPts = pageWidthPts,
                                        pageHeightPts = pageHeightPts,
                                        totalPages = totalPages,
                                        useColor = useColor,
                                        duplex = config.duplex
                                    )
                                } finally {
                                    bitmap.recycle()
                                }
                            }
                        }
                    }
                }
            } else {
                val decoded = BitmapFactory.decodeFile(sourceFile.absolutePath)
                    ?: throw IllegalArgumentException("Could not decode image for PWG Raster conversion")
                val widthPx = ((pageWidthPts / 72.0) * dpi).roundToInt().coerceAtLeast(1)
                val heightPx = ((pageHeightPts / 72.0) * dpi).roundToInt().coerceAtLeast(1)
                val pageBitmap = Bitmap.createBitmap(widthPx, heightPx, Bitmap.Config.ARGB_8888)
                try {
                    val canvas = Canvas(pageBitmap)
                    canvas.drawColor(Color.WHITE)
                    val scale = minOf(widthPx.toFloat() / decoded.width, heightPx.toFloat() / decoded.height)
                    val drawW = (decoded.width * scale).roundToInt()
                    val drawH = (decoded.height * scale).roundToInt()
                    val left = (widthPx - drawW) / 2f
                    val top = (heightPx - drawH) / 2f
                    val scaled = Bitmap.createScaledBitmap(decoded, drawW.coerceAtLeast(1), drawH.coerceAtLeast(1), true)
                    try {
                        canvas.drawBitmap(scaled, left, top, null)
                    } finally {
                        if (scaled !== decoded) scaled.recycle()
                    }
                    writePageFromBitmap(
                        out = out,
                        bitmap = pageBitmap,
                        dpi = dpi,
                        pageWidthPts = pageWidthPts,
                        pageHeightPts = pageHeightPts,
                        totalPages = 1,
                        useColor = useColor,
                        duplex = config.duplex
                    )
                } finally {
                    decoded.recycle()
                    pageBitmap.recycle()
                }
            }
            out.flush()
        }
    }

    internal fun buildPageHeader(
        widthPx: Int,
        heightPx: Int,
        dpi: Int,
        pageWidthPts: Int,
        pageHeightPts: Int,
        totalPages: Int,
        useColor: Boolean,
        duplex: Boolean
    ): ByteArray {
        val bytesPerPixel = if (useColor) 3 else 1
        val header = ByteBuffer.allocate(HEADER_SIZE_BYTES).order(ByteOrder.BIG_ENDIAN)

        // MediaClass (offset 0, 64 bytes)
        val mediaClass = "PwgRaster".toByteArray(Charsets.US_ASCII)
        header.put(mediaClass, 0, minOf(mediaClass.size, 64))

        // Duplex (offset 272)
        header.putInt(272, if (duplex) 1 else 0)
        // HWResolution (offset 276, 280)
        header.putInt(276, dpi)
        header.putInt(280, dpi)
        // NumCopies (offset 340) — IPP copies attribute handles copy count
        header.putInt(340, 1)
        // PageSize in points (offset 352, 356)
        header.putInt(352, pageWidthPts)
        header.putInt(356, pageHeightPts)
        // cupsWidth / cupsHeight (offset 372, 376)
        header.putInt(372, widthPx)
        header.putInt(376, heightPx)
        // cupsBitsPerColor (offset 384)
        header.putInt(384, 8)
        // cupsBitsPerPixel (offset 388)
        header.putInt(388, bytesPerPixel * 8)
        // cupsBytesPerLine (offset 392)
        header.putInt(392, widthPx * bytesPerPixel)
        // cupsColorOrder (offset 396) — 0 = chunky
        header.putInt(396, 0)
        // cupsColorSpace (offset 400) — 19 = sRGB, 18 = sGray
        header.putInt(400, if (useColor) CUPS_CSPACE_SRGB else CUPS_CSPACE_SW)
        // cupsNumColors (offset 420)
        header.putInt(420, bytesPerPixel)
        // TotalPageCount (offset 452), CrossFeedTransform (456), FeedTransform (460)
        header.putInt(452, totalPages.coerceAtLeast(1))
        header.putInt(456, 1)
        header.putInt(460, 1)

        return header.array()
    }

    internal fun writePageFromPixels(
        out: OutputStream,
        argbPixels: IntArray,
        widthPx: Int,
        heightPx: Int,
        dpi: Int,
        pageWidthPts: Int,
        pageHeightPts: Int,
        totalPages: Int,
        useColor: Boolean,
        duplex: Boolean
    ) {
        out.write(
            buildPageHeader(
                widthPx = widthPx,
                heightPx = heightPx,
                dpi = dpi,
                pageWidthPts = pageWidthPts,
                pageHeightPts = pageHeightPts,
                totalPages = totalPages,
                useColor = useColor,
                duplex = duplex
            )
        )

        val bpp = if (useColor) 3 else 1
        val lineBuf = ByteArray(widthPx * bpp)
        val prevLineBuf = ByteArray(widthPx * bpp)
        var hasPrev = false
        var repeatCount = 0

        for (y in 0 until heightPx) {
            val rowOffset = y * widthPx
            if (useColor) {
                var dst = 0
                for (x in 0 until widthPx) {
                    val px = argbPixels[rowOffset + x]
                    lineBuf[dst++] = ((px shr 16) and 0xFF).toByte()
                    lineBuf[dst++] = ((px shr 8) and 0xFF).toByte()
                    lineBuf[dst++] = (px and 0xFF).toByte()
                }
            } else {
                for (x in 0 until widthPx) {
                    val px = argbPixels[rowOffset + x]
                    val r = (px shr 16) and 0xFF
                    val g = (px shr 8) and 0xFF
                    val b = px and 0xFF
                    val gray = ((r * 299 + g * 587 + b * 114) / 1000).coerceIn(0, 255)
                    lineBuf[x] = gray.toByte()
                }
            }

            if (hasPrev && lineBuf.contentEquals(prevLineBuf) && repeatCount < 256) {
                repeatCount++
            } else {
                if (hasPrev) {
                    writeCompressedLine(out, prevLineBuf, widthPx, bpp, repeatCount)
                }
                System.arraycopy(lineBuf, 0, prevLineBuf, 0, lineBuf.size)
                hasPrev = true
                repeatCount = 1
            }
        }
        if (hasPrev) {
            writeCompressedLine(out, prevLineBuf, widthPx, bpp, repeatCount)
        }
    }

    private fun writePageFromBitmap(
        out: OutputStream,
        bitmap: Bitmap,
        dpi: Int,
        pageWidthPts: Int,
        pageHeightPts: Int,
        totalPages: Int,
        useColor: Boolean,
        duplex: Boolean
    ) {
        val widthPx = bitmap.width
        val heightPx = bitmap.height
        val rowPixels = IntArray(widthPx)
        val bpp = if (useColor) 3 else 1
        val lineBuf = ByteArray(widthPx * bpp)
        val prevLineBuf = ByteArray(widthPx * bpp)
        var hasPrev = false
        var repeatCount = 0

        out.write(
            buildPageHeader(
                widthPx = widthPx,
                heightPx = heightPx,
                dpi = dpi,
                pageWidthPts = pageWidthPts,
                pageHeightPts = pageHeightPts,
                totalPages = totalPages,
                useColor = useColor,
                duplex = duplex
            )
        )

        // Stream row-by-row to avoid allocating a full ARGB IntArray copy of the page
        for (y in 0 until heightPx) {
            bitmap.getPixels(rowPixels, 0, widthPx, 0, y, widthPx, 1)
            if (useColor) {
                var dst = 0
                for (x in 0 until widthPx) {
                    val px = rowPixels[x]
                    lineBuf[dst++] = ((px shr 16) and 0xFF).toByte()
                    lineBuf[dst++] = ((px shr 8) and 0xFF).toByte()
                    lineBuf[dst++] = (px and 0xFF).toByte()
                }
            } else {
                for (x in 0 until widthPx) {
                    val px = rowPixels[x]
                    val r = (px shr 16) and 0xFF
                    val g = (px shr 8) and 0xFF
                    val b = px and 0xFF
                    lineBuf[x] = ((r * 299 + g * 587 + b * 114) / 1000).coerceIn(0, 255).toByte()
                }
            }

            if (hasPrev && lineBuf.contentEquals(prevLineBuf) && repeatCount < 256) {
                repeatCount++
            } else {
                if (hasPrev) {
                    writeCompressedLine(out, prevLineBuf, widthPx, bpp, repeatCount)
                }
                System.arraycopy(lineBuf, 0, prevLineBuf, 0, lineBuf.size)
                hasPrev = true
                repeatCount = 1
            }
        }
        if (hasPrev) {
            writeCompressedLine(out, prevLineBuf, widthPx, bpp, repeatCount)
        }
    }

    /**
     * PWG 5102.4 PackBits line encoder:
     * - 1 byte line repeat count (value = repeatCount - 1, range 0..255 => 1..256 lines)
     * - Repeated color packet: c in 0..127 => repeat next pixel (c + 1) times
     * - Literal color packet: c in 128..255 => (257 - c) literal pixels follow (2..129 pixels)
     */
    internal fun writeCompressedLine(
        out: OutputStream,
        line: ByteArray,
        widthPx: Int,
        bpp: Int,
        repeatCount: Int
    ) {
        out.write((repeatCount - 1).coerceIn(0, 255))
        var x = 0
        while (x < widthPx) {
            var runLen = 1
            while (x + runLen < widthPx && runLen < 128 && samePixel(line, x, x + runLen, bpp)) {
                runLen++
            }
            if (runLen >= 2) {
                out.write(runLen - 1)
                out.write(line, x * bpp, bpp)
                x += runLen
            } else {
                val litStart = x
                x++
                while (x < widthPx && (x - litStart) < 129) {
                    if (x + 1 < widthPx && samePixel(line, x, x + 1, bpp)) break
                    x++
                }
                val litCount = x - litStart
                if (litCount == 1) {
                    out.write(0)
                    out.write(line, litStart * bpp, bpp)
                } else {
                    out.write(257 - litCount)
                    out.write(line, litStart * bpp, litCount * bpp)
                }
            }
        }
    }

    private fun samePixel(line: ByteArray, idxA: Int, idxB: Int, bpp: Int): Boolean {
        val offA = idxA * bpp
        val offB = idxB * bpp
        for (i in 0 until bpp) {
            if (line[offA + i] != line[offB + i]) return false
        }
        return true
    }

    private fun resolveDpi(capabilities: PrinterCapabilities?): Int {
        val advertised = capabilities?.supportedResolutionsDpi.orEmpty()
            .mapNotNull { Regex("(\\d+)x(\\d+)").find(it)?.groupValues?.get(1)?.toIntOrNull() }
            .filter { it in 100..600 }
        if (advertised.isEmpty()) return DEFAULT_DPI
        return advertised.filter { it <= 300 }.maxOrNull() ?: advertised.minOrNull() ?: DEFAULT_DPI
    }

    private fun resolvePageSizePoints(paperSize: String, orientation: String): Pair<Int, Int> {
        val base = when (paperSize.trim().uppercase()) {
            "LETTER" -> 612 to 792
            "LEGAL" -> 612 to 1008
            "A5" -> 420 to 595
            else -> 595 to 842 // A4
        }
        return if (orientation.trim().equals("LANDSCAPE", ignoreCase = true)) {
            base.second to base.first
        } else {
            base
        }
    }

    private fun resolvePageIndices(pageCount: Int, pageRange: String?): List<Int> {
        if (pageCount <= 0) return emptyList()
        if (pageRange.isNullOrBlank()) return (0 until pageCount).toList()
        val selected = linkedSetOf<Int>()
        for (token in pageRange.split(',')) {
            val part = token.trim()
            if (part.isEmpty()) continue
            if ('-' in part) {
                val bounds = part.split('-', limit = 2)
                val start = bounds[0].trim().toIntOrNull() ?: continue
                val end = bounds[1].trim().toIntOrNull() ?: continue
                for (p in minOf(start, end)..maxOf(start, end)) {
                    if (p in 1..pageCount) selected.add(p - 1)
                }
            } else {
                val p = part.toIntOrNull() ?: continue
                if (p in 1..pageCount) selected.add(p - 1)
            }
        }
        return if (selected.isNotEmpty()) selected.toList() else (0 until pageCount).toList()
    }
}
