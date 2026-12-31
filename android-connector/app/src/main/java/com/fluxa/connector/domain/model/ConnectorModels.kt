package com.fluxa.connector.domain.model

enum class ConnectionStatus {
    UNPAIRED,
    CONNECTING,
    CONNECTED,
    RECONNECTING,
    ERROR
}

enum class JobState {
    RECEIVED,
    QUEUED,
    CLAIMING,
    CLAIMED,
    DOWNLOADING,
    VERIFYING,
    PROCESSING,
    WAITING_FOR_PRINTER,
    READY,
    PRINTING,
    COMPLETED,
    FAILED,
    CANCELLED
}

// Backward compatibility alias for UI where needed
typealias JobStatus = JobState

enum class PrinterStatus {
    ONLINE,
    OFFLINE,
    BUSY,
    MAINTENANCE,
    PAUSED,
    ERROR
}

/**
 * Capability-driven readiness stages separating discovery from print readiness.
 */
enum class PrinterReadinessState {
    DISCOVERED,
    REACHABLE,
    CONFIGURED,
    READY,
    BUSY,
    OFFLINE,
    UNSUPPORTED,
    DRIVER_REQUIRED
}

/**
 * Ordered file metadata and local spool integrity state for multi-file print jobs.
 */
data class PrintJobFileItem(
    val id: String,
    val fileIndex: Int,
    val fileName: String,
    val mimeType: String,
    val fileSize: Long = 0L,
    val checksumSha256: String? = null,
    val calculatedSha256: String? = null,
    val downloadUrl: String? = null,
    val localSpoolPath: String? = null,
    val verified: Boolean = false
)

enum class PrinterConnectionType {
    NETWORK_IP,
    IPP,
    USB_OTG,
    BLUETOOTH_SPP
}

enum class LogLevel {
    INFO,
    WARN,
    ERROR,
    CLOUD,
    SPOOLER
}

data class ConnectorInfo(
    val connectorId: String,
    val organizationId: String,
    val organizationName: String,
    val hostname: String = "Android-Terminal",
    val ipAddress: String = "",
    val version: String = "1.0.0",
    val uptimeSeconds: Long = 3600L,
    val backendUrl: String = "https://fluxa16.vercel.app",
    val lastSyncTimestamp: Long = System.currentTimeMillis()
)

data class PrintJobItem(
    val id: String,
    val title: String,
    val state: JobState = JobState.QUEUED,
    val copies: Int = 1,
    val pages: Int = 1,
    val color: Boolean = false,
    val duplex: Boolean = false,
    val mimeType: String = "application/pdf",
    val fileSizeFormatted: String = "Unknown size",
    val totalBytes: Long = 0L,
    val downloadedBytes: Long = 0L,
    val downloadProgress: Float = 0f,
    val checksumSha256: String? = null,
    val calculatedSha256: String? = null,
    val downloadUrl: String? = null,
    val localSpoolPath: String? = null,
    val printerName: String? = null,
    val errorCode: String? = null,
    val errorMessage: String? = null,
    val attemptCount: Int = 0,
    val createdAtFormatted: String = "Recent",
    val updatedAtTimestamp: Long = System.currentTimeMillis(),
    val files: List<PrintJobFileItem> = emptyList(),
    val targetPrinterId: String? = null,
    val targetMacAddress: String? = null,
    val targetIpAddress: String? = null,
    val printAttemptId: String? = null,
    val spoolerJobId: String? = null,
    val isPhysicalOutcomeUncertain: Boolean = false,
    val paperSize: String = "A4",
    val orientation: String = "PORTRAIT",
    val pageRange: String? = null
) {
    // UI compatibility getters
    val status: JobState get() = state
    val progress: Float get() = downloadProgress
    val errorReason: String? get() = errorMessage
    val isFileAvailable: Boolean
        get() = if (files.isNotEmpty()) {
            files.all { !it.localSpoolPath.isNullOrBlank() && java.io.File(it.localSpoolPath).exists() && it.verified }
        } else {
            !localSpoolPath.isNullOrBlank() && java.io.File(localSpoolPath).exists()
        }
    val isPreviewAvailable: Boolean get() = isFileAvailable
}

data class PrinterDeviceItem(
    val id: String,
    val name: String,
    val brand: String,
    val model: String,
    val connectionType: PrinterConnectionType,
    val status: PrinterStatus,
    val ipAddress: String? = null,
    val macAddress: String,
    val isDefault: Boolean = false,
    val paperLevelPercent: Int? = null,
    val inkLevelPercent: Int? = null,
    val healthPercent: Int = 100,
    val port: Int? = null,
    val resourcePath: String = "/ipp/print",
    val protocol: com.fluxa.connector.domain.printer.PrinterProtocol = com.fluxa.connector.domain.printer.PrinterProtocol.AUTO,
    val documentFormats: Set<String> = emptySet(),
    val rasterWidthDots: Int = 576,
    val secure: Boolean = false,
    val bluetoothClassMajor: Int? = null,
    val bluetoothHasRenderService: Boolean = false,
    val bluetoothServiceUuids: Set<String> = emptySet(),
    val readinessState: PrinterReadinessState = PrinterReadinessState.DISCOVERED,
    val readinessReason: String? = null,
    val usbVendorId: Int? = null,
    val usbProductId: Int? = null,
    val usbSerialNumber: String? = null,
    val capabilities: com.fluxa.connector.domain.printer.PrinterCapabilities? = null,
    val isManual: Boolean = false
)

data class LogEntryItem(
    val id: String,
    val timestamp: String,
    val level: LogLevel,
    val component: String,
    val message: String
)

data class SystemTelemetry(
    val ramUsedMb: Int = 0,
    val ramTotalMb: Int = 0,
    val batteryPercent: Int = 0,
    val isCharging: Boolean = false,
    val networkType: String = "Unknown",
    val spoolUsageBytes: Long = 0L,
    val signalDbm: Int? = null
)
