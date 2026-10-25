package com.fluxa.connector.data.printer

import com.fluxa.connector.data.printer.raster.DocumentRenderer
import com.fluxa.connector.data.printer.raster.PdfRasterizer
import com.fluxa.connector.domain.model.PrinterDeviceItem
import com.fluxa.connector.domain.printer.DriverPlan
import com.fluxa.connector.domain.printer.PrinterProtocol
import java.io.Closeable
import java.io.File

class PreparedDocument(val file: File, private val temporary: Boolean) : Closeable {
    override fun close() { if (temporary) file.delete() }
}

/** Convert completely before opening hardware. A bad later page must not send a partial job. */
object DocumentPreparer {
    fun prepare(source: File, printer: PrinterDeviceItem, plan: DriverPlan): PreparedDocument {
        if (!plan.convert) return PreparedDocument(source, false)
        val output = File.createTempFile("driver-", if (plan.protocol == PrinterProtocol.ESC_POS) ".bin" else ".pdf", source.parentFile)
        try {
            when (plan.protocol) {
                PrinterProtocol.ESC_POS -> output.outputStream().use { stream ->
                    PdfRasterizer.rasterizeToEscPos(source, printer.rasterWidthDots) { _, _, bytes -> stream.write(bytes) }
                }
                else -> DocumentRenderer.imageToPdf(source, output)
            }
            return PreparedDocument(output, true)
        } catch (e: Throwable) {
            output.delete()
            throw e
        }
    }
}
