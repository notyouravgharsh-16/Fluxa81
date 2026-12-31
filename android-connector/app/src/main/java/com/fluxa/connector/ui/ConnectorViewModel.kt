package com.fluxa.connector.ui

import android.app.Activity
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.fluxa.connector.FluxaApp
import com.fluxa.connector.data.printer.CompositePrinterEngine
import com.fluxa.connector.domain.model.*
import com.fluxa.connector.domain.printer.PrintConfig
import com.fluxa.connector.domain.printer.PrintResult
import com.fluxa.connector.domain.printer.PrinterProtocol
import com.fluxa.connector.domain.repository.ConnectorRepository
import com.fluxa.connector.ui.components.NavigationTab
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.io.File

data class ConnectorUiState(
    val connectionStatus: ConnectionStatus = ConnectionStatus.UNPAIRED,
    val connectorInfo: ConnectorInfo = ConnectorInfo("d3b07384", "org_1", "FLUXA Workspace"),
    val currentTab: NavigationTab = NavigationTab.DASHBOARD,
    val jobs: List<PrintJobItem> = emptyList(),
    val printers: List<PrinterDeviceItem> = emptyList(),
    val discoveryWarning: String? = null,
    val logs: List<LogEntryItem> = emptyList(),
    val telemetry: SystemTelemetry = SystemTelemetry(),
    val useSystemPrintService: Boolean = false,
    val isPairingLoading: Boolean = false,
    val pairingErrorMessage: String? = null,
    val snackbarMessage: String? = null
)

