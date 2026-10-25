package com.fluxa.connector.data.printer.transport

import android.content.Context
import android.os.Bundle
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import android.print.PageRange
import android.print.PrintAttributes
import android.print.PrintDocumentAdapter
import android.print.PrintDocumentInfo
import android.print.PrintManager
import com.fluxa.connector.domain.model.PrinterConnectionType
import com.fluxa.connector.domain.model.PrinterDeviceItem
import com.fluxa.connector.domain.model.PrinterStatus
import com.fluxa.connector.domain.printer.PrintConfig
import com.fluxa.connector.domain.printer.PrintResult
import com.fluxa.connector.domain.printer.PrinterEngine
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException

class FluxaPdfPrintDocumentAdapter(
    private val pdfFile: File,
    private val jobTitle: String,
    private val onProgress: (page: Int, totalPages: Int, progress: Float) -> Unit = { _, _, _ -> }
) : PrintDocumentAdapter() {

    override fun onLayout(
        oldAttributes: PrintAttributes?,
        newAttributes: PrintAttributes?,
        cancellationSignal: CancellationSignal?,
        callback: LayoutResultCallback?,
        extras: Bundle?
    ) {
        if (cancellationSignal?.isCanceled == true) {
            callback?.onLayoutCancelled()
            return
        }

        val pdi = PrintDocumentInfo.Builder(jobTitle)
            .setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT)
            .setPageCount(PrintDocumentInfo.PAGE_COUNT_UNKNOWN)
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
            callback?.onWriteFailed("Null destination descriptor")
            return
        }

        try {
            FileInputStream(pdfFile).use { input ->
                FileOutputStream(destination.fileDescriptor).use { output ->
                    val buffer = ByteArray(16 * 1024)
                    var bytesRead: Int
                    var totalWritten = 0L
                    val totalSize = pdfFile.length()

                    while (input.read(buffer).also { bytesRead = it } != -1) {
                        if (cancellationSignal?.isCanceled == true) {
                            callback?.onWriteCancelled()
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
        } catch (e: Exception) {
            callback?.onWriteFailed("Print write failed: ${e.localizedMessage}")
        }
    }
}

class AndroidPrintFrameworkTransport(
    private val context: Context? = null
) : PrinterEngine {

    override val transportType: PrinterConnectionType = PrinterConnectionType.IPP

    override suspend fun canHandle(printer: PrinterDeviceItem): Boolean {
        return printer.connectionType == PrinterConnectionType.IPP || printer.connectionType == PrinterConnectionType.NETWORK_IP
    }

    override suspend fun checkStatus(printer: PrinterDeviceItem): PrinterStatus {
        return PrinterStatus.ONLINE
    }

    override suspend fun print(
        jobId: String,
        spoolFile: File,
        printer: PrinterDeviceItem,
        config: PrintConfig,
        onProgress: (page: Int, totalPages: Int, progress: Float) -> Unit
    ): PrintResult = withContext(Dispatchers.IO) {
        if (!spoolFile.exists() || spoolFile.length() == 0L) {
            return@withContext PrintResult.Failure(
                jobId = jobId,
                errorCode = "FILE_MISSING",
                message = "Spooled PDF document does not exist on disk",
                transport = transportType
            )
        }

        // Public PrintManager.print() requires an Activity and user confirmation.
        // Never launch it, or fabricate delivery, in this unattended connector.
        PrintResult.Failure(jobId, "AUTOMATIC_PRINT_UNAVAILABLE",
            "DRIVER: Android Print Framework cannot print silently. A documented unattended manufacturer SDK or a supported direct driver is required.", transportType)
    }
}
