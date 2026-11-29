package com.fluxa.connector.data.printer.transport

import android.app.Activity
import android.content.Context
import android.graphics.pdf.PdfRenderer
import android.os.Bundle
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import android.print.PageRange
import android.print.PrintAttributes
import android.print.PrintDocumentAdapter
import android.print.PrintDocumentInfo
import android.print.PrintJob
import android.print.PrintManager
import com.fluxa.connector.domain.model.PrinterConnectionType
import com.fluxa.connector.domain.model.PrinterDeviceItem
import com.fluxa.connector.domain.model.PrinterStatus
import com.fluxa.connector.domain.printer.PrintConfig
import com.fluxa.connector.domain.printer.PrintResult
import com.fluxa.connector.domain.printer.PrinterEngine
import com.fluxa.connector.domain.printer.PrinterProtocol
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream

class FluxaPdfPrintDocumentAdapter(
    private val pdfFile: File,
    private val jobTitle: String,
    private val onProgress: (page: Int, totalPages: Int, progress: Float) -> Unit = { _, _, _ -> },
    private val onResult: ((AdapterOutcome) -> Unit)? = null,
    private val deleteOnFinish: Boolean = false
) : PrintDocumentAdapter() {

    sealed class AdapterOutcome {
        data class Written(val bytesWritten: Long) : AdapterOutcome()
        data object Cancelled : AdapterOutcome()
        data class Failed(val reason: String) : AdapterOutcome()
    }

    @Volatile
    private var outcomeReported = false

    private fun reportOnce(outcome: AdapterOutcome) {
        if (!outcomeReported) {
            outcomeReported = true
            onResult?.invoke(outcome)
        }
    }

    override fun onLayout(
        oldAttributes: PrintAttributes?,
        newAttributes: PrintAttributes?,
        cancellationSignal: CancellationSignal?,
        callback: LayoutResultCallback?,
        extras: Bundle?
    ) {
        if (cancellationSignal?.isCanceled == true) {
            callback?.onLayoutCancelled()
            reportOnce(AdapterOutcome.Cancelled)
            return
        }

        val resolvedPageCount = try {
            ParcelFileDescriptor.open(pdfFile, ParcelFileDescriptor.MODE_READ_ONLY).use { pfd ->
                PdfRenderer(pfd).use { renderer -> renderer.pageCount.takeIf { it > 0 } }
            }
        } catch (_: Throwable) {
            null
        } ?: PrintDocumentInfo.PAGE_COUNT_UNKNOWN

        val pdi = PrintDocumentInfo.Builder(jobTitle)
            .setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT)
            .setPageCount(resolvedPageCount)
            .build()

        callback?.onLayoutFinished(pdi, true)
    }

    override fun onWrite(
        pages: Array<out PageRange>?,
        destination: ParcelFileDescriptor?,
        cancellationSignal: CancellationSignal?,
        callback: WriteResultCallback?
    ) {
        if (destination == null) {
            val message = "Null destination descriptor"
            callback?.onWriteFailed(message)
            reportOnce(AdapterOutcome.Failed(message))
            return
        }

        try {
            var totalWritten = 0L
            FileInputStream(pdfFile).use { input ->
                FileOutputStream(destination.fileDescriptor).use { output ->
                    val buffer = ByteArray(16 * 1024)
                    var bytesRead: Int
                    val totalSize = pdfFile.length()

                    while (input.read(buffer).also { bytesRead = it } != -1) {
                        if (cancellationSignal?.isCanceled == true) {
                            callback?.onWriteCancelled()
                            reportOnce(AdapterOutcome.Cancelled)
                            return
                        }
                        output.write(buffer, 0, bytesRead)
                        totalWritten += bytesRead
                        val progress = if (totalSize > 0) (totalWritten.toFloat() / totalSize.toFloat()).coerceIn(0f, 1f) else 0.5f
                        onProgress(1, 1, progress)
                    }
                    output.flush()
                }
            }

            callback?.onWriteFinished(arrayOf(PageRange.ALL_PAGES))
            reportOnce(AdapterOutcome.Written(totalWritten))
        } catch (e: Exception) {
            val message = "Print write failed: ${e.localizedMessage ?: e.javaClass.simpleName}"
            callback?.onWriteFailed(message)
            reportOnce(AdapterOutcome.Failed(message))
        }
    }

    override fun onFinish() {
        super.onFinish()
        reportOnce(AdapterOutcome.Cancelled)
        if (deleteOnFinish) {
            try {
                pdfFile.delete()
            } catch (_: Exception) {
            }
        }
    }
}

/**
 * Delegates document rendering and physical hardware communication to Android's system
 * PrintManager so shop owners can use official Play Store printer service plugins
 * (HP Print Service Plugin, Epson Print Enabler, ESC POS USB Print Service, Mopria, etc.).
 */
