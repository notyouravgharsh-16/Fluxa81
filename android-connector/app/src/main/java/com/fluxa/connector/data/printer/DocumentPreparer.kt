package com.fluxa.connector.data.printer

import com.fluxa.connector.data.printer.pwg.PwgRasterEncoder
import com.fluxa.connector.data.printer.raster.DocumentRenderer
import com.fluxa.connector.data.printer.raster.PdfRasterizer
import com.fluxa.connector.domain.model.PrinterDeviceItem
import com.fluxa.connector.domain.printer.DriverPlan
import com.fluxa.connector.domain.printer.PrintConfig
import com.fluxa.connector.domain.printer.PrinterProtocol
import java.io.Closeable
import java.io.File

class PreparedDocument(val file: File, private val temporary: Boolean) : Closeable {
    override fun close() { if (temporary) file.delete() }
}

/** Convert completely before opening hardware. A bad later page must not send a partial job. */
object DocumentPreparer {
    fun prepare(
        source: File,
        printer: PrinterDeviceItem,
        plan: DriverPlan,
        config: PrintConfig = PrintConfig()
    ): PreparedDocument {
        if (!plan.convert) return PreparedDocument(source, false)
        val ext = when {
            plan.outputMimeType == PwgRasterEncoder.MIME_TYPE -> ".pwg"
            plan.protocol == PrinterProtocol.ESC_POS -> ".bin"
            else -> ".pdf"
        }
        val output = File.createTempFile("driver-", ext, source.parentFile)
        try {
            when {
                plan.outputMimeType == PwgRasterEncoder.MIME_TYPE -> PwgRasterEncoder.encodeFile(
                    sourceFile = source,
                    outputFile = output,
                    config = config,
                    capabilities = printer.capabilities
                )
                plan.protocol == PrinterProtocol.ESC_POS -> output.outputStream().use { stream ->
                    PdfRasterizer.rasterizeToEscPos(
                        pdfFile = source,
                        targetWidthDots = printer.rasterWidthDots,
                        pageRange = config.pageRange
                    ) { _, _, bytes -> stream.write(bytes) }
                }
                else -> DocumentRenderer.imageToPdf(
                    file = source,
                    destination = output,
                    paperSize = config.paperSize,
                    orientation = config.orientation
                )
            }
            return PreparedDocument(output, true)
        } catch (e: Throwable) {
            output.delete()
            throw e
        }
    }
}
