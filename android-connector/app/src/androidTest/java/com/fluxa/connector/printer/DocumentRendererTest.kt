package com.fluxa.connector.printer

import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Paint
import android.graphics.pdf.PdfDocument
import androidx.test.platform.app.InstrumentationRegistry
import com.fluxa.connector.data.printer.raster.DocumentRenderer
import com.fluxa.connector.data.printer.raster.PdfRasterizer
import org.junit.Assert.*
import org.junit.Test
import java.io.File

/** Runs on Android's real PDF/image implementations, not JVM graphics stubs. */
class DocumentRendererTest {
    @Test fun imageWithWrongExtensionRendersAndConvertsToPrintablePdf() {
        val dir = InstrumentationRegistry.getInstrumentation().targetContext.cacheDir
        val source = File.createTempFile("image", ".pdf", dir)
        val output = File.createTempFile("converted", ".pdf", dir)
        val image = Bitmap.createBitmap(80, 40, Bitmap.Config.ARGB_8888)
        image.eraseColor(Color.TRANSPARENT)
        image.setPixel(20, 20, Color.BLACK)
        source.outputStream().use { assertTrue(image.compress(Bitmap.CompressFormat.PNG, 100, it)) }
        image.recycle()
        try {
            assertFalse(DocumentRenderer.isPdf(source))
            val preview = DocumentRenderer.renderPage(source)
            assertEquals(80, preview.width)
            assertEquals(40, preview.height)
            assertEquals(Color.WHITE, preview.getPixel(0, 0))
            assertEquals(Color.BLACK, preview.getPixel(20, 20))
            preview.recycle()
            DocumentRenderer.imageToPdf(source, output)
            assertTrue(DocumentRenderer.isPdf(output))
            assertEquals(1, DocumentRenderer.pageCount(output))
            DocumentRenderer.renderPage(output).recycle()
            var payloadSize = 0
            assertEquals(1, PdfRasterizer.rasterizeToEscPos(source, 384) { _, _, bytes -> payloadSize = bytes.size })
            assertTrue(payloadSize > 384 * 40 / 8)
            try {
                PdfRasterizer.rasterizeToEscPos(source, 384) { _, _, _ -> throw IllegalStateException("transfer failed") }
                fail("Transport failure must propagate, not produce a blank fallback receipt")
            } catch (expected: IllegalStateException) { assertEquals("transfer failed", expected.message) }
        } finally { source.delete(); output.delete() }
    }

    @Test fun multipagePdfUsesActualBytesAndPreservesPageAspectRatio() {
        val file = File.createTempFile("pdf", ".png", InstrumentationRegistry.getInstrumentation().targetContext.cacheDir)
        val document = PdfDocument()
        try {
            for (number in 1..2) {
                val page = document.startPage(PdfDocument.PageInfo.Builder(200, 100, number).create())
                page.canvas.drawColor(if (number == 1) Color.RED else Color.BLUE)
                document.finishPage(page)
            }
            file.outputStream().use { document.writeTo(it) }
        } finally { document.close() }
        try {
            assertTrue(DocumentRenderer.isPdf(file))
            assertEquals(2, DocumentRenderer.pageCount(file))
            for (index in 0..1) {
                val bitmap = DocumentRenderer.renderPage(file, index, 400)
                assertEquals(400, bitmap.width)
                assertEquals(200, bitmap.height)
                assertEquals(if (index == 0) Color.RED else Color.BLUE, bitmap.getPixel(200, 100))
                bitmap.recycle()
            }
        } finally { file.delete() }
    }
}
