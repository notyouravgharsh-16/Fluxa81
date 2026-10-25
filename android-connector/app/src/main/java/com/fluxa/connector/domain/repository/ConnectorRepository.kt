package com.fluxa.connector.domain.repository

import com.fluxa.connector.domain.model.*
import kotlinx.coroutines.flow.Flow

/**
 * Domain repository contract for FLUXA Connector.
 */
interface ConnectorRepository {
    val connectionStatus: Flow<ConnectionStatus>
    val connectorInfo: Flow<ConnectorInfo>
    val jobs: Flow<List<PrintJobItem>>
    val printers: Flow<List<PrinterDeviceItem>>
    val activityLogs: Flow<List<LogEntryItem>>
    val telemetry: Flow<SystemTelemetry>

    suspend fun pairWorkspace(token: String, backendUrl: String): Result<ConnectorInfo>
    suspend fun unpairWorkspace(): Result<Unit>
    suspend fun loadDemoWorkspace(): Result<Unit>
    suspend fun syncCloudNow(): Result<Unit>
    suspend fun discoverPrinters(): Result<Unit> = Result.failure(UnsupportedOperationException("Discovery unavailable"))
    suspend fun configurePrinter(printerId: String, protocol: com.fluxa.connector.domain.printer.PrinterProtocol, rasterWidthDots: Int): Result<Unit> =
        Result.failure(UnsupportedOperationException("Printer configuration unavailable"))
    suspend fun claimAndDownloadJob(jobId: String): Result<PrintJobItem>
    suspend fun triggerTestPrint(device: PrinterDeviceItem? = null): Result<PrintJobItem>
    suspend fun runSelfDiagnosis(): Result<LogEntryItem>
    suspend fun clearSpoolCache(): Result<Long>
    suspend fun cancelJob(jobId: String): Result<Unit>
    suspend fun retryJob(jobId: String): Result<Unit>
    suspend fun printJob(jobId: String): Result<PrintJobItem>
}