class AndroidPrintFrameworkTransport(
    private val context: Context? = null,
    private val activityProvider: () -> Activity? = { context as? Activity }
) : PrinterEngine {

    override val transportType: PrinterConnectionType = PrinterConnectionType.USB_OTG

    override suspend fun canHandle(printer: PrinterDeviceItem): Boolean {
        return printer.protocol == PrinterProtocol.PRINT_SERVICE
    }

    override suspend fun checkStatus(printer: PrinterDeviceItem): PrinterStatus {
        val hostContext = activityProvider() ?: context ?: return PrinterStatus.OFFLINE
        val printManager = hostContext.getSystemService(Context.PRINT_SERVICE) as? PrintManager
        return if (printManager != null) PrinterStatus.ONLINE else PrinterStatus.OFFLINE
    }

    override suspend fun print(
        jobId: String,
        spoolFile: File,
        printer: PrinterDeviceItem,
        config: PrintConfig,
        onProgress: (page: Int, totalPages: Int, progress: Float) -> Unit
    ): PrintResult {
        if (!spoolFile.exists() || spoolFile.length() == 0L) {
            return PrintResult.Failure(
                jobId = jobId,
                errorCode = "FILE_MISSING",
                message = "Spooled PDF document does not exist on disk",
                transport = printer.connectionType
            )
        }

        val activity = activityProvider()?.takeIf { !it.isFinishing && !it.isDestroyed }
            ?: return PrintResult.Failure(
                jobId = jobId,
                errorCode = "PRINT_UI_FOREGROUND_REQUIRED",
                message = "Open FLUXA Connector to display the Android system print dialog for ${printer.name}",
                transport = printer.connectionType,
                isRetryable = true
            )

        val printManager = activity.getSystemService(Context.PRINT_SERVICE) as? PrintManager
            ?: return PrintResult.Failure(
                jobId = jobId,
                errorCode = "PRINT_SERVICE_UNAVAILABLE",
                message = "Android PrintManager service is unavailable on this device",
                transport = printer.connectionType
            )

        // Isolate the PDF from CompositePrinterEngine's finally { prepared?.close() } deletion.
        val adapterFile = withContext(Dispatchers.IO) {
            File.createTempFile("fluxa-apf-", ".pdf", spoolFile.parentFile ?: activity.cacheDir).also { dest ->
                spoolFile.copyTo(dest, overwrite = true)
            }
        }

        val completion = CompletableDeferred<FluxaPdfPrintDocumentAdapter.AdapterOutcome>()
        val jobTitle = "FLUXA_$jobId"
        val attributes = buildPrintAttributes(config)

        var printJob: PrintJob? = null
        try {
            withContext(Dispatchers.Main) {
                val adapter = FluxaPdfPrintDocumentAdapter(
                    pdfFile = adapterFile,
                    jobTitle = jobTitle,
                    onProgress = onProgress,
                    onResult = { outcome -> completion.complete(outcome) },
                    deleteOnFinish = true
                )
                printJob = printManager.print(jobTitle, adapter, attributes)
            }
        } catch (e: Exception) {
            adapterFile.delete()
            return PrintResult.Failure(
                jobId = jobId,
                errorCode = "PRINT_FRAMEWORK_LAUNCH_FAILED",
                message = "Could not launch Android Print dialog: ${e.localizedMessage ?: e.javaClass.simpleName}",
                transport = printer.connectionType,
                cause = e
            )
        }

        return when (val outcome = completion.await()) {
            is FluxaPdfPrintDocumentAdapter.AdapterOutcome.Written -> {
                when {
                    printJob?.isCancelled == true -> PrintResult.Failure(
                        jobId = jobId,
                        errorCode = "PRINT_CANCELLED_BY_USER",
                        message = "Print job was cancelled in Android Print Service",
                        transport = printer.connectionType,
                        isRetryable = true
                    )
                    printJob?.isFailed == true -> PrintResult.Failure(
                        jobId = jobId,
                        errorCode = "PRINT_SERVICE_FAILED",
                        message = "System Print Service plugin reported a failure",
                        transport = printer.connectionType,
                        isRetryable = true
                    )
                    else -> PrintResult.Success(
                        jobId = jobId,
                        pagesPrinted = 0,
                        transport = printer.connectionType,
                        bytesTransferred = outcome.bytesWritten,
                        details = "Submitted ${outcome.bytesWritten} bytes via Android Print Framework (Play Store plugin spooler)"
                    )
                }
            }

            is FluxaPdfPrintDocumentAdapter.AdapterOutcome.Cancelled -> PrintResult.Failure(
                jobId = jobId,
                errorCode = "PRINT_CANCELLED_BY_USER",
                message = "Operator cancelled Android Print Service dialog",
                transport = printer.connectionType,
                isRetryable = true
            )

            is FluxaPdfPrintDocumentAdapter.AdapterOutcome.Failed -> PrintResult.Failure(
                jobId = jobId,
                errorCode = "ANDROID_PRINT_WRITE_FAILED",
                message = outcome.reason,
                transport = printer.connectionType
            )
        }
    }

    private fun buildPrintAttributes(config: PrintConfig): PrintAttributes {
        val baseMedia = when (config.paperSize.uppercase()) {
            "LETTER" -> PrintAttributes.MediaSize.NA_LETTER
            else -> PrintAttributes.MediaSize.ISO_A4
        }
        val mediaSize = if (config.orientation.equals("LANDSCAPE", ignoreCase = true)) {
            baseMedia.asLandscape()
        } else {
            baseMedia.asPortrait()
        }

        return PrintAttributes.Builder()
            .setMediaSize(mediaSize)
            .setColorMode(
                if (config.color) PrintAttributes.COLOR_MODE_COLOR
                else PrintAttributes.COLOR_MODE_MONOCHROME
            )
            .setDuplexMode(
                if (config.duplex) PrintAttributes.DUPLEX_MODE_LONG_EDGE
                else PrintAttributes.DUPLEX_MODE_NONE
            )
            .build()
    }
}