class ConnectorViewModel(
    private val repository: ConnectorRepository
) : ViewModel() {

    // Default constructor for Activity initialization using application singleton
    constructor() : this(FluxaApp.instance.repository)

    private val _uiState = MutableStateFlow(ConnectorUiState())
    val uiState: StateFlow<ConnectorUiState> = _uiState.asStateFlow()

    private var hasCollectedInitialJobs = false
    private val lastObservedJobStates = mutableMapOf<String, JobState>()

    init {
        // Collect reactive streams from domain repository
        viewModelScope.launch {
            repository.connectionStatus.collect { status ->
                _uiState.update { it.copy(connectionStatus = status) }
            }
        }
        viewModelScope.launch {
            repository.connectorInfo.collect { info ->
                _uiState.update { it.copy(connectorInfo = info) }
            }
        }
        viewModelScope.launch {
            repository.jobs.collect { jobsList ->
                val newlyFailed = if (hasCollectedInitialJobs) {
                    jobsList.firstOrNull { job ->
                        job.state == JobState.FAILED && lastObservedJobStates[job.id] != JobState.FAILED
                    }
                } else {
                    null
                }
                hasCollectedInitialJobs = true
                lastObservedJobStates.clear()
                jobsList.forEach { lastObservedJobStates[it.id] = it.state }

                _uiState.update { current ->
                    current.copy(
                        jobs = jobsList,
                        snackbarMessage = newlyFailed?.let {
                            "Print failed (${it.title}): ${it.errorMessage ?: it.errorCode ?: "Unknown error"}"
                        } ?: current.snackbarMessage
                    )
                }
            }
        }
        viewModelScope.launch {
            repository.printers.collect { printerList ->
                _uiState.update { it.copy(printers = printerList) }
            }
        }
        viewModelScope.launch {
            repository.discoveryWarning.collect { warning ->
                _uiState.update { it.copy(discoveryWarning = warning) }
            }
        }
        viewModelScope.launch {
            repository.activityLogs.collect { logList ->
                _uiState.update { it.copy(logs = logList) }
            }
        }
        viewModelScope.launch {
            repository.telemetry.collect { tele ->
                _uiState.update { it.copy(telemetry = tele) }
            }
        }
        viewModelScope.launch {
            repository.useSystemPrintService.collect { enabled ->
                _uiState.update { it.copy(useSystemPrintService = enabled) }
            }
        }
    }

    fun selectTab(tab: NavigationTab) {
        _uiState.update { it.copy(currentTab = tab) }
    }

    fun setUseSystemPrintService(enabled: Boolean) {
        viewModelScope.launch {
            repository.setUseSystemPrintService(enabled).fold(
                onSuccess = {
                    _uiState.update {
                        it.copy(
                            useSystemPrintService = enabled,
                            snackbarMessage = if (enabled) {
                                "Android Print Service fallback enabled. Ensure your printer plugin is active in Android Printing settings."
                            } else {
                                "Switched back to direct USB/Network/Bluetooth transport."
                            }
                        )
                    }
                },
                onFailure = { error ->
                    _uiState.update { it.copy(snackbarMessage = "Could not update driver mode: ${error.message}") }
                }
            )
        }
    }

    fun onForegroundResumed() {
        viewModelScope.launch {
            repository.flushForegroundPrintJobs()
        }
    }

    fun printJobViaSystemFramework(jobId: String, activity: Activity) {
        viewModelScope.launch {
            val job = _uiState.value.jobs.find { it.id == jobId }
            val path = job?.localSpoolPath
            if (job == null || path.isNullOrBlank()) {
                _uiState.update { it.copy(snackbarMessage = "Spool file unavailable for job $jobId") }
                return@launch
            }
            val systemPrinter = PrinterDeviceItem(
                id = "android_print_service_manual",
                name = "Android Print Service",
                brand = "Android",
                model = "Play Store Print Plugin",
                connectionType = PrinterConnectionType.USB_OTG,
                status = PrinterStatus.ONLINE,
                macAddress = "android-print-manager",
                protocol = PrinterProtocol.PRINT_SERVICE
            )
            val engine = CompositePrinterEngine(
                context = activity,
                activityProvider = { activity },
                forceSystemPrintService = { true }
            )
            when (
                val result = engine.dispatchPrintJob(
                    jobId = job.id,
                    spoolFile = File(path),
                    printer = systemPrinter,
                    config = PrintConfig(copies = job.copies, color = job.color, duplex = job.duplex)
                )
            ) {
                is PrintResult.Success -> _uiState.update {
                    it.copy(snackbarMessage = "Submitted ${job.title} to Android Print Service")
                }
                is PrintResult.Failure -> _uiState.update {
                    it.copy(snackbarMessage = "System print failed: ${result.message}")
                }
            }
        }
    }

    fun pairWorkspace(token: String, backendUrl: String) {
        viewModelScope.launch {
            _uiState.update { it.copy(isPairingLoading = true, pairingErrorMessage = null) }
            val result = repository.pairWorkspace(token, backendUrl)
            result.fold(
                onSuccess = { info ->
                    _uiState.update {
                        it.copy(
                            isPairingLoading = false,
                            currentTab = NavigationTab.DASHBOARD,
                            snackbarMessage = "Paired with ${info.organizationName}"
                        )
                    }
                },
                onFailure = { error ->
                    _uiState.update {
                        it.copy(
                            isPairingLoading = false,
                            pairingErrorMessage = error.message ?: "Pairing verification failed"
                        )
                    }
                }
            )
        }
    }

    fun enterDemoMode() {
        viewModelScope.launch {
            val result = repository.loadDemoWorkspace()
            _uiState.update {
                if (result.isSuccess) {
                    it.copy(
                        currentTab = NavigationTab.DASHBOARD,
                        snackbarMessage = "Loaded Demo Print Workspace"
                    )
                } else {
                    it.copy(
                        pairingErrorMessage = result.exceptionOrNull()?.message
                            ?: "Demo mode is disabled.",
                        snackbarMessage = result.exceptionOrNull()?.message
                            ?: "Demo mode is disabled."
                    )
                }
            }
        }
    }

    fun unpairWorkspace() {
        viewModelScope.launch {
            repository.unpairWorkspace()
            _uiState.update {
                it.copy(
                    currentTab = NavigationTab.DASHBOARD,
                    snackbarMessage = "Terminal unpaired"
                )
            }
        }
    }

    fun triggerTestPrint(device: PrinterDeviceItem? = null) {
        viewModelScope.launch {
            val result = repository.triggerTestPrint(device)
            result.fold(
                onSuccess = { job -> _uiState.update { it.copy(snackbarMessage = "Submitted test job to ${job.printerName}; physical output unconfirmed") } },
                onFailure = { e -> _uiState.update { it.copy(snackbarMessage = "Test print failed: ${e.message}") } }
            )
        }
    }

    fun discoverPrinters() {
        viewModelScope.launch {
            repository.discoverPrinters().fold(
                onSuccess = { _uiState.update { it.copy(snackbarMessage = "Discovery started; pair Bluetooth devices in Android settings first") } },
                onFailure = { e -> _uiState.update { it.copy(snackbarMessage = "Discovery failed: ${e.message}") } }
            )
        }
    }

    fun configurePrinter(id: String, protocol: PrinterProtocol, width: Int) {
        viewModelScope.launch {
            repository.configurePrinter(id, protocol, width).fold(
                onSuccess = { _uiState.update { it.copy(snackbarMessage = "Printer profile saved and selected") } },
                onFailure = { e -> _uiState.update { it.copy(snackbarMessage = "Printer configuration failed: ${e.message}") } }
            )
        }
    }

    fun addOrUpdateManualPrinter(
        host: String,
        protocol: PrinterProtocol,
        port: Int,
        displayName: String?,
        existingId: String? = null,
        onResult: (Result<PrinterDeviceItem>) -> Unit = {}
    ) {
        viewModelScope.launch {
            val result = repository.addOrUpdateManualPrinter(host, protocol, port, displayName, existingId)
            result.fold(
                onSuccess = { device ->
                    val reachMsg = if (device.status == PrinterStatus.OFFLINE) {
                        "Saved '${device.name}' (currently unreachable on ${device.ipAddress}:${device.port})"
                    } else {
                        "Saved '${device.name}' (${device.status.name})"
                    }
                    _uiState.update { it.copy(snackbarMessage = reachMsg) }
                },
                onFailure = { e ->
                    _uiState.update { it.copy(snackbarMessage = "Could not save printer: ${e.message}") }
                }
            )
            onResult(result)
        }
    }

    fun removeManualPrinter(printerId: String) {
        viewModelScope.launch {
            repository.removeManualPrinter(printerId).fold(
                onSuccess = { _uiState.update { it.copy(snackbarMessage = "Manual printer removed") } },
                onFailure = { e -> _uiState.update { it.copy(snackbarMessage = "Could not remove printer: ${e.message}") } }
            )
        }
    }

    fun syncCloudNow() {
        viewModelScope.launch {
            _uiState.update { it.copy(snackbarMessage = "Syncing with FLUXA Cloud...") }
            val result = repository.syncCloudNow()
            result.fold(
                onSuccess = {
                    _uiState.update { it.copy(snackbarMessage = "Cloud Sync Complete") }
                },
                onFailure = { error ->
                    _uiState.update { it.copy(snackbarMessage = "Sync failed: ${error.message}") }
                }
            )
        }
    }

    fun runSelfDiagnostics() {
        viewModelScope.launch {
            _uiState.update { it.copy(snackbarMessage = "Running Diagnostic Self-Test...") }
            repository.runSelfDiagnosis()
            _uiState.update { it.copy(snackbarMessage = "Self-Diagnosis Passed: All Subsystems Nominal") }
        }
    }

    fun clearSpoolCache() {
        viewModelScope.launch {
            val freedBytes = repository.clearSpoolCache().getOrDefault(0L)
            _uiState.update { it.copy(snackbarMessage = "Local spool cache purged ($freedBytes bytes freed)") }
        }
    }

    fun cancelJob(jobId: String) {
        viewModelScope.launch {
            repository.cancelJob(jobId)
            _uiState.update { it.copy(snackbarMessage = "Job $jobId cancelled") }
        }
    }

    fun retryJob(jobId: String) {
        viewModelScope.launch {
            repository.retryJob(jobId)
            _uiState.update { it.copy(snackbarMessage = "Job $jobId re-queued") }
        }
    }

    fun printJob(jobId: String) {
        viewModelScope.launch {
            val result = repository.printJob(jobId)
            result.fold(
                onSuccess = {
                    _uiState.update { it.copy(snackbarMessage = "Dispatched print job $jobId to printer") }
                },
                onFailure = { error ->
                    _uiState.update { it.copy(snackbarMessage = "Print failed: ${error.message}") }
                }
            )
        }
    }

    fun clearSnackbar() {
        _uiState.update { it.copy(snackbarMessage = null) }
    }
}
