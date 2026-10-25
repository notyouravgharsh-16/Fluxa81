package com.fluxa.connector.data.printer.raster

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.pdf.PdfDocument
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import java.io.File

/** Decode the actual spool bytes, not the job title or a potentially stale MIME label. */
object DocumentRenderer {
    fun isPdf(file: File): Boolean = com.fluxa.connector.domain.printer.DocumentFormat.detect(file) ==
        com.fluxa.connector.domain.printer.DocumentFormat.PDF

    private inline fun <T> renderSafely(file: File, block: () -> T): T = try {
        block()
    } catch (e: com.fluxa.connector.domain.printer.PrintPipelineException) {
        throw e
    } catch (e: SecurityException) {
        throw com.fluxa.connector.domain.printer.PrintPipelineException("PDF_PASSWORD_OR_ACCESS_REQUIRED", "RENDER", "PDF is encrypted/password protected or access was denied. Upload an unlocked document. ${e.message.orEmpty()}", e)
    } catch (e: OutOfMemoryError) {
        throw com.fluxa.connector.domain.printer.PrintPipelineException("DOCUMENT_MEMORY_LIMIT", "RENDER", "Document exceeds available render memory; reduce its dimensions or resolution.", e)
    } catch (e: Exception) {
        throw com.fluxa.connector.domain.printer.PrintPipelineException("DOCUMENT_DECODE_FAILED", "RENDER", "Cannot decode ${file.length()} document bytes: ${e.javaClass.simpleName}: ${e.message ?: "no decoder detail"}", e)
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
        // Flatten transparency onto paper white (transparent pixels must not print black).
        return try {
            Bitmap.createBitmap(decoded.width, decoded.height, Bitmap.Config.ARGB_8888).also {
                it.eraseColor(Color.WHITE)
                Canvas(it).drawBitmap(decoded, 0f, 0f, null)
            }
        } finally {
            decoded.recycle()
        }
    }

    /** Network document printers accept PDF, not arbitrary PNG/WebP bytes labeled as PDF. */
    fun imageToPdf(file: File, destination: File) {
        val bitmap = renderPage(file)
        // PdfDocument has close(), but does not implement Closeable on API 34.
        val document = PdfDocument()
        try {
            val page = document.startPage(PdfDocument.PageInfo.Builder(595, 842, 1).create())
            try {
                val scale = minOf(595f / bitmap.width, 842f / bitmap.height)
                val width = bitmap.width * scale
                val height = bitmap.height * scale
                page.canvas.drawColor(Color.WHITE)
                page.canvas.drawBitmap(bitmap, null, RectF(
                    (595 - width) / 2, (842 - height) / 2,
                    (595 + width) / 2, (842 + height) / 2
                ), Paint(Paint.FILTER_BITMAP_FLAG))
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
