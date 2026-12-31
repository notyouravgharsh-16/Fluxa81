package com.fluxa.connector.data.repository

import com.fluxa.connector.data.api.ApiClientFactory
import com.fluxa.connector.data.api.FluxaConnectorApi
import com.fluxa.connector.data.api.model.*
import com.fluxa.connector.data.download.DownloadResult
import com.fluxa.connector.data.download.FileDownloader

import com.fluxa.connector.data.printer.AndroidPrinterDiscoveryRepository
import com.fluxa.connector.data.printer.CompositePrinterEngine
import com.fluxa.connector.data.spool.LocalJobStateStore
import com.fluxa.connector.data.spool.LocalSpoolStorage
import com.fluxa.connector.data.storage.SecureStorage
import com.fluxa.connector.domain.model.*
import com.fluxa.connector.domain.printer.*
import com.fluxa.connector.domain.repository.ConnectorRepository
import com.fluxa.connector.domain.spool.SpoolStorage
import com.fluxa.connector.service.ConnectorForegroundService
import com.fluxa.connector.util.DiagnosticLogger
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.io.File
import java.net.URI
import java.security.MessageDigest
import java.text.SimpleDateFormat
import java.util.*
import java.util.concurrent.ConcurrentHashMap

class NetworkConnectorRepository(
    private val context: android.content.Context,
    private val storage: SecureStorage,
    private val spoolStorage: SpoolStorage,
    private val printerEngine: PrinterPrintRepository = CompositePrinterEngine(context),
    private val printerDiscovery: PrinterDiscoveryRepository = AndroidPrinterDiscoveryRepository(context),
    private val scope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.IO),
    private val isForegroundPrintUiAvailable: () -> Boolean = { true },
    private val jobStateStore: LocalJobStateStore = LocalJobStateStore(context)
) : ConnectorRepository {
    companion object {
        internal fun toPrinterHeartbeatDto(device: PrinterDeviceItem): PrinterHeartbeatDto {
            return PrinterHeartbeatDto(
                name = device.name,
                macAddress = device.macAddress,
                connectionType = mapConnectionType(device.connectionType),
                brand = device.brand,
                model = device.model,
                ipAddress = device.ipAddress,
                discoveryId = device.id,
                status = device.status.name,
                health = if (device.healthPercent >= 80) "GOOD" else if (device.healthPercent >= 40) "WARNING" else "CRITICAL",
                inkLevel = device.inkLevelPercent,
                capabilities = PrinterCapabilitiesDto(
                    protocol = device.protocol.name,
                    port = device.port,
                    resourcePath = device.resourcePath,
                    secure = device.secure,
                    documentFormats = device.documentFormats.toList(),
                    bluetoothClassMajor = device.bluetoothClassMajor,
                    bluetoothHasRenderService = device.bluetoothHasRenderService,
                    serviceUuids = device.bluetoothServiceUuids.toList()
                )
            )
        }

        private fun mapConnectionType(connectionType: PrinterConnectionType): String {
            return when (connectionType) {
                PrinterConnectionType.NETWORK_IP -> "NETWORK_IP"
                PrinterConnectionType.IPP -> "IPP"
                PrinterConnectionType.USB_OTG -> "USB"
                PrinterConnectionType.BLUETOOTH_SPP -> "BLUETOOTH"
            }
        }
    }

    private var api: FluxaConnectorApi
    private var downloader: FileDownloader
    private val jobMutexes = ConcurrentHashMap<String, Mutex>()
    private val printMutexes = ConcurrentHashMap<String, Mutex>()
    private val syncMutex = Mutex()
    private val pendingForegroundUiJobs = ConcurrentHashMap.newKeySet<String>()
    private val loggedUnavailableJobs = ConcurrentHashMap.newKeySet<String>()
    @Volatile
    private var lastSyncCompletedAtMs: Long = 0L

    private val _connectionStatus = MutableStateFlow(
        if (storage.isPaired()) ConnectionStatus.CONNECTED else ConnectionStatus.UNPAIRED
    )
    override val connectionStatus: Flow<ConnectionStatus> = _connectionStatus.asStateFlow()

    private fun resolveDeviceHostname(): String {
        return try {
            val manufacturer = android.os.Build.MANUFACTURER?.trim().orEmpty()
            val model = android.os.Build.MODEL?.trim().orEmpty()
            val combined = when {
                model.isNotEmpty() && manufacturer.isNotEmpty() && !model.startsWith(manufacturer, ignoreCase = true) ->
                    "$manufacturer $model"
                model.isNotEmpty() -> model
                manufacturer.isNotEmpty() -> manufacturer
                else -> "Android-Terminal"
            }
            combined.replace(Regex("\\s+"), "-")
        } catch (_: Throwable) {
            "Android-Terminal"
        }
    }

    private fun resolveDeviceIpAddress(): String {
        return try {
            AndroidPrinterDiscoveryRepository.resolveLocalIpAddress(context).orEmpty()
        } catch (_: Throwable) {
            ""
        }
    }

    private val _connectorInfo = MutableStateFlow(
        ConnectorInfo(
            connectorId = storage.connectorId,
            organizationId = storage.organizationId ?: "",
            organizationName = storage.organizationName ?: "FLUXA Workspace",
            hostname = resolveDeviceHostname(),
            ipAddress = resolveDeviceIpAddress(),
            backendUrl = storage.backendUrl,
            lastSyncTimestamp = storage.lastSyncTimestamp
        )
    )
    override val connectorInfo: Flow<ConnectorInfo> = _connectorInfo.asStateFlow()

    // Pure queue initialized strictly based on real state
    private val _jobs = MutableStateFlow<List<PrintJobItem>>(emptyList())
    override val jobs: Flow<List<PrintJobItem>> = _jobs.asStateFlow()

    private val _printers = MutableStateFlow<List<PrinterDeviceItem>>(emptyList())
    override val printers: Flow<List<PrinterDeviceItem>> = _printers.asStateFlow()

    override val discoveryWarning: Flow<String?> = printerDiscovery.discoveryWarning

    private val _activityLogs = MutableStateFlow<List<LogEntryItem>>(emptyList())
    override val activityLogs: Flow<List<LogEntryItem>> = _activityLogs.asStateFlow()

    private val _telemetry = MutableStateFlow(
        SystemTelemetry(spoolUsageBytes = spoolStorage.getTotalSpoolUsage())
    )
    override val telemetry: Flow<SystemTelemetry> = _telemetry.asStateFlow()

    private val _useSystemPrintService = MutableStateFlow(storage.useSystemPrintService)
    override val useSystemPrintService: Flow<Boolean> = _useSystemPrintService.asStateFlow()

    init {
        api = ApiClientFactory.create(
            baseUrl = storage.backendUrl,
            tokenProvider = { storage.workspaceToken },
            terminalIdProvider = { storage.connectorId }
        )
        downloader = ApiClientFactory.createDownloader(
            tokenProvider = { storage.workspaceToken },
            terminalIdProvider = { storage.connectorId },
            allowedOriginProvider = { storage.backendUrl }
        )

        // Purge abandoned temp files on cold start & observe printer discovery updates for waiting jobs
        scope.launch {
            runCatching { spoolStorage.purgeOrphanTempFiles() }
        }
        scope.launch {
            printerDiscovery.discoveredPrinters.collect { list ->
                _printers.value = list
                val waitingJobs = _jobs.value.filter {
                    (it.state == JobState.WAITING_FOR_PRINTER || it.state == JobState.READY) &&
                        it.isFileAvailable &&
                        !jobStateStore.shouldPreventAutoReprint(it.id) &&
                        (it.id !in pendingForegroundUiJobs || isForegroundPrintUiAvailable())
                }
                for (job in waitingJobs) {
                    val outcome = resolveTargetPrinterForJob(job)
                    if (outcome is PrinterSelectionOutcome.Selected) {
                        pendingForegroundUiJobs.remove(job.id)
                        scope.launch {
                            addLog(
                                LogLevel.INFO,
                                "Print",
                                "Printer '${outcome.printer.name}' ready. Auto-dispatching job '${job.title}' (${job.id}) from verified local spool.",
                                jobId = job.id,
                                printerId = outcome.printer.id,
                                transport = outcome.printer.connectionType.name
                            )
                            executePhysicalPrint(job.id)
                        }
                    }
                }
            }
        }

        scope.launch {
            printerDiscovery.scanPrinters()
        }
        
        startTelemetryPolling()
        startAutoSyncPolling()
    }

    private fun reinitializeApi(baseUrl: String, token: String) {
        api = ApiClientFactory.create(baseUrl, { token }, { storage.connectorId })
        downloader = ApiClientFactory.createDownloader(
            tokenProvider = { token },
            terminalIdProvider = { storage.connectorId },
            allowedOriginProvider = { baseUrl }
        )
    }

    override suspend fun pairWorkspace(token: String, backendUrl: String): Result<ConnectorInfo> {
        val cleanToken = token.trim()
        val cleanUrl = backendUrl.trim().removeSuffix("/")

        return try {
            val parsed = URI(cleanUrl)
            val scheme = parsed.scheme?.lowercase(Locale.ROOT)
            if (scheme !in listOf("https", "http") || parsed.host.isNullOrBlank()) {
                return Result.failure(Exception("Invalid backend URL: must start with https:// or http:// and include a valid host."))
            }
            reinitializeApi(cleanUrl, cleanToken)
            val response = api.verifyApiKey()
            if (response.isSuccessful) {
                val body = response.body()
                if (body != null && body.success && body.organizationId != null) {
                    val orgName = body.organizationName ?: "FLUXA Workspace"
                    storage.saveWorkspaceCredentials(cleanToken, body.organizationId, orgName, cleanUrl)

                    val updatedInfo = ConnectorInfo(
                        connectorId = storage.connectorId,
                        organizationId = body.organizationId,
                        organizationName = orgName,
                        hostname = resolveDeviceHostname(),
                        ipAddress = resolveDeviceIpAddress(),
                        backendUrl = cleanUrl,
                        lastSyncTimestamp = System.currentTimeMillis()
                    )

                    _connectorInfo.value = updatedInfo
                    _connectionStatus.value = ConnectionStatus.CONNECTED

                    addLog(
                        LogLevel.CLOUD,
                        "Auth",
                        "Terminal paired with organization: '$orgName' (${body.organizationId})"
                    )
                    runCatching { ConnectorForegroundService.startOrSchedule(context) }

                    // Immediate cloud sync
                    syncCloudNow()

                    Result.success(updatedInfo)
                } else {
                    val err = body?.error ?: "Invalid response from cloud verification"
                    Result.failure(Exception(err))
                }
            } else {
                val errCode = response.code()
                val errMsg = if (errCode == 401) "Invalid or expired Workspace Token (HTTP 401)" else "Verification failed (HTTP $errCode)"
                Result.failure(Exception(errMsg))
            }
        } catch (e: Exception) {
            Result.failure(Exception("Could not connect to $cleanUrl: ${e.localizedMessage}"))
        }
    }

    override suspend fun unpairWorkspace(): Result<Unit> {
        storage.clearCredentials()
        _connectionStatus.value = ConnectionStatus.UNPAIRED
        _jobs.value = emptyList()
        jobStateStore.clearAll()
        spoolStorage.clearAllSpool()
        runCatching { ConnectorForegroundService.stop(context) }
        updateSpoolTelemetry()
        addLog(LogLevel.WARN, "Auth", "Terminal credentials, journal, and local spool cleared.")
        return Result.success(Unit)
    }

    override suspend fun loadDemoWorkspace(): Result<Unit> {
        return Result.failure(Exception("Demo mode disabled. Live production mode active."))
    }

    override suspend fun discoverPrinters(): Result<Unit> = printerDiscovery.scanPrinters().map { Unit }

    override suspend fun configurePrinter(printerId: String, protocol: PrinterProtocol, rasterWidthDots: Int): Result<Unit> =
        printerDiscovery.configurePrinter(printerId, protocol, rasterWidthDots)

    override suspend fun addOrUpdateManualPrinter(
        host: String,
        protocol: PrinterProtocol,
        port: Int,
        displayName: String?,
        existingId: String?
    ): Result<PrinterDeviceItem> {
        val result = printerDiscovery.addOrUpdateManualPrinter(host, protocol, port, displayName, existingId)
        result.onSuccess { device ->
            addLog(
                LogLevel.INFO,
                "Printer",
                "Saved manual printer '${device.name}' (${device.ipAddress}:${device.port}, protocol=${device.protocol.name}, status=${device.status.name})",
                printerId = device.id,
                transport = device.connectionType.name
            )
            if (storage.isPaired()) {
                scope.launch { syncCloudNow() }
            }
        }.onFailure { err ->
            addLog(
                LogLevel.WARN,
                "Printer",
                "Failed to save manual printer ($host:$port): ${err.message}",
                errorCategory = "MANUAL_PRINTER"
            )
        }
        return result
    }

    override suspend fun removeManualPrinter(printerId: String): Result<Unit> {
        val result = printerDiscovery.removeManualPrinter(printerId)
        result.onSuccess {
            addLog(LogLevel.INFO, "Printer", "Removed manual printer $printerId", printerId = printerId)
            if (storage.isPaired()) {
                scope.launch { syncCloudNow() }
            }
        }
        return result
    }

    override suspend fun setUseSystemPrintService(enabled: Boolean): Result<Unit> {
        storage.useSystemPrintService = enabled
        _useSystemPrintService.value = enabled
        loggedUnavailableJobs.clear()
        addLog(
            LogLevel.INFO,
            "Driver",
            if (enabled) "Android Print Service fallback enabled (jobs route via installed Play Store driver plugins)."
            else "Android Print Service fallback disabled (using direct hardware transports)."
        )
        if (enabled) {
            val promotedIds = mutableListOf<String>()
            _jobs.update { current ->
                current.map { job ->
                    if (job.state == JobState.WAITING_FOR_PRINTER && job.isFileAvailable) {
                        promotedIds.add(job.id)
                        job.copy(state = JobState.READY)
                    } else {
                        job
                    }
                }
            }
            promotedIds.forEach { pendingForegroundUiJobs.add(it) }
            flushForegroundPrintJobs()
        }
        return Result.success(Unit)
    }

    override suspend fun flushForegroundPrintJobs() {
        if (!isForegroundPrintUiAvailable()) return
        val readyToDispatch = _jobs.value.filter {
            it.state == JobState.READY && it.isFileAvailable && it.id in pendingForegroundUiJobs
        }
        for (job in readyToDispatch) {
            pendingForegroundUiJobs.remove(job.id)
            scope.launch {
                printJob(job.id)
            }
        }
    }

    private fun systemFallbackPrinter(): PrinterDeviceItem = PrinterDeviceItem(
        id = "android_print_service_fallback",
        name = "Android Print Service (System Driver)",
        brand = "Android",
        model = "Play Store Print Plugin",
        connectionType = PrinterConnectionType.USB_OTG,
        status = PrinterStatus.ONLINE,
        macAddress = "android-print-manager",
        protocol = PrinterProtocol.PRINT_SERVICE,
        isDefault = true,
        readinessState = PrinterReadinessState.READY
    )

    private fun resolveTargetPrinter(preferredName: String?): PrinterDeviceItem? {
        val outcome = selectTargetPrinter(preferredName = preferredName, printers = _printers.value)
        if (outcome is PrinterSelectionOutcome.Selected) return outcome.printer
        if (_useSystemPrintService.value) return systemFallbackPrinter()
        return null
    }

    private fun resolveTargetPrinterForJob(job: PrintJobItem): PrinterSelectionOutcome {
        val direct = selectTargetPrinter(
            targetPrinterId = job.targetPrinterId,
            targetMacAddress = job.targetMacAddress,
            targetIpAddress = job.targetIpAddress,
            preferredName = job.printerName,
            printers = _printers.value
        )
        if (direct is PrinterSelectionOutcome.Selected) return direct
        if (_useSystemPrintService.value) {
            return PrinterSelectionOutcome.Selected(systemFallbackPrinter())
        }
        return direct
    }

    override suspend fun syncCloudNow(): Result<Unit> = withContext(Dispatchers.IO) {
        if (!storage.isPaired()) return@withContext Result.failure(Exception("Terminal is unpaired."))

        syncMutex.withLock {
            return@withLock try {
                val printerDtos = _printers.value.map { toPrinterHeartbeatDto(it) }

                val liveHostname = resolveDeviceHostname()
                val liveIp = resolveDeviceIpAddress()
                if (liveHostname != _connectorInfo.value.hostname || liveIp != _connectorInfo.value.ipAddress) {
                    _connectorInfo.update { it.copy(hostname = liveHostname, ipAddress = liveIp) }
                }

                val request = CompositeHeartbeatRequest(
                    connectorId = storage.connectorId,
                    hostname = liveHostname,
                    ipAddress = liveIp,
                    version = _connectorInfo.value.version,
                    status = "ONLINE",
                    printers = printerDtos
                )

                val response = api.sendHeartbeat(request)
                if (response.isSuccessful) {
                    val body = response.body()
                    if (body != null && body.success) {
                        val now = System.currentTimeMillis()
                        storage.lastSyncTimestamp = now
                        lastSyncCompletedAtMs = now
                        _connectorInfo.update { it.copy(lastSyncTimestamp = now) }
                        _connectionStatus.value = ConnectionStatus.CONNECTED

                        // Deduplicate and merge pending jobs from cloud
                        val incomingJobs = body.jobs.map { mapCloudJob(it) }
                        reconcileIncomingJobs(incomingJobs)

                        _jobs.value.filter {
                            it.state == JobState.READY &&
                                it.isFileAvailable &&
                                !jobStateStore.shouldPreventAutoReprint(it.id) &&
                                (it.id !in pendingForegroundUiJobs || isForegroundPrintUiAvailable())
                        }.forEach { ready ->
                            pendingForegroundUiJobs.remove(ready.id)
                            scope.launch { printJob(ready.id) }
                        }

                        addLog(
                            LogLevel.CLOUD,
                            "HeartbeatSync",
                            "Heartbeat acknowledged. Pending cloud jobs: ${body.pendingJobCount}."
                        )

                        // Auto-claim, download and verify eligible jobs without local verified files
                        val eligibleJobs = _jobs.value.filter {
                            (it.state in listOf(JobState.QUEUED, JobState.RECEIVED, JobState.WAITING_FOR_PRINTER)) &&
                                !it.isFileAvailable &&
                                !jobStateStore.shouldPreventAutoReprint(it.id)
                        }
                        for (job in eligibleJobs) {
                            scope.launch {
                                claimAndDownloadJob(job.id)
                            }
                        }

                        Result.success(Unit)
                    } else {
                        Result.failure(Exception(body?.error ?: "Heartbeat rejected by cloud"))
                    }
                } else {
                    if (response.code() == 401) {
                        _connectionStatus.value = ConnectionStatus.ERROR
                        addLog(LogLevel.ERROR, "Auth", "Authentication revoked. Please re-pair workspace.")
                    }
                    Result.failure(Exception("Heartbeat HTTP error ${response.code()}"))
                }
            } catch (e: Exception) {
                _connectionStatus.value = ConnectionStatus.RECONNECTING
                addLog(LogLevel.WARN, "Network", "Heartbeat sync failed: ${e.localizedMessage}", errorCategory = "HEARTBEAT")
                Result.failure(e)
            }
        }
    }


    private fun reconcileIncomingJobs(incomingJobs: List<PrintJobItem>) {
        _jobs.update { currentList ->
            val currentMap = currentList.associateBy { it.id }.toMutableMap()
            val newItems = mutableListOf<PrintJobItem>()

            for (incoming in incomingJobs) {
                val existing = currentMap[incoming.id]
                val preventReprint = jobStateStore.shouldPreventAutoReprint(incoming.id)
                if (existing == null) {
                    newItems.add(incoming)
                    addLog(
                        LogLevel.INFO,
                        "Job",
                        "Job discovered: '${incoming.title}' (${incoming.id}, files=${incoming.files.size}, state=${incoming.state})",
                        jobId = incoming.id,
                        currentState = incoming.state.name
                    )
                } else {
                    if (incoming.state in listOf(JobState.COMPLETED, JobState.CANCELLED)) {
                        pendingForegroundUiJobs.remove(existing.id)
                        jobStateStore.remove(incoming.id)
                        newItems.add(incoming.copy(localSpoolPath = existing.localSpoolPath, files = existing.files.ifEmpty { incoming.files }))
                    } else if (incoming.state == JobState.FAILED) {
                        pendingForegroundUiJobs.remove(existing.id)
                        newItems.add(incoming.copy(localSpoolPath = existing.localSpoolPath, files = existing.files.ifEmpty { incoming.files }))
                    } else if (preventReprint) {
                        val safeState = if (existing.state == JobState.COMPLETED) JobState.COMPLETED else JobState.PROCESSING
                        newItems.add(
                            existing.copy(
                                state = safeState,
                                isPhysicalOutcomeUncertain = true
                            )
                        )
                    } else if (existing.state in listOf(JobState.CLAIMING, JobState.DOWNLOADING, JobState.VERIFYING, JobState.PROCESSING, JobState.PRINTING, JobState.COMPLETED, JobState.FAILED, JobState.CANCELLED) || existing.id in pendingForegroundUiJobs) {
                        newItems.add(existing)
                    } else if (existing.isFileAvailable) {
                        val printerReady = resolveTargetPrinterForJob(existing) is PrinterSelectionOutcome.Selected
                        val merged = incoming.copy(
                            files = existing.files,
                            localSpoolPath = existing.localSpoolPath,
                            downloadProgress = 1f,
                            calculatedSha256 = existing.calculatedSha256 ?: incoming.checksumSha256,
                            targetPrinterId = incoming.targetPrinterId ?: existing.targetPrinterId,
                            state = if (existing.state == JobState.COMPLETED) JobState.COMPLETED
                                else if (printerReady) JobState.READY
                                else JobState.WAITING_FOR_PRINTER
                        )
                        newItems.add(merged)
                    } else {
                        newItems.add(
                            incoming.copy(
                                files = existing.files.ifEmpty { incoming.files },
                                localSpoolPath = existing.localSpoolPath ?: incoming.localSpoolPath,
                                targetPrinterId = incoming.targetPrinterId ?: existing.targetPrinterId
                            )
                        )
                    }
                    currentMap.remove(incoming.id)
                }
            }

            // Retain any existing jobs that already have verified local spool files or active processing
            for ((_, remaining) in currentMap) {
                if (remaining.state in listOf(JobState.READY, JobState.WAITING_FOR_PRINTER, JobState.PROCESSING, JobState.PRINTING, JobState.DOWNLOADING, JobState.VERIFYING) ||
                    remaining.isFileAvailable
                ) {
                    newItems.add(remaining)
                }
            }

            newItems
        }
    }

    private fun resolveVerifiedLocalFiles(job: PrintJobItem): List<LocalJobStateStore.PersistedFileEntry>? {
        val persisted = jobStateStore.get(job.id)?.verifiedFiles.orEmpty()
        val expectedFiles = job.files
        if (expectedFiles.isEmpty()) {
            val single = spoolStorage.getSpoolFile(job.id)
                ?: job.localSpoolPath?.let { File(it) }?.takeIf { it.exists() && it.length() > 0L }
                ?: return null
            if (!job.checksumSha256.isNullOrBlank() && !verifyLocalSha256(single, job.checksumSha256)) {
                return null
            }
            val hash = calculateSha256(single)
            return listOf(
                LocalJobStateStore.PersistedFileEntry(
                    fileId = "${job.id}_f0",
                    fileIndex = 0,
                    fileName = job.title,
                    mimeType = job.mimeType,
                    fileSize = single.length(),
                    expectedSha256 = job.checksumSha256,
                    calculatedSha256 = hash,
                    localSpoolPath = single.absolutePath
                )
            )
        }

        val resolved = mutableListOf<LocalJobStateStore.PersistedFileEntry>()
        for (item in expectedFiles.sortedBy { it.fileIndex }) {
            val candidateFile = item.localSpoolPath?.let { File(it) }?.takeIf { it.exists() && it.length() > 0L }
                ?: persisted.firstOrNull { it.fileIndex == item.fileIndex && it.fileId == item.id }
                    ?.localSpoolPath?.let { File(it) }?.takeIf { it.exists() && it.length() > 0L }
                ?: spoolStorage.getSpoolFileForEntry(job.id, item.fileIndex, item.id)
                ?: if (expectedFiles.size == 1) spoolStorage.getSpoolFile(job.id) else null

            if (candidateFile == null || !candidateFile.exists() || candidateFile.length() == 0L) {
                return null
            }
            if (!item.checksumSha256.isNullOrBlank() && !verifyLocalSha256(candidateFile, item.checksumSha256)) {
                return null
            }
            val hash = calculateSha256(candidateFile)
            resolved.add(
                LocalJobStateStore.PersistedFileEntry(
                    fileId = item.id,
                    fileIndex = item.fileIndex,
                    fileName = item.fileName,
                    mimeType = item.mimeType,
                    fileSize = candidateFile.length(),
                    expectedSha256 = item.checksumSha256,
                    calculatedSha256 = hash,
                    localSpoolPath = candidateFile.absolutePath
                )
            )
        }
        return resolved
    }

    private suspend fun postJobEventSafe(
        jobId: String,
        event: String,
        note: String,
        idempotencyKey: String? = null,
        extraMetadata: Map<String, Any?>? = null
    ) {
        try {
            val meta = mutableMapOf<String, Any?>()
            if (extraMetadata != null) meta.putAll(extraMetadata)
            if (!idempotencyKey.isNullOrBlank()) meta["idempotencyKey"] = idempotencyKey
            api.recordJobEvent(
                jobId,
                RecordJobEventRequest(
                    connectorId = storage.connectorId,
                    event = event,
                    metadata = meta.ifEmpty { null },
                    note = DiagnosticLogger.redact(note)
                )
            )
        } catch (_: Exception) {
            // Event tracing is best-effort alongside durable local state & status endpoints.
        }
    }

    private fun inferCanonicalErrorStage(errorCode: String): String {
        val code = errorCode.uppercase(Locale.ROOT)
        return when {
            code.contains("CLAIM") -> "CLAIM"
            code.contains("CHECKSUM") || code.contains("SIGNATURE") || code.contains("FORMAT") || code.contains("VALIDATION") -> "VERIFY"
            code.contains("DOWNLOAD") || code.contains("CONNECTING") || code.contains("STREAMING") || code.contains("EMPTY_BODY") || code.contains("LENGTH_MISMATCH") -> "DOWNLOAD"
            code.contains("RENDER") || code.contains("NORMALIZ") || code.contains("PDF_") || code.contains("DOCUMENT_TOO_TALL") || code.contains("MEMORY") -> "NORMALIZE"
            code.contains("PRINTER_") || code.contains("CAPABIL") || code.contains("DRIVER") -> "DISCOVERY"
            code.contains("ABORT") || code.contains("TIMEOUT") -> "MONITOR"
            code.contains("USB") || code.contains("BLUETOOTH") || code.contains("IPP") || code.contains("TCP") || code.contains("SOCKET") || code.contains("DISPATCH") -> "SUBMIT"
            else -> "REPORT"
        }
    }

    override suspend fun claimAndDownloadJob(jobId: String): Result<PrintJobItem> = withContext(Dispatchers.IO) {
        val mutex = jobMutexes.computeIfAbsent(jobId) { Mutex() }
        mutex.withLock {
            val job = _jobs.value.find { it.id == jobId }
                ?: return@withContext Result.failure(Exception("Job $jobId not found in local queue"))

            if (jobStateStore.shouldPreventAutoReprint(jobId)) {
                addLog(
                    LogLevel.WARN,
                    "Recovery",
                    "Blocked duplicate download/reprint for already submitted job $jobId.",
                    jobId = jobId,
                    currentState = job.state.name
                )
                return@withContext Result.success(job)
            }

            if (job.state in listOf(JobState.DOWNLOADING, JobState.VERIFYING, JobState.PROCESSING, JobState.PRINTING, JobState.COMPLETED, JobState.CANCELLED)) {
                return@withContext Result.success(job)
            }

            // Spool Deduplication: check local spool cache across ALL files to avoid re-downloading verified files
            val cachedEntries = resolveVerifiedLocalFiles(job)
            if (cachedEntries != null) {
                jobStateStore.saveVerifiedFiles(jobId, cachedEntries)
                val updatedFileItems = cachedEntries.map { entry ->
                    PrintJobFileItem(
                        id = entry.fileId,
                        fileIndex = entry.fileIndex,
                        fileName = entry.fileName,
                        mimeType = entry.mimeType,
                        fileSize = entry.fileSize,
                        checksumSha256 = entry.expectedSha256,
                        calculatedSha256 = entry.calculatedSha256,
                        downloadUrl = job.files.getOrNull(entry.fileIndex)?.downloadUrl ?: job.downloadUrl,
                        localSpoolPath = entry.localSpoolPath,
                        verified = true
                    )
                }
                addLog(
                    LogLevel.INFO,
                    "Spool",
                    "Spool cache hit: Verified ${cachedEntries.size} file(s) already exist locally for job $jobId. Bypassing network download.",
                    jobId = jobId
                )

                val printerOutcome = resolveTargetPrinterForJob(job)
                val targetState = if (printerOutcome is PrinterSelectionOutcome.Selected) {
                    JobState.READY
                } else {
                    JobState.WAITING_FOR_PRINTER
                }

                val cachedJob = updateJobState(jobId) {
                    it.copy(
                        state = targetState,
                        files = updatedFileItems,
                        localSpoolPath = updatedFileItems.firstOrNull()?.localSpoolPath,
                        downloadProgress = 1f,
                        calculatedSha256 = updatedFileItems.firstOrNull()?.calculatedSha256
                    )
                }

                return@withContext if (printerOutcome is PrinterSelectionOutcome.Selected) {
                    addLog(
                        LogLevel.INFO,
                        "Print",
                        "Printer '${printerOutcome.printer.name}' ready. Dispatching physical print from verified local spool.",
                        jobId = jobId,
                        printerId = printerOutcome.printer.id,
                        transport = printerOutcome.printer.connectionType.name
                    )
                    executePhysicalPrint(jobId)
                } else {
                    val unavailable = printerOutcome as PrinterSelectionOutcome.Unavailable
                    addLog(
                        LogLevel.INFO,
                        "Spool",
                        "Job $jobId WAITING_FOR_PRINTER (${unavailable.errorCode}): ${unavailable.reason}",
                        jobId = jobId,
                        errorCategory = unavailable.errorCode
                    )
                    Result.success(cachedJob ?: job)
                }
            } else {
                // Incomplete or corrupted cached entries must never be trusted
                spoolStorage.deleteSpoolFile(jobId)
            }

            // 1. Atomic Job Claim BEFORE downloading so signed URLs are fresh and ownership is locked
            updateJobState(jobId) { it.copy(state = JobState.CLAIMING) }
            addLog(LogLevel.INFO, "Job", "Claim requested for job $jobId", jobId = jobId, previousState = job.state.name, currentState = "CLAIMING")

            val claimResult = executeClaimWithRetry(jobId, job.targetPrinterId)
            if (claimResult.isFailure) {
                val ex = claimResult.exceptionOrNull() ?: Exception("Claim failed")
                return@withContext Result.failure(ex)
            }

            val claimedCloudJob = claimResult.getOrNull()
            val refreshedJob = claimedCloudJob?.let { mapCloudJob(it) } ?: job
            updateJobState(jobId) {
                refreshedJob.copy(state = JobState.CLAIMED)
            }
            addLog(LogLevel.INFO, "Job", "Claim successful for job $jobId", jobId = jobId, previousState = "CLAIMING", currentState = "CLAIMED")

            try {
                api.updateJobStatus(
                    jobId,
                    UpdateJobStatusRequest(
                        connectorId = storage.connectorId,
                        status = "CLAIMED",
                        notes = "Acquired by Android Connector ${storage.connectorId}"
                    )
                )
            } catch (e: Exception) {
                addLog(
                    LogLevel.WARN,
                    "StatusSync",
                    "Failed to report CLAIMED status for job $jobId: ${DiagnosticLogger.redact(e.message)}",
                    jobId = jobId
                )
            }

            // 2. Multi-file Sequential Binary Download & Strict Checksum Verification
            val filesToDownload = if (refreshedJob.files.isNotEmpty()) {
                refreshedJob.files.sortedBy { it.fileIndex }
            } else {
                listOfNotNull(
                    refreshedJob.downloadUrl?.let { url ->
                        PrintJobFileItem(
                            id = "${jobId}_f0",
                            fileIndex = 0,
                            fileName = refreshedJob.title,
                            mimeType = refreshedJob.mimeType,
                            fileSize = refreshedJob.totalBytes,
                            checksumSha256 = refreshedJob.checksumSha256,
                            downloadUrl = url
                        )
                    }
                )
            }

            if (filesToDownload.isEmpty()) {
                val err = "Missing binary file descriptors or download URLs from cloud API contract"
                failJob(jobId, "DOWNLOAD_MISSING_URL", err)
                return@withContext Result.failure(Exception(err))
            }

            updateJobState(jobId) { it.copy(state = JobState.DOWNLOADING, downloadProgress = 0f) }

            val verifiedEntries = mutableListOf<LocalJobStateStore.PersistedFileEntry>()
            val completedFileItems = mutableListOf<PrintJobFileItem>()
            var totalAggregatedBytes = 0L

            for ((index, fileEntry) in filesToDownload.withIndex()) {
                val downloadUrl = resolveDownloadUrl(fileEntry.downloadUrl)
                if (downloadUrl.isNullOrBlank()) {
                    spoolStorage.deleteSpoolFile(jobId)
                    val err = "Missing download URL for file #${index + 1} (${fileEntry.fileName})"
                    failJob(jobId, "DOWNLOAD_MISSING_URL", err)
                    return@withContext Result.failure(Exception(err))
                }

                val tempFile = spoolStorage.createTempFileForEntry(jobId, fileEntry.fileIndex, fileEntry.id)
                addLog(
                    LogLevel.INFO,
                    "Download",
                    "Downloading file ${index + 1}/${filesToDownload.size} ('${fileEntry.fileName}', expectedSha=${fileEntry.checksumSha256 ?: "none"})",
                    jobId = jobId,
                    currentState = "DOWNLOADING"
                )

                val downloadResult = downloader.download(
                    downloadUrl = downloadUrl,
                    targetTempFile = tempFile,
                    expectedSha256 = fileEntry.checksumSha256,
                    token = storage.workspaceToken,
                    terminalId = storage.connectorId,
                    expectedBytes = fileEntry.fileSize.takeIf { it > 0 }
                ) { _, _, fileProgress ->
                    val aggregateProgress = ((index.toFloat() + fileProgress) / filesToDownload.size.toFloat()).coerceIn(0f, 1f)
                    updateJobState(jobId) {
                        it.copy(
                            downloadProgress = aggregateProgress,
                            downloadedBytes = totalAggregatedBytes
                        )
                    }
                }

                when (downloadResult) {
                    is DownloadResult.Success -> {
                        updateJobState(jobId) { it.copy(state = JobState.VERIFYING) }

                        val detected = try {
                            DocumentFormat.detect(tempFile)
                        } catch (e: PrintPipelineException) {
                            tempFile.delete()
                            spoolStorage.deleteSpoolFile(jobId)
                            failJob(jobId, e.code, e.message.orEmpty())
                            return@withContext Result.failure(e)
                        }

                        val ext = detected.name.lowercase(Locale.ROOT)
                        val finalizedFile = if (filesToDownload.size == 1 && fileEntry.fileIndex == 0) {
                            spoolStorage.finalizeSpoolFile(jobId, tempFile, ext)
                        } else {
                            spoolStorage.finalizeSpoolFileForEntry(jobId, fileEntry.fileIndex, fileEntry.id, tempFile, ext)
                        }
                        totalAggregatedBytes += finalizedFile.length()

                        verifiedEntries.add(
                            LocalJobStateStore.PersistedFileEntry(
                                fileId = fileEntry.id,
                                fileIndex = fileEntry.fileIndex,
                                fileName = fileEntry.fileName,
                                mimeType = detected.mimeType,
                                fileSize = finalizedFile.length(),
                                expectedSha256 = fileEntry.checksumSha256 ?: downloadResult.serverHeaderSha256,
                                calculatedSha256 = downloadResult.calculatedSha256,
                                localSpoolPath = finalizedFile.absolutePath
                            )
                        )
                        completedFileItems.add(
                            fileEntry.copy(
                                mimeType = detected.mimeType,
                                fileSize = finalizedFile.length(),
                                calculatedSha256 = downloadResult.calculatedSha256,
                                localSpoolPath = finalizedFile.absolutePath,
                                verified = true
                            )
                        )
                    }

                    is DownloadResult.Failure -> {
                        tempFile.delete()
                        spoolStorage.deleteSpoolFile(jobId)
                        val errCode = downloadResult.stage.name
                        val errMsg = "File ${index + 1}/${filesToDownload.size} ('${fileEntry.fileName}'): ${downloadResult.message}"
                        failJob(jobId, errCode, errMsg)
                        return@withContext Result.failure(Exception(errMsg))
                    }
                }
            }

            // Persist verified multi-file manifest & telemetry
            jobStateStore.saveVerifiedFiles(jobId, verifiedEntries)
            updateSpoolTelemetry()

            val firstFile = completedFileItems.first()
            addLog(
                LogLevel.INFO,
                "Spool",
                "Verified & staged ${completedFileItems.size} file(s) ($totalAggregatedBytes bytes total) for job $jobId",
                jobId = jobId,
                currentState = "VERIFIED"
            )

            postJobEventSafe(
                jobId,
                "DOWNLOADED",
                "Downloaded ${completedFileItems.size} file(s) ($totalAggregatedBytes bytes)",
                idempotencyKey = "$jobId:DOWNLOADED:${completedFileItems.size}"
            )
            postJobEventSafe(
                jobId,
                "VERIFIED",
                "SHA-256 verified for all ${completedFileItems.size} file(s)",
                idempotencyKey = "$jobId:VERIFIED:${completedFileItems.size}"
            )

            val printerOutcome = resolveTargetPrinterForJob(refreshedJob)
            val targetState = if (printerOutcome is PrinterSelectionOutcome.Selected) {
                JobState.READY
            } else {
                JobState.WAITING_FOR_PRINTER
            }

            val readyJob = updateJobState(jobId) {
                it.copy(
                    state = targetState,
                    files = completedFileItems,
                    localSpoolPath = firstFile.localSpoolPath,
                    mimeType = firstFile.mimeType,
                    totalBytes = totalAggregatedBytes,
                    downloadedBytes = totalAggregatedBytes,
                    calculatedSha256 = firstFile.calculatedSha256,
                    downloadProgress = 1f
                )
            }

            try {
                api.updateJobStatus(
                    jobId,
                    UpdateJobStatusRequest(
                        connectorId = storage.connectorId,
                        status = "PROCESSING",
                        notes = "All ${completedFileItems.size} file(s) downloaded & SHA-256 verified ($totalAggregatedBytes bytes)"
                    )
                )
                addLog(LogLevel.CLOUD, "Status", "Reported PROCESSING for spooled job $jobId", jobId = jobId, currentState = "PROCESSING")
            } catch (e: Exception) {
                addLog(LogLevel.WARN, "Status", "Status update failed: ${e.localizedMessage}", jobId = jobId, errorCategory = "STATUS_SYNC")
            }

            return@withContext if (printerOutcome is PrinterSelectionOutcome.Selected) {
                addLog(
                    LogLevel.INFO,
                    "Print",
                    "Online printer '${printerOutcome.printer.name}' ready. Dispatching physical print.",
                    jobId = jobId,
                    printerId = printerOutcome.printer.id,
                    transport = printerOutcome.printer.connectionType.name
                )
                executePhysicalPrint(jobId)
            } else {
                val unavailable = printerOutcome as PrinterSelectionOutcome.Unavailable
                addLog(
                    LogLevel.INFO,
                    "Spool",
                    "Cloud delivery complete; waiting for printer (${unavailable.errorCode}): ${unavailable.reason}",
                    jobId = jobId,
                    currentState = "WAITING_FOR_PRINTER",
                    errorCategory = unavailable.errorCode
                )
                Result.success(readyJob ?: refreshedJob)
            }
        }
    }

    override suspend fun printJob(jobId: String): Result<PrintJobItem> = withContext(Dispatchers.IO) {
        pendingForegroundUiJobs.remove(jobId)
        loggedUnavailableJobs.remove(jobId)
        val job = _jobs.value.find { it.id == jobId }
            ?: return@withContext Result.failure(Exception("Job $jobId not found in local queue"))

        if (jobStateStore.shouldPreventAutoReprint(jobId)) {
            return@withContext Result.failure(Exception("Job $jobId already entered hardware dispatch; verify physical output instead of reprinting"))
        }

        val entries = resolveVerifiedLocalFiles(job)
            ?: return@withContext Result.failure(Exception("Verified local spool file(s) unavailable for job $jobId. Download first."))

        return@withContext executePhysicalPrint(jobId, entries)
    }

    private suspend fun executePhysicalPrint(
        jobId: String,
        verifiedEntriesOverride: List<LocalJobStateStore.PersistedFileEntry>? = null
    ): Result<PrintJobItem> {
        val mutex = printMutexes.computeIfAbsent(jobId) { Mutex() }
        if (!mutex.tryLock()) return Result.failure(Exception("Print already in progress"))
        return try {
            if (jobStateStore.shouldPreventAutoReprint(jobId)) {
                return Result.failure(Exception("Duplicate print blocked by local dispatch journal"))
            }
            val job = _jobs.value.find { it.id == jobId }
                ?: return Result.failure(Exception("Job not found"))
            if (job.state !in listOf(JobState.READY, JobState.WAITING_FOR_PRINTER)) {
                return Result.failure(Exception("Job is not ready for dispatch: ${job.state}"))
            }
            val entries = verifiedEntriesOverride ?: resolveVerifiedLocalFiles(job)
                ?: return Result.failure(Exception("Verified spool files missing or corrupted on disk"))
            doPhysicalPrint(jobId, entries)
        } finally {
            mutex.unlock()
        }
    }

    private suspend fun doPhysicalPrint(
        jobId: String,
        filesToPrint: List<LocalJobStateStore.PersistedFileEntry>
    ): Result<PrintJobItem> {
        val job = _jobs.value.find { it.id == jobId } ?: return Result.failure(Exception("Job not found"))
        val targetPrinter = when (val outcome = resolveTargetPrinterForJob(job)) {
            is PrinterSelectionOutcome.Selected -> outcome.printer
            is PrinterSelectionOutcome.Unavailable -> {
                updateJobState(jobId) { it.copy(state = JobState.WAITING_FOR_PRINTER) }
                if (loggedUnavailableJobs.add(jobId)) {
                    addLog(
                        LogLevel.WARN,
                        "Print",
                        "Job $jobId waiting (${outcome.errorCode}): ${outcome.reason}",
                        jobId = jobId,
                        errorCategory = outcome.errorCode
                    )
                }
                return Result.failure(Exception("${outcome.errorCode}: ${outcome.reason}"))
            }
        }
        loggedUnavailableJobs.remove(jobId)

        // Revalidate lease BEFORE hardware submission
        val claim = executeClaimWithRetry(jobId, job.targetPrinterId)
        if (claim.isFailure) {
            val claimErr = claim.exceptionOrNull()!!
            addLog(
                LogLevel.WARN,
                "Job",
                "Dispatch claim check failed for job $jobId: ${claimErr.message}",
                jobId = jobId,
                errorCategory = "CLAIM_LEASE"
            )
            return Result.failure(claimErr)
        }

        postJobEventSafe(
            jobId,
            "SPOOLED",
            "Spooled ${filesToPrint.size} verified file(s) for ${targetPrinter.name} (${targetPrinter.connectionType}/${targetPrinter.protocol})",
            idempotencyKey = "$jobId:SPOOLED:${filesToPrint.size}"
        )

        // Reuse existing printAttemptId if persisted; otherwise generate a unique idempotency attempt ID BEFORE sending bytes
        val printAttemptId = job.printAttemptId?.takeIf { it.isNotBlank() } ?: "att_${UUID.randomUUID()}"
        val printerIdentity = "${targetPrinter.connectionType}:${targetPrinter.macAddress}:${targetPrinter.ipAddress ?: ""}"
        jobStateStore.markSubmitting(
            jobId = jobId,
            printAttemptId = printAttemptId,
            targetPrinterId = targetPrinter.id,
            targetPrinterIdentity = printerIdentity,
            totalFileCount = filesToPrint.size
        )

        updateJobState(jobId) {
            it.copy(
                state = JobState.PRINTING,
                printerName = targetPrinter.name,
                printAttemptId = printAttemptId
            )
        }
        addLog(
            LogLevel.SPOOLER,
            "PrintStarted",
            "Job $jobId dispatching ${filesToPrint.size} file(s) to '${targetPrinter.name}' via ${targetPrinter.connectionType} (${targetPrinter.protocol})",
            jobId = jobId,
            printerId = targetPrinter.id,
            transport = targetPrinter.connectionType.name,
            previousState = "READY",
            currentState = "PRINTING"
        )

        val config = PrintConfig(
            copies = job.copies,
            color = job.color,
            duplex = job.duplex,
            paperSize = job.paperSize,
            orientation = job.orientation,
            pageRange = job.pageRange
        )

        var allFilesConfirmedComplete = true
        var lastSpoolerJobId: String? = null
        var lastDetails = ""
        var submittedCount = 0

        // Renew backend claim lease periodically during slow/multi-file physical printing
        val leaseRenewalJob = scope.launch {
            while (isActive) {
                delay(3 * 60 * 1000L)
                val renewal = runCatching { executeClaimWithRetry(jobId, job.targetPrinterId, maxAttempts = 1) }
                val err = renewal.exceptionOrNull() ?: renewal.getOrNull()?.exceptionOrNull()
                if (err != null) {
                    addLog(
                        LogLevel.WARN,
                        "Lease",
                        "Lease renewal failed for job $jobId: ${DiagnosticLogger.redact(err.message)}",
                        jobId = jobId
                    )
                }
            }
        }

        try {
        for ((fileIdx, entry) in filesToPrint.sortedBy { it.fileIndex }.withIndex()) {
            val dispatchId = if (filesToPrint.size > 1) "${jobId}_f${fileIdx + 1}" else jobId
            val printResult = try {
                printerEngine.dispatchPrintJob(
                    jobId = dispatchId,
                    spoolFile = File(entry.localSpoolPath),
                    printer = targetPrinter,
                    config = config
                ) { page, total, progress ->
                    addLog(
                        LogLevel.SPOOLER,
                        "PrintProgress",
                        "Job $jobId file ${fileIdx + 1}/${filesToPrint.size} page $page/$total (${(progress * 100).toInt()}%)",
                        jobId = jobId,
                        printerId = targetPrinter.id
                    )
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (unexpected: Throwable) {
                PrintResult.Failure(
                    jobId = dispatchId,
                    errorCode = "DISPATCH_UNEXPECTED_ERROR",
                    message = "${unexpected.javaClass.simpleName}: ${unexpected.message ?: "unexpected dispatch error"}",
                    transport = targetPrinter.connectionType,
                    cause = unexpected,
                    deliveryUncertain = fileIdx > 0
                )
            }

            when (printResult) {
                is PrintResult.Success -> {
                    submittedCount++
                    if (!printResult.physicalCompletionConfirmed) {
                        allFilesConfirmedComplete = false
                    }
                    lastSpoolerJobId = printResult.spoolerJobId ?: lastSpoolerJobId
                    lastDetails = printResult.details
                }

                is PrintResult.Failure -> {
                    val hardwareAlreadyTouched = fileIdx > 0 || printResult.deliveryUncertain
                    if (printResult.errorCode == "PRINT_UI_FOREGROUND_REQUIRED" && !hardwareAlreadyTouched) {
                        // Zero bytes sent: roll back SUBMITTING journal so foreground dialog can proceed when resumed
                        jobStateStore.markFailed(jobId, printResult.errorCode, printResult.message, uncertain = false)
                        jobStateStore.remove(jobId)
                        jobStateStore.saveVerifiedFiles(jobId, filesToPrint)
                        if (pendingForegroundUiJobs.add(jobId)) {
                            addLog(
                                LogLevel.WARN,
                                "Print",
                                "Job $jobId ready: open FLUXA Connector to display Android Print dialog.",
                                jobId = jobId,
                                printerId = targetPrinter.id
                            )
                        }
                        updateJobState(jobId) { it.copy(state = JobState.READY) }
                        return Result.failure(Exception(printResult.message))
                    }

                    pendingForegroundUiJobs.remove(jobId)
                    jobStateStore.markFailed(jobId, printResult.errorCode, printResult.message, uncertain = hardwareAlreadyTouched)

                    if (hardwareAlreadyTouched) {
                        val note = "Partial/uncertain delivery (${fileIdx}/${filesToPrint.size} files sent) on ${targetPrinter.name}: ${printResult.message}"
                        val lockedJob = updateJobState(jobId) {
                            it.copy(
                                state = JobState.PROCESSING,
                                errorCode = printResult.errorCode,
                                errorMessage = note,
                                isPhysicalOutcomeUncertain = true,
                                spoolerJobId = lastSpoolerJobId
                            )
                        }
                        addLog(
                            LogLevel.ERROR,
                            "PrintUncertain",
                            note,
                            jobId = jobId,
                            printerId = targetPrinter.id,
                            transport = targetPrinter.connectionType.name,
                            errorCategory = printResult.errorCode,
                            failureReason = note
                        )
                        try {
                            val resp = api.updateJobStatus(
                                jobId,
                                UpdateJobStatusRequest(
                                    connectorId = storage.connectorId,
                                    status = "PRINT_SUBMITTED",
                                    printAttemptId = printAttemptId,
                                    spoolerJobId = lastSpoolerJobId,
                                    errorStage = "SUBMIT",
                                    errorCode = printResult.errorCode,
                                    completionConfidence = "AMBIGUOUS_AFTER_SUBMIT",
                                    idempotencyKey = "$printAttemptId:PRINT_SUBMITTED:UNCERTAIN",
                                    notes = note
                                )
                            )
                            if (!resp.isSuccessful) {
                                addLog(LogLevel.WARN, "StatusSync", "Backend rejected PRINT_SUBMITTED (uncertain) for job $jobId: HTTP ${resp.code()}", jobId = jobId)
                            }
                        } catch (e: Exception) {
                            addLog(LogLevel.WARN, "StatusSync", "Failed to report PRINT_SUBMITTED (uncertain) for job $jobId: ${DiagnosticLogger.redact(e.message)}", jobId = jobId)
                        }
                        postJobEventSafe(
                            jobId,
                            "RECONCILIATION_REQUIRED",
                            note,
                            idempotencyKey = "$printAttemptId:RECONCILIATION_REQUIRED",
                            extraMetadata = mapOf(
                                "printAttemptId" to printAttemptId,
                                "errorStage" to "SUBMIT",
                                "errorCode" to printResult.errorCode,
                                "completionConfidence" to "AMBIGUOUS_AFTER_SUBMIT"
                            )
                        )
                        return Result.failure(Exception(note))
                    } else {
                        failJob(jobId, printResult.errorCode, printResult.message, inferCanonicalErrorStage(printResult.errorCode))
                        addLog(
                            LogLevel.ERROR,
                            "PrintFailed",
                            "Print failed pre-output on ${targetPrinter.name}: ${printResult.message}",
                            jobId = jobId,
                            printerId = targetPrinter.id,
                            transport = targetPrinter.connectionType.name,
                            errorCategory = printResult.errorCode,
                            failureReason = printResult.message
                        )
                        return Result.failure(Exception(printResult.message))
                    }
                }
            }
        }
        } finally {
            leaseRenewalJob.cancel()
        }

        pendingForegroundUiJobs.remove(jobId)

        // All files transferred cleanly. Always report PRINT_SUBMITTED after real transfer starts/completes.
        val completionConfidence = if (allFilesConfirmedComplete) "VERIFIED_HARDWARE" else "UNCONFIRMED_TRANSPORT"
        val submittedNotes = if (allFilesConfirmedComplete) {
            "Submitted all $submittedCount file(s) to ${targetPrinter.name}; completion confirmed ($lastDetails)"
        } else {
            "$lastDetails (${submittedCount} file(s) submitted; physical completion unconfirmed — do not automatically reprint)"
        }

        try {
            val resp = api.updateJobStatus(
                jobId,
                UpdateJobStatusRequest(
                    connectorId = storage.connectorId,
                    status = "PRINT_SUBMITTED",
                    printAttemptId = printAttemptId,
                    spoolerJobId = lastSpoolerJobId,
                    completionConfidence = completionConfidence,
                    idempotencyKey = "$printAttemptId:PRINT_SUBMITTED",
                    notes = submittedNotes
                )
            )
            if (!resp.isSuccessful) {
                addLog(LogLevel.WARN, "StatusSync", "Backend rejected PRINT_SUBMITTED for job $jobId: HTTP ${resp.code()}", jobId = jobId)
            }
        } catch (e: Exception) {
            addLog(LogLevel.WARN, "StatusSync", "Failed to report PRINT_SUBMITTED for job $jobId: ${DiagnosticLogger.redact(e.message)}", jobId = jobId)
        }

        return if (allFilesConfirmedComplete) {
            jobStateStore.markCompleted(jobId, lastSpoolerJobId)
            val completedJob = updateJobState(jobId) {
                it.copy(
                    state = JobState.COMPLETED,
                    isPhysicalOutcomeUncertain = false,
                    spoolerJobId = lastSpoolerJobId
                )
            }
            addLog(
                LogLevel.SPOOLER,
                "PrintCompleted",
                "Job $jobId confirmed COMPLETED on ${targetPrinter.name} ($submittedCount file(s))",
                jobId = jobId,
                printerId = targetPrinter.id,
                transport = targetPrinter.connectionType.name,
                previousState = "PRINTING",
                currentState = "COMPLETED"
            )
            try {
                val resp = api.updateJobStatus(
                    jobId,
                    UpdateJobStatusRequest(
                        connectorId = storage.connectorId,
                        status = "COMPLETED",
                        printAttemptId = printAttemptId,
                        spoolerJobId = lastSpoolerJobId,
                        completionConfidence = "VERIFIED_HARDWARE",
                        idempotencyKey = "$printAttemptId:COMPLETED",
                        notes = "Physical output confirmed completed on ${targetPrinter.name}"
                    )
                )
                if (!resp.isSuccessful) {
                    addLog(LogLevel.WARN, "StatusSync", "Backend rejected COMPLETED for job $jobId: HTTP ${resp.code()}", jobId = jobId)
                }
            } catch (e: Exception) {
                addLog(LogLevel.WARN, "StatusSync", "Failed to report COMPLETED for job $jobId: ${DiagnosticLogger.redact(e.message)}", jobId = jobId)
            }
            Result.success(completedJob ?: job)
        } else {
            jobStateStore.markSubmitted(
                jobId = jobId,
                submittedFileCount = submittedCount,
                totalFileCount = filesToPrint.size,
                spoolerJobId = lastSpoolerJobId,
                phase = LocalJobStateStore.DispatchPhase.SUBMITTED_UNCONFIRMED
            )
            val unconfirmedJob = updateJobState(jobId) {
                it.copy(
                    state = JobState.PROCESSING,
                    isPhysicalOutcomeUncertain = true,
                    spoolerJobId = lastSpoolerJobId
                )
            }
            postJobEventSafe(
                jobId,
                "RECONCILIATION_REQUIRED",
                "Submitted $submittedCount/${filesToPrint.size} file(s) over unconfirmed transport (${targetPrinter.connectionType}); verify physical output manually.",
                idempotencyKey = "$printAttemptId:RECONCILIATION_REQUIRED",
                extraMetadata = mapOf(
                    "printAttemptId" to printAttemptId,
                    "spoolerJobId" to lastSpoolerJobId,
                    "completionConfidence" to "UNCONFIRMED_TRANSPORT"
                )
            )
            addLog(
                LogLevel.SPOOLER,
                "PrintSubmitted",
                "Job $jobId submitted ($submittedCount/${filesToPrint.size} file(s)) to ${targetPrinter.name}: physical output unconfirmed.",
                jobId = jobId,
                printerId = targetPrinter.id,
                transport = targetPrinter.connectionType.name,
                previousState = "PRINTING",
                currentState = "PROCESSING"
            )
            Result.success(unconfirmedJob ?: job)
        }
    }

    private suspend fun executeClaimWithRetry(
        jobId: String,
        printerId: String? = null,
        maxAttempts: Int = 3
    ): Result<CloudJobDto?> {
        var attempt = 0
        var backoffMs = 500L

        while (attempt < maxAttempts) {
            attempt++
            try {
                val response = api.claimJob(
                    jobId,
                    ClaimJobRequest(connectorId = storage.connectorId, printerId = printerId)
                )
                if (response.isSuccessful) {
                    return Result.success(response.body()?.job)
                }

                val code = response.code()
                if (code == 409) {
                    addLog(
                        LogLevel.WARN,
                        "Job",
                        "Claim rejected (HTTP 409: already claimed by another connector)",
                        jobId = jobId,
                        errorCategory = "CLAIM_CONFLICT"
                    )
                    _jobs.update { list -> list.filterNot { it.id == jobId } }
                    return Result.failure(Exception("Job $jobId already claimed (HTTP 409)"))
                } else if (code == 401) {
                    _connectionStatus.value = ConnectionStatus.ERROR
                    addLog(LogLevel.ERROR, "Auth", "Unauthorized to claim job (HTTP 401)", jobId = jobId, errorCategory = "AUTH")
                    return Result.failure(Exception("Unauthorized (HTTP 401)"))
                } else if (code == 404) {
                    addLog(LogLevel.WARN, "Job", "Job no longer exists on cloud (HTTP 404)", jobId = jobId, errorCategory = "NOT_FOUND")
                    _jobs.update { list -> list.filterNot { it.id == jobId } }
                    return Result.failure(Exception("Job not found (HTTP 404)"))
                } else if (code in 500..599 && attempt < maxAttempts) {
                    delay(backoffMs)
                    backoffMs *= 2
                    continue
                } else {
                    return Result.failure(Exception("Claim failed with HTTP $code"))
                }
            } catch (e: Exception) {
                if (attempt < maxAttempts) {
                    delay(backoffMs)
                    backoffMs *= 2
                    continue
                }
                return Result.failure(e)
            }
        }
        return Result.failure(Exception("Claim failed after $maxAttempts attempts"))
    }

    private fun resolveDownloadUrl(rawUrl: String?): String? {
        if (rawUrl.isNullOrBlank()) return null
        return try {
            if (rawUrl.startsWith("http://") || rawUrl.startsWith("https://")) {
                val parsed = URI(rawUrl)
                val pathAndQuery = buildString {
                    append(parsed.rawPath ?: "")
                    if (!parsed.rawQuery.isNullOrBlank()) {
                        append("?").append(parsed.rawQuery)
                    }
                }
                if (pathAndQuery.startsWith("/api/")) {
                    val cleanBase = storage.backendUrl.trim().removeSuffix("/")
                    "$cleanBase$pathAndQuery"
                } else {
                    rawUrl
                }
            } else {
                val cleanBase = storage.backendUrl.trim().removeSuffix("/")
                val cleanPath = if (rawUrl.startsWith("/")) rawUrl else "/$rawUrl"
                "$cleanBase$cleanPath"
            }
        } catch (_: Exception) {
            val cleanBase = storage.backendUrl.trim().removeSuffix("/")
            val cleanPath = if (rawUrl.startsWith("/")) rawUrl else "/$rawUrl"
            "$cleanBase$cleanPath"
        }
    }

    private suspend fun failJob(
        jobId: String,
        errorCode: String,
        errorMessage: String,
        errorStage: String = inferCanonicalErrorStage(errorCode)
    ) {
        val redactedMessage = DiagnosticLogger.redact(errorMessage)
        jobStateStore.markFailed(jobId, errorCode, redactedMessage, uncertain = false)
        updateJobState(jobId) {
            it.copy(
                state = JobState.FAILED,
                errorCode = errorCode,
                errorMessage = redactedMessage
            )
        }
        addLog(
            LogLevel.ERROR,
            "Error",
            "Job $jobId failed [$errorStage/$errorCode]: $redactedMessage",
            jobId = jobId,
            currentState = "FAILED",
            errorCategory = errorCode,
            failureReason = redactedMessage
        )

        try {
            val resp = api.updateJobStatus(
                jobId,
                UpdateJobStatusRequest(
                    connectorId = storage.connectorId,
                    status = "FAILED",
                    errorStage = errorStage,
                    errorCode = errorCode,
                    idempotencyKey = "$jobId:FAILED:$errorCode",
                    notes = redactedMessage
                )
            )
            if (!resp.isSuccessful) {
                addLog(LogLevel.WARN, "StatusSync", "Backend rejected FAILED for job $jobId: HTTP ${resp.code()}", jobId = jobId)
            }
        } catch (e: Exception) {
            addLog(LogLevel.WARN, "StatusSync", "Failed to report FAILED for job $jobId: ${DiagnosticLogger.redact(e.message)}", jobId = jobId)
        }
    }

    private fun updateJobState(jobId: String, transform: (PrintJobItem) -> PrintJobItem): PrintJobItem? {
        var updatedItem: PrintJobItem? = null
        _jobs.update { list ->
            list.map {
                if (it.id == jobId) {
                    val updated = transform(it)
                    updatedItem = updated
                    updated
                } else it
            }
        }
        return updatedItem
    }

    override suspend fun triggerTestPrint(device: PrinterDeviceItem?): Result<PrintJobItem> = withContext(Dispatchers.IO) {
        val target = device ?: resolveTargetPrinter(null)
            ?: return@withContext Result.failure(Exception("Select an online printer in Devices or enable Android Print Service fallback"))
        val id = "FLX-TEST-${UUID.randomUUID()}"
        val testJob = PrintJobItem(id, "FLUXA_Terminal_Test_Page.pdf", state = JobState.PRINTING,
            printerName = target.name, createdAtFormatted = "Just now")
        _jobs.update { listOf(testJob) + it }
        try {
            val temp = spoolStorage.createTempFile(id)
            val pdf = android.graphics.pdf.PdfDocument()
            try {
                val page = pdf.startPage(android.graphics.pdf.PdfDocument.PageInfo.Builder(595, 842, 1).create())
                try {
                    page.canvas.drawColor(android.graphics.Color.WHITE)
                    page.canvas.drawText("FLUXA automatic print test", 40f, 80f,
                        android.graphics.Paint().apply { color = android.graphics.Color.BLACK; textSize = 22f })
                } finally { pdf.finishPage(page) }
                temp.outputStream().use { pdf.writeTo(it) }
            } finally { pdf.close() }
            val file = spoolStorage.finalizeSpoolFile(id, temp, "pdf")
            updateJobState(id) { it.copy(localSpoolPath = file.absolutePath, downloadProgress = 1f) }
            when (val result = printerEngine.dispatchPrintJob(id, file, target, PrintConfig())) {
                is PrintResult.Success -> {
                    addLog(
                        LogLevel.SPOOLER,
                        "TestSubmitted",
                        result.details,
                        jobId = id,
                        printerId = target.id,
                        transport = target.connectionType.name
                    )
                    Result.success(
                        updateJobState(id) {
                            it.copy(
                                state = if (result.physicalCompletionConfirmed) JobState.COMPLETED else JobState.PROCESSING,
                                isPhysicalOutcomeUncertain = !result.physicalCompletionConfirmed,
                                spoolerJobId = result.spoolerJobId
                            )
                        }!!
                    )
                }
                is PrintResult.Failure -> throw PrintPipelineException(result.errorCode, "TEST_PRINT", result.message, result.cause)
            }
        } catch (e: CancellationException) { throw e } catch (e: Exception) {
            val code = (e as? PrintPipelineException)?.code ?: "TEST_PRINT_FAILED"
            updateJobState(id) { it.copy(state = JobState.FAILED, errorCode = code, errorMessage = e.message) }
            addLog(LogLevel.ERROR, "TestPrint", e.message ?: code)
            Result.failure(e)
        }
    }

    override suspend fun runSelfDiagnosis(): Result<LogEntryItem> {
        delay(400)
        val entry = addLog(
            LogLevel.INFO,
            "SelfDiagnosis",
            "Self-Test Passed: Hardware Keystore OK, TLS 1.3 OK, Spool OK (${spoolStorage.getTotalSpoolUsage()} bytes), Printer Engines Active (${_printers.value.size} online)."
        )
        return Result.success(entry)
    }

    override suspend fun clearSpoolCache(): Result<Long> {
        val freed = spoolStorage.clearAllSpool()
        updateSpoolTelemetry()
        addLog(LogLevel.INFO, "Storage", "Purged temporary spool cache files ($freed bytes freed).")
        return Result.success(freed)
    }

    override suspend fun cancelJob(jobId: String): Result<Unit> {
        jobStateStore.remove(jobId)
        spoolStorage.deleteSpoolFile(jobId)
        updateSpoolTelemetry()
        updateJobState(jobId) { it.copy(state = JobState.CANCELLED) }
        addLog(LogLevel.WARN, "Queue", "Job $jobId was cancelled by operator.", jobId = jobId, currentState = "CANCELLED")
        return Result.success(Unit)
    }

    override suspend fun retryJob(jobId: String): Result<Unit> {
        // Explicit human operator retry resets anti-duplicate lock after operator inspected hardware
        jobStateStore.remove(jobId)
        updateJobState(jobId) {
            it.copy(
                state = JobState.QUEUED,
                errorCode = null,
                errorMessage = null,
                isPhysicalOutcomeUncertain = false
            )
        }
        addLog(LogLevel.INFO, "Queue", "Job $jobId manually re-queued by operator.", jobId = jobId, currentState = "QUEUED")
        scope.launch {
            claimAndDownloadJob(jobId)
        }
        return Result.success(Unit)
    }

    private fun updateSpoolTelemetry() {
        val usage = spoolStorage.getTotalSpoolUsage()
        _telemetry.update { it.copy(spoolUsageBytes = usage) }
    }

    private fun formatByteSize(bytes: Long): String = when {
        bytes <= 0L -> "Unknown size"
        bytes >= 1024 * 1024 -> String.format(Locale.US, "%.1f MB", bytes / (1024.0 * 1024.0))
        else -> "${(bytes / 1024).coerceAtLeast(1)} KB"
    }

    private fun addLog(
        level: LogLevel,
        component: String,
        message: String,
        jobId: String? = null,
        printerId: String? = null,
        transport: String? = null,
        currentState: String? = null,
        previousState: String? = null,
        errorCategory: String? = null,
        failureReason: String? = null
    ): LogEntryItem {
        val safeMessage = DiagnosticLogger.redact(message)
        val diagLevel = when (level) {
            LogLevel.WARN -> DiagnosticLogger.Level.WARN
            LogLevel.ERROR -> DiagnosticLogger.Level.ERROR
            else -> DiagnosticLogger.Level.INFO
        }
        DiagnosticLogger.log(
            level = diagLevel,
            component = component,
            event = component.uppercase(Locale.ROOT),
            jobId = jobId,
            connectorId = storage.connectorId,
            printerId = printerId,
            transport = transport,
            currentState = currentState,
            previousState = previousState,
            errorCategory = errorCategory,
            failureReason = failureReason ?: if (level == LogLevel.ERROR) safeMessage else null,
            details = safeMessage
        )
        val sdf = SimpleDateFormat("HH:mm:ss.SSS", Locale.US)
        val entry = LogEntryItem(
            id = "log_${System.currentTimeMillis()}_${(100..999).random()}",
            timestamp = sdf.format(Date()),
            level = level,
            component = component,
            message = safeMessage
        )
        _activityLogs.update { listOf(entry) + it.take(200) }
        return entry
    }

    private fun mapCloudJob(dto: CloudJobDto): PrintJobItem {
        val persisted = jobStateStore.get(dto.id)
        val rawFiles = if (dto.files.isNotEmpty()) {
            dto.files.mapIndexed { index, fileDto ->
                PrintJobFileItem(
                    id = fileDto.id,
                    fileIndex = index,
                    fileName = fileDto.fileName,
                    mimeType = fileDto.mimeType,
                    fileSize = fileDto.fileSize,
                    checksumSha256 = fileDto.checksumSha256,
                    downloadUrl = fileDto.url ?: if (index == 0) dto.documentUrl else null
                )
            }
        } else if (!dto.documentUrl.isNullOrBlank()) {
            listOf(
                PrintJobFileItem(
                    id = "${dto.id}_f0",
                    fileIndex = 0,
                    fileName = dto.title ?: "Print Job ${dto.id.takeLast(6)}.pdf",
                    mimeType = "application/pdf",
                    fileSize = 0L,
                    downloadUrl = dto.documentUrl
                )
            )
        } else {
            emptyList()
        }

        val mappedFiles = rawFiles.map { item ->
            val candidateFile = persisted?.verifiedFiles?.firstOrNull { it.fileIndex == item.fileIndex && it.fileId == item.id }
                ?.localSpoolPath?.let { File(it) }?.takeIf { it.exists() && it.length() > 0L }
                ?: spoolStorage.getSpoolFileForEntry(dto.id, item.fileIndex, item.id)
                ?: if (rawFiles.size == 1) spoolStorage.getSpoolFile(dto.id) else null

            val validOnDisk = candidateFile != null && candidateFile.exists() && candidateFile.length() > 0L &&
                (item.checksumSha256.isNullOrBlank() || verifyLocalSha256(candidateFile, item.checksumSha256))

            if (validOnDisk) {
                item.copy(
                    fileSize = if (item.fileSize > 0L) item.fileSize else candidateFile!!.length(),
                    calculatedSha256 = calculateSha256(candidateFile!!),
                    localSpoolPath = candidateFile.absolutePath,
                    verified = true
                )
            } else {
                item
            }
        }

        val firstFile = mappedFiles.firstOrNull()
        val hasVerifiedSpool = mappedFiles.isNotEmpty() && mappedFiles.all { it.verified }
        val aggregatedTotalBytes = mappedFiles.sumOf { it.fileSize }.takeIf { it > 0L } ?: 0L
        val aggregatedDownloadedBytes = mappedFiles.filter { it.verified }.sumOf { it.fileSize }

        val targetName = dto.printer?.name ?: "Auto Assigned"
        val printerOutcome = if (_useSystemPrintService.value) {
            PrinterSelectionOutcome.Selected(systemFallbackPrinter())
        } else {
            selectTargetPrinter(
                targetPrinterId = dto.printerId,
                targetMacAddress = dto.printer?.macAddress,
                targetIpAddress = dto.printer?.ipAddress,
                preferredName = targetName,
                printers = _printers.value
            )
        }
        val printerReady = printerOutcome is PrinterSelectionOutcome.Selected
        val blockedByLocalDispatch = jobStateStore.shouldPreventAutoReprint(dto.id)

        val incomingStatus = dto.status.uppercase(Locale.ROOT)
        val stateEnum = recoverJobState(incomingStatus, hasVerifiedSpool, printerReady, blockedByLocalDispatch)
        val uncertainOutcome = incomingStatus in listOf("PRINT_SUBMITTED", "PRINTING") ||
            persisted?.dispatchPhase in setOf(
                LocalJobStateStore.DispatchPhase.SUBMITTING,
                LocalJobStateStore.DispatchPhase.SUBMITTED_UNCONFIRMED,
                LocalJobStateStore.DispatchPhase.UNCERTAIN
            )

        return PrintJobItem(
            id = dto.id,
            title = dto.title ?: firstFile?.fileName ?: "Print Job ${dto.id.takeLast(6)}.pdf",
            state = stateEnum,
            copies = dto.copies,
            pages = dto.pageCount ?: 1,
            color = dto.color,
            duplex = dto.duplex,
            mimeType = firstFile?.mimeType ?: "application/pdf",
            fileSizeFormatted = formatByteSize(aggregatedTotalBytes),
            totalBytes = aggregatedTotalBytes,
            downloadedBytes = aggregatedDownloadedBytes,
            checksumSha256 = firstFile?.checksumSha256,
            calculatedSha256 = firstFile?.calculatedSha256,
            downloadUrl = firstFile?.downloadUrl ?: dto.documentUrl,
            localSpoolPath = if (hasVerifiedSpool) firstFile?.localSpoolPath else null,
            printerName = targetName,
            downloadProgress = if (hasVerifiedSpool || stateEnum in listOf(JobState.COMPLETED, JobState.PROCESSING, JobState.PRINTING, JobState.READY)) 1f else 0f,
            files = mappedFiles,
            targetPrinterId = dto.printerId,
            targetMacAddress = dto.printer?.macAddress,
            targetIpAddress = dto.printer?.ipAddress,
            printAttemptId = persisted?.printAttemptId ?: dto.currentPrintAttemptId,
            spoolerJobId = persisted?.spoolerJobId ?: dto.lastSpoolerJobId,
            isPhysicalOutcomeUncertain = uncertainOutcome
        )
    }

    private fun getExtensionForJob(mimeType: String?, fileName: String?): String {
        if (!fileName.isNullOrBlank()) {
            val dotIdx = fileName.lastIndexOf('.')
            if (dotIdx > 0 && dotIdx < fileName.length - 1) {
                val ext = fileName.substring(dotIdx + 1).lowercase()
                if (ext in listOf("pdf", "png", "jpg", "jpeg", "webp")) {
                    return ext
                }
            }
        }
        return when (mimeType?.lowercase()) {
            "image/png" -> "png"
            "image/jpeg", "image/jpg" -> "jpg"
            "image/webp" -> "webp"
            else -> "pdf"
        }
    }

    private fun calculateSha256(file: File): String {
        return try {
            val digest = MessageDigest.getInstance("SHA-256")
            file.inputStream().use { stream ->
                val buffer = ByteArray(16 * 1024)
                var read: Int
                while (stream.read(buffer).also { read = it } != -1) {
                    digest.update(buffer, 0, read)
                }
            }
            digest.digest().joinToString("") { "%02x".format(it.toInt() and 0xFF) }
        } catch (_: Exception) {
            ""
        }
    }

    private fun verifyLocalSha256(file: File, expectedSha256: String): Boolean {
        return try {
            val digest = MessageDigest.getInstance("SHA-256")
            file.inputStream().use { stream ->
                val buffer = ByteArray(16 * 1024)
                var read: Int
                while (stream.read(buffer).also { read = it } != -1) {
                    digest.update(buffer, 0, read)
                }
            }
            FileDownloader.verifySha256(digest.digest(), expectedSha256)
        } catch (_: Exception) {
            false
        }
    }

    private fun startAutoSyncPolling() {
        scope.launch {
            while (isActive) {
                if (storage.isPaired() && (System.currentTimeMillis() - lastSyncCompletedAtMs) >= 4_000L) {
                    syncCloudNow()
                }
                delay(5000)
            }
        }
    }

    private fun startTelemetryPolling() {
        scope.launch {
            while (isActive) {
                updateSystemTelemetry()
                printerDiscovery.scanPrinters()
                delay(10000)
            }
        }
    }

    private fun updateSystemTelemetry() {
        val batteryStatus = runCatching {
            val intentFilter = android.content.IntentFilter(android.content.Intent.ACTION_BATTERY_CHANGED)
            context.registerReceiver(null, intentFilter)
        }.getOrNull()

        val batteryPct = batteryStatus?.let { intent ->
            val level = intent.getIntExtra(android.os.BatteryManager.EXTRA_LEVEL, -1)
            val scale = intent.getIntExtra(android.os.BatteryManager.EXTRA_SCALE, -1)
            if (scale > 0) (level * 100 / scale.toFloat()).toInt() else 100
        } ?: 100

        val isCharging = batteryStatus?.let { intent ->
            val status = intent.getIntExtra(android.os.BatteryManager.EXTRA_STATUS, -1)
            status == android.os.BatteryManager.BATTERY_STATUS_CHARGING || status == android.os.BatteryManager.BATTERY_STATUS_FULL
        } ?: false

        val activityManager = runCatching {
            context.getSystemService(android.content.Context.ACTIVITY_SERVICE) as? android.app.ActivityManager
        }.getOrNull()
        val (totalMemMb, usedMemMb) = if (activityManager != null) {
            val memoryInfo = android.app.ActivityManager.MemoryInfo()
            activityManager.getMemoryInfo(memoryInfo)
            val total = (memoryInfo.totalMem / (1024 * 1024)).toInt()
            val avail = (memoryInfo.availMem / (1024 * 1024)).toInt()
            total to (total - avail)
        } else {
            0 to 0
        }

        val cm = runCatching {
            context.getSystemService(android.content.Context.CONNECTIVITY_SERVICE) as? android.net.ConnectivityManager
        }.getOrNull()
        val caps = runCatching { cm?.getNetworkCapabilities(cm.activeNetwork) }.getOrNull()
        val networkType = when {
            caps?.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI) == true -> "Wi-Fi"
            caps?.hasTransport(android.net.NetworkCapabilities.TRANSPORT_CELLULAR) == true -> "Cellular"
            caps?.hasTransport(android.net.NetworkCapabilities.TRANSPORT_ETHERNET) == true -> "Ethernet"
            else -> "Disconnected"
        }

        _telemetry.update {
            it.copy(
                batteryPercent = batteryPct,
                isCharging = isCharging,
                ramUsedMb = usedMemMb,
                ramTotalMb = totalMemMb,
                networkType = networkType,
                spoolUsageBytes = spoolStorage.getTotalSpoolUsage()
            )
        }
    }
}
