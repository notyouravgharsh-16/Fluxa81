package com.fluxa.connector.data.printer

import android.content.Context
import com.fluxa.connector.data.printer.transport.*
import com.fluxa.connector.domain.model.PrinterConnectionType
import com.fluxa.connector.domain.model.PrinterDeviceItem
import com.fluxa.connector.domain.printer.PrintConfig
import com.fluxa.connector.domain.printer.PrintResult
import com.fluxa.connector.domain.printer.PrinterEngine
import com.fluxa.connector.domain.printer.PrinterPrintRepository
import java.io.File

class CompositePrinterEngine(
    context: Context? = null,
    private val engines: List<PrinterEngine> = listOf(
        // Background dispatch must not launch PrintManager's Activity-only dialog.
        RawTcpPrinterTransport(),
        IppPrinterTransport(),
        UsbOtgPrinterTransport(context),
        BluetoothSppPrinterTransport(context)
    )
) : PrinterPrintRepository {
    private val printerLocks = java.util.concurrent.ConcurrentHashMap<String, kotlinx.coroutines.sync.Mutex>()

    override suspend fun dispatchPrintJob(
        jobId: String,
        spoolFile: File,
        printer: PrinterDeviceItem,
        config: PrintConfig,
        onProgress: (page: Int, totalPages: Int, progress: Float) -> Unit
    ): PrintResult {
        val engine = engines.firstOrNull { it.canHandle(printer) }
            ?: return PrintResult.Failure(
                jobId = jobId,
                errorCode = "UNSUPPORTED_TRANSPORT",
                message = "No printer engine registered for transport: ${printer.connectionType}",
                transport = printer.connectionType
            )

        // Per-job locks do not prevent different jobs interleaving on one USB/socket device.
        val lock = printerLocks.computeIfAbsent("${printer.connectionType}:${printer.macAddress}") {
            kotlinx.coroutines.sync.Mutex()
        }
        lock.lock()
        var prepared: PreparedDocument? = null
        var stage = "DOCUMENT"
        return try {
            val source = com.fluxa.connector.domain.printer.DocumentFormat.detect(spoolFile)
            stage = "CAPABILITIES"
            val capabilities = engine.discoverCapabilities(printer)
            val plan = com.fluxa.connector.domain.printer.PrinterDriver.plan(printer, capabilities, source, config)
            stage = "CONVERSION"
            prepared = DocumentPreparer.prepare(spoolFile, printer, plan)
            stage = "TRANSFER"
            var totalBytes = 0L
            var lastResult: PrintResult.Success? = null
            val submissions = if (plan.protocol == com.fluxa.connector.domain.printer.PrinterProtocol.IPP) 1 else config.copies
            repeat(submissions) {
                when (val result = engine.print(jobId, prepared!!.file, printer,
                    config.copy(copies = if (submissions == 1) config.copies else 1, documentFormat = plan.outputMimeType), onProgress)) {
                    is PrintResult.Failure -> return result
                    is PrintResult.Success -> { totalBytes += result.bytesTransferred; lastResult = result }
                }
            }
            lastResult!!.copy(bytesTransferred = totalBytes)
        } catch (cancelled: kotlinx.coroutines.CancellationException) {
            throw cancelled
        } catch (error: com.fluxa.connector.domain.printer.PrintPipelineException) {
            PrintResult.Failure(jobId, error.code, error.message.orEmpty(), printer.connectionType, cause = error)
        } catch (error: Exception) {
            PrintResult.Failure(jobId, "${stage}_FAILED", "$stage: ${error.javaClass.simpleName}: ${error.message ?: "no further detail"}", printer.connectionType, cause = error)
        } finally {
            try { prepared?.close() } finally { lock.unlock() }
        }
    }
}
