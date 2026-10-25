package com.fluxa.connector.data.printer.raster

import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import com.fluxa.connector.data.printer.escpos.EscPosEncoder
import java.io.File

/**
 * Memory-safe Android PDF rasterizer for thermal and POS receipt printers.
 * Converts multi-page PDF files into sequence of 1-bit monochrome ESC/POS raster pages.
 */
object PdfRasterizer {

    const val WIDTH_58MM_DOTS = 384
    const val WIDTH_80MM_DOTS = 576

    /**
     * Rasterizes a spooled PDF document page-by-page into ESC/POS thermal command chunks.
     *
     * @param pdfFile Verified PDF document from local spool.
     * @param targetWidthDots Target print width (384 for 58mm, 576 for 80mm).
     * @param luminanceThreshold Threshold (0-255) for black pixel conversion.
     * @param onPage Callback invoked for each successfully encoded ESC/POS page.
     * @return Total pages processed.
     */
    fun rasterizeToEscPos(
        pdfFile: File,
        targetWidthDots: Int = WIDTH_80MM_DOTS,
        luminanceThreshold: Int = 160,
        onPage: (pageIndex: Int, totalPages: Int, escPosData: ByteArray) -> Unit
    ): Int {
        if (!pdfFile.exists() || pdfFile.length() == 0L) {
            throw IllegalArgumentException("PDF file does not exist or is empty: ${pdfFile.absolutePath}")
        }

        require(targetWidthDots in 1..2048)
        val totalPages = DocumentRenderer.pageCount(pdfFile)
        for (pageIndex in 0 until totalPages) {
            val source = DocumentRenderer.renderPage(pdfFile, pageIndex)
            try {
                val height = (source.height.toLong() * targetWidthDots / source.width)
                    .coerceAtLeast(1).toInt()
                require(height <= 16384) { "Document is too tall for thermal output" }
                val bitmap = Bitmap.createScaledBitmap(source, targetWidthDots, height, true)
                try {
                    val encoded = EscPosEncoder.buildThermalPrintJob(
                        width = targetWidthDots,
                        height = height,
                        packedBitmap = convertBitmapTo1BitMonochrome(bitmap, luminanceThreshold),
                        cut = pageIndex == totalPages - 1
                    )
                    // Propagate render AND transport failures. Never substitute a blank receipt.
                    onPage(pageIndex, totalPages, encoded)
                } finally {
                    if (bitmap !== source) bitmap.recycle()
                }
            } finally {
                source.recycle()
            }
        }
        return totalPages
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
