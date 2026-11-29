package com.fluxa.connector.data.repository

import com.fluxa.connector.data.mock.MockDataProvider
import com.fluxa.connector.domain.model.*
import com.fluxa.connector.domain.repository.ConnectorRepository
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

class MockConnectorRepository(
    private val scope: CoroutineScope = CoroutineScope(Dispatchers.Default)
) : ConnectorRepository {

    private val _connectionStatus = MutableStateFlow(ConnectionStatus.CONNECTED)
    override val connectionStatus: Flow<ConnectionStatus> = _connectionStatus.asStateFlow()

    private val _connectorInfo = MutableStateFlow(MockDataProvider.getSampleConnectorInfo())
    override val connectorInfo: Flow<ConnectorInfo> = _connectorInfo.asStateFlow()

    private val _jobs = MutableStateFlow(MockDataProvider.getSampleJobs())
    override val jobs: Flow<List<PrintJobItem>> = _jobs.asStateFlow()

    private val _printers = MutableStateFlow(MockDataProvider.getSamplePrinters())
    override val printers: Flow<List<PrinterDeviceItem>> = _printers.asStateFlow()

    private val _activityLogs = MutableStateFlow(MockDataProvider.getSampleLogs())
    override val activityLogs: Flow<List<LogEntryItem>> = _activityLogs.asStateFlow()

    private val _telemetry = MutableStateFlow(SystemTelemetry())
    override val telemetry: Flow<SystemTelemetry> = _telemetry.asStateFlow()

    private val _useSystemPrintService = MutableStateFlow(false)
    override val useSystemPrintService: Flow<Boolean> = _useSystemPrintService.asStateFlow()

    override suspend fun setUseSystemPrintService(enabled: Boolean): Result<Unit> {
        _useSystemPrintService.value = enabled
        return Result.success(Unit)
    }

    override suspend fun pairWorkspace(token: String, backendUrl: String): Result<ConnectorInfo> {
        delay(600)
        if (token.startsWith("FLX-TOK-") || token.startsWith("fluxa_") || token.length >= 8) {
            val updatedInfo = (_connectorInfo.value as ConnectorInfo).copy(
                organizationName = "Central Apex Print Shop",
                backendUrl = backendUrl,
                lastSyncTimestamp = System.currentTimeMillis()
            )
            _connectorInfo.value = updatedInfo
            _connectionStatus.value = ConnectionStatus.CONNECTED
            return Result.success(updatedInfo)
        }
        return Result.failure(IllegalArgumentException("Invalid token format. Token must match 'FLX-TOK-XXXX-PRN'."))
    }

    override suspend fun unpairWorkspace(): Result<Unit> {
        _connectionStatus.value = ConnectionStatus.UNPAIRED
        return Result.success(Unit)
    }

    override suspend fun loadDemoWorkspace(): Result<Unit> {
        _connectionStatus.value = ConnectionStatus.CONNECTED
        _connectorInfo.value = MockDataProvider.getSampleConnectorInfo()
        _jobs.value = MockDataProvider.getSampleJobs()
        _printers.value = MockDataProvider.getSamplePrinters()
        _activityLogs.value = MockDataProvider.getSampleLogs()
        return Result.success(Unit)
    }

    override suspend fun claimAndDownloadJob(jobId: String): Result<PrintJobItem> {
        _jobs.update { list: List<PrintJobItem> ->
            list.map { item: PrintJobItem ->
                if (item.id == jobId) item.copy(state = JobState.DOWNLOADING, downloadProgress = 0.5f) else item
            }
        }
        delay(400)
        var updatedJob: PrintJobItem? = null
        _jobs.update { list: List<PrintJobItem> ->
            list.map { item: PrintJobItem ->
                if (item.id == jobId) {
                    val j = item.copy(state = JobState.READY, downloadProgress = 1f)
                    updatedJob = j
                    j
                } else item
            }
        }
        return Result.success(updatedJob ?: (_jobs.value as List<PrintJobItem>).first())
    }

    override suspend fun triggerTestPrint(device: PrinterDeviceItem?): Result<PrintJobItem> {
        val targetPrinterName = device?.name ?: _printers.value.firstOrNull { item: PrinterDeviceItem -> true }?.name ?: "Epson TM-T88VI"
        val testJob = PrintJobItem(
            id = "FLX-TEST-${(1000..9999).random()}",
            title = "FLUXA_Terminal_Test_Page.pdf",
            state = JobState.READY,
            copies = 1,
            pages = 1,
            color = true,
            duplex = false,
            mimeType = "application/pdf",
            fileSizeFormatted = "180 KB",
            createdAtFormatted = "Just now",
            printerName = targetPrinterName,
            downloadProgress = 1f
        )

        _jobs.update { list: List<PrintJobItem> -> listOf(testJob) + list }
        return Result.success(testJob)
    }

    override suspend fun syncCloudNow(): Result<Unit> {
        delay(300)
        _connectorInfo.update { info: ConnectorInfo -> info.copy(lastSyncTimestamp = System.currentTimeMillis()) }
        return Result.success(Unit)
    }

    override suspend fun runSelfDiagnosis(): Result<LogEntryItem> {
        val entry = LogEntryItem(
            id = "log_${System.currentTimeMillis()}",
            timestamp = "13:00:00.010",
            level = LogLevel.INFO,
            component = "SelfDiagnosis",
            message = "All subsystems operational: TLS 1.3 OK, Keystore OK, Spool OK."
        )
        _activityLogs.update { list: List<LogEntryItem> -> listOf(entry) + list }
        return Result.success(entry)
    }

    override suspend fun clearSpoolCache(): Result<Long> {
        return Result.success(0L)
    }

    override suspend fun cancelJob(jobId: String): Result<Unit> {
        _jobs.update { list: List<PrintJobItem> ->
            list.map { item: PrintJobItem ->
                if (item.id == jobId) item.copy(state = JobState.CANCELLED) else item
            }
        }
        return Result.success(Unit)
    }

    override suspend fun retryJob(jobId: String): Result<Unit> {
        _jobs.update { list: List<PrintJobItem> ->
            list.map { item: PrintJobItem ->
                if (item.id == jobId) item.copy(state = JobState.QUEUED, errorCode = null, errorMessage = null) else item
            }
        }
        return Result.success(Unit)
    }

    override suspend fun printJob(jobId: String): Result<PrintJobItem> {
        var updated: PrintJobItem? = null
        _jobs.update { list: List<PrintJobItem> ->
            list.map { item: PrintJobItem ->
                if (item.id == jobId) {
                    val comp = item.copy(state = JobState.COMPLETED)
                    updated = comp
                    comp
                } else item
            }
        }
        return if (updated != null) Result.success(updated!!) else Result.failure(Exception("Job not found"))
    }
}
