package com.fluxa.connector.printer

import com.fluxa.connector.domain.printer.DocumentFormat
import com.fluxa.connector.domain.printer.PrintPipelineException
import org.junit.Assert.*
import org.junit.Test
import java.nio.file.Files

class DocumentFormatTest {
    private fun detect(bytes: ByteArray): DocumentFormat {
        val file = Files.createTempFile("document", ".pdf").toFile()
        return try { file.writeBytes(bytes); DocumentFormat.detect(file) } finally { file.delete() }
    }

    @Test fun `binary signatures override the file extension`() {
        assertEquals(DocumentFormat.PNG, detect(byteArrayOf(137.toByte(), 80, 78, 71, 13, 10, 26, 10)))
        assertEquals(DocumentFormat.JPEG, detect(byteArrayOf(255.toByte(), 216.toByte(), 255.toByte(), 224.toByte())))
        assertEquals(DocumentFormat.WEBP, detect("RIFF0000WEBP".toByteArray()))
        assertEquals(DocumentFormat.PDF, detect("\uFEFF%PDF-1.7\n".toByteArray()))
    }

    @Test fun `HTML and JSON mentioning a PDF header are download failures not PDF documents`() {
        for (text in listOf("<html>Cannot read %PDF-1.7</html>", "{\"error\":\"Missing %PDF- header\"}")) {
            try { detect(text.toByteArray()); fail("Error response must not enter PdfRenderer") }
            catch (e: PrintPipelineException) { assertEquals("DOWNLOAD_NOT_DOCUMENT", e.code) }
        }
    }

    @Test fun `PDF text inside image metadata cannot override its image signature`() {
        val png = byteArrayOf(137.toByte(), 80, 78, 71, 13, 10, 26, 10) + "metadata %PDF-1.7".toByteArray()
        assertEquals(DocumentFormat.PNG, detect(png))
    }

    @Test fun `empty and unsupported bytes expose specific reasons`() {
        for ((bytes, code) in listOf(byteArrayOf() to "FILE_EMPTY", "not a document".toByteArray() to "DOCUMENT_FORMAT_UNSUPPORTED")) {
            try { detect(bytes); fail("Expected $code") }
            catch (e: PrintPipelineException) { assertEquals(code, e.code) }
        }
    }
}
