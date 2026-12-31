package com.fluxa.connector.data.printer

import android.app.Activity
import android.content.Context
import com.fluxa.connector.data.printer.transport.*
import com.fluxa.connector.domain.model.PrinterConnectionType
import com.fluxa.connector.domain.model.PrinterDeviceItem
import com.fluxa.connector.domain.printer.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.sync.Mutex
import java.io.File
import java.util.concurrent.ConcurrentHashMap

class CompositePrinterEngine(
    context: Context? = null,
    private val activityProvider: () -> Activity? = { context as? Activity },
    private val forceSystemPrintService: () -> Boolean = { false },
    private val fallbackToSystemPrintOnRawUsbFailure: () -> Boolean = { true },
    private val engines: List<PrinterEngine> = listOf(
        RawTcpPrinterTransport(),
        IppPrinterTransport(),
        UsbOtgPrinterTransport(context),
        BluetoothSppPrinterTransport(context),
        AndroidPrintFrameworkTransport(context, activityProvider)
    )
) : PrinterPrintRepository {

    companion object {
        private val USB_FALLBACK_ERROR_CODES = setOf(
            "PRINTER_DRIVER_REQUIRED",
            "NO_BULK_ENDPOINT",
            "USB_PERMISSION_DENIED",
            "USB_OPEN_FAILED",
            "USB_DISCONNECTED",
            "USB_TRANSFER_FAILED",
            "USB_UNAVAILABLE"
        )
    }

    private val printerLocks = ConcurrentHashMap<String, Mutex>()

    private fun resolveEngineAndPrinter(printer: PrinterDeviceItem): Pair<PrinterEngine?, PrinterDeviceItem> {
        val systemTransport = engines.filterIsInstance<AndroidPrintFrameworkTransport>().firstOrNull()
        if ((forceSystemPrintService() || printer.protocol == PrinterProtocol.PRINT_SERVICE) && systemTransport != null) {
            return systemTransport to printer.copy(protocol = PrinterProtocol.PRINT_SERVICE)
        }
        return null to printer
    }

    override suspend fun dispatchPrintJob(
        jobId: String,
        spoolFile: File,
        printer: PrinterDeviceItem,
        config: PrintConfig,
        onProgress: (page: Int, totalPages: Int, progress: Float) -> Unit
    ): PrintResult {
        val (overrideEngine, effectivePrinter) = resolveEngineAndPrinter(printer)
        val rawEngines = engines.filterNot { it is AndroidPrintFrameworkTransport }
        val engine = overrideEngine
            ?: rawEngines.firstOrNull { it.canHandle(effectivePrinter) }
            ?: engines.firstOrNull { it.canHandle(effectivePrinter) }
            ?: return PrintResult.Failure(
                jobId = jobId,
                errorCode = "UNSUPPORTED_TRANSPORT",
                message = "No printer engine registered for transport: ${printer.connectionType}",
                transport = printer.connectionType
            )

        // Per-job locks do not prevent different jobs interleaving on one USB/socket device.
        val lockKey = if (engine is AndroidPrintFrameworkTransport) {
            "ANDROID_PRINT_FRAMEWORK"
        } else {
            "${effectivePrinter.connectionType}:${effectivePrinter.macAddress}"
        }
        val lock = printerLocks.computeIfAbsent(lockKey) { Mutex() }
        lock.lock()

        var prepared: PreparedDocument? = null
        var stage = "DOCUMENT"
        val result = try {
            val source = DocumentFormat.detect(spoolFile)
            stage = "CAPABILITIES"
            val capabilities = engine.discoverCapabilities(effectivePrinter)
            val printerWithCaps = effectivePrinter.copy(capabilities = capabilities)
            val plan = PrinterDriver.plan(printerWithCaps, capabilities, source, config)
            stage = "CONVERSION"
            prepared = DocumentPreparer.prepare(spoolFile, printerWithCaps, plan, config)
            stage = "TRANSFER"
            var totalBytes = 0L
            var lastResult: PrintResult.Success? = null
            val submissions = if (plan.protocol in setOf(PrinterProtocol.IPP, PrinterProtocol.PRINT_SERVICE)) 1 else config.copies
            var failureResult: PrintResult.Failure? = null
            for (i in 0 until submissions) {
                when (val stepResult = engine.print(
                    jobId,
                    prepared.file,
                    printerWithCaps,
                    config.copy(
                        copies = if (submissions == 1) config.copies else 1,
                        documentFormat = plan.outputMimeType
                    ),
                    onProgress
                )) {
                    is PrintResult.Failure -> {
                        failureResult = if (i > 0 && !stepResult.deliveryUncertain) {
                            stepResult.copy(deliveryUncertain = true)
                        } else {
                            stepResult
                        }
                        break
                    }
                    is PrintResult.Success -> {
                        totalBytes += stepResult.bytesTransferred
                        lastResult = stepResult
                    }
                }
            }
            failureResult ?: lastResult!!.copy(bytesTransferred = totalBytes)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: PrintPipelineException) {
            PrintResult.Failure(jobId, error.code, error.message.orEmpty(), effectivePrinter.connectionType, cause = error)
        } catch (oom: OutOfMemoryError) {
            PrintResult.Failure(
                jobId,
                "${stage}_MEMORY_LIMIT",
                "$stage: OutOfMemoryError while preparing document; enable Android Print Service fallback.",
                effectivePrinter.connectionType,
                cause = oom
            )
        } catch (error: Throwable) {
            PrintResult.Failure(
                jobId,
                "${stage}_FAILED",
                "$stage: ${error.javaClass.simpleName}: ${error.message ?: "no further detail"}",
                effectivePrinter.connectionType,
                cause = error
            )
        } finally {
            try { prepared?.close() } finally { lock.unlock() }
        }

        // Automatically fall back to Android Print Framework only when zero bytes were sent over raw USB OTG.
        if (result is PrintResult.Failure &&
            !result.deliveryUncertain &&
            engine !is AndroidPrintFrameworkTransport &&
            effectivePrinter.connectionType == PrinterConnectionType.USB_OTG &&
            fallbackToSystemPrintOnRawUsbFailure() &&
            result.errorCode in USB_FALLBACK_ERROR_CODES
        ) {
            val systemEngine = engines.filterIsInstance<AndroidPrintFrameworkTransport>().firstOrNull()
            if (systemEngine != null) {
                return dispatchPrintJob(
                    jobId = jobId,
                    spoolFile = spoolFile,
                    printer = printer.copy(protocol = PrinterProtocol.PRINT_SERVICE),
                    config = config,
                    onProgress = onProgress
                )
            }
        }

        return result
    }
}
