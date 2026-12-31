package com.fluxa.connector.domain.printer

import com.fluxa.connector.domain.model.PrinterConnectionType
import com.fluxa.connector.domain.model.PrinterDeviceItem
import com.fluxa.connector.domain.model.PrinterStatus
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flowOf
import java.io.File

data class PrinterCapabilities(
    val protocol: PrinterProtocol = PrinterProtocol.AUTO,
    val documentFormats: Set<String> = emptySet(),
    val colorSupported: Boolean? = null,
    val duplexSupported: Boolean? = null,
    val supportedSides: Set<String> = emptySet(),
    val supportedColorModes: Set<String> = emptySet(),
    val supportedMedia: Set<String> = emptySet(),
    val supportedResolutionsDpi: Set<String> = emptySet(),
    val maxCopies: Int? = null,
    val isAcceptingJobs: Boolean? = null,
    val printerState: Int? = null,
    val printerStateReasons: Set<String> = emptySet(),
    val makeAndModel: String? = null
)

data class PrintConfig(
    val copies: Int = 1,
    val color: Boolean = false,
    val duplex: Boolean = false,
    val pageRange: String? = null,
    val paperSize: String = "A4",
    val orientation: String = "PORTRAIT",
    // Filled by the driver after inspecting the bytes and printer capabilities.
    val documentFormat: String = "application/pdf"
)

sealed class PrintResult {
    data class Success(
        val jobId: String,
        val pagesPrinted: Int,
        val transport: PrinterConnectionType,
        val bytesTransferred: Long,
        val details: String = "Printed successfully",
        val physicalCompletionConfirmed: Boolean = false,
        val spoolerJobId: String? = null
    ) : PrintResult()

    data class Failure(
        val jobId: String,
        val errorCode: String,
        val message: String,
        val transport: PrinterConnectionType,
        val isRetryable: Boolean = false,
        val cause: Throwable? = null,
        val deliveryUncertain: Boolean = false
    ) : PrintResult()
}

/**
 * Transport-agnostic printer engine interface.
 */
interface PrinterEngine {
    val transportType: PrinterConnectionType

    suspend fun canHandle(printer: PrinterDeviceItem): Boolean

    suspend fun checkStatus(printer: PrinterDeviceItem): PrinterStatus

    suspend fun discoverCapabilities(printer: PrinterDeviceItem): PrinterCapabilities = PrinterDriver.configuredCapabilities(printer)

    suspend fun print(
        jobId: String,
        spoolFile: File,
        printer: PrinterDeviceItem,
        config: PrintConfig,
        onProgress: (page: Int, totalPages: Int, progress: Float) -> Unit = { _, _, _ -> }
    ): PrintResult
}

/**
 * Discovery repository interface for managing hardware printer enumeration.
 */
interface PrinterDiscoveryRepository {
    val discoveredPrinters: Flow<List<PrinterDeviceItem>>
    val defaultPrinter: Flow<PrinterDeviceItem?>
    val discoveryWarning: Flow<String?> get() = flowOf(null)

    suspend fun scanPrinters(): Result<List<PrinterDeviceItem>>
    suspend fun setDefaultPrinter(printerId: String): Result<Unit>
    suspend fun configurePrinter(printerId: String, protocol: PrinterProtocol, rasterWidthDots: Int): Result<Unit> =
        Result.failure(UnsupportedOperationException("Printer configuration is not supported by this repository"))
    suspend fun addOrUpdateManualPrinter(
        host: String,
        protocol: PrinterProtocol,
        port: Int,
        displayName: String? = null,
        existingId: String? = null
    ): Result<PrinterDeviceItem> =
        Result.failure(UnsupportedOperationException("Manual printer management is not supported by this repository"))
    suspend fun removeManualPrinter(printerId: String): Result<Unit> =
        Result.failure(UnsupportedOperationException("Manual printer management is not supported by this repository"))
    suspend fun getPrinterById(printerId: String): PrinterDeviceItem?
    suspend fun testConnection(printer: PrinterDeviceItem): Result<PrinterStatus>
}

/**
 * Printer execution repository contract.
 */
interface PrinterPrintRepository {
    suspend fun dispatchPrintJob(
        jobId: String,
        spoolFile: File,
        printer: PrinterDeviceItem,
        config: PrintConfig,
        onProgress: (page: Int, totalPages: Int, progress: Float) -> Unit = { _, _, _ -> }
    ): PrintResult
}
