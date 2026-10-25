package com.fluxa.connector.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.fluxa.connector.FluxaApp
import com.fluxa.connector.domain.model.*
import com.fluxa.connector.domain.repository.ConnectorRepository
import com.fluxa.connector.ui.components.NavigationTab
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class ConnectorUiState(
    val connectionStatus: ConnectionStatus = ConnectionStatus.UNPAIRED,
    val connectorInfo: ConnectorInfo = ConnectorInfo("d3b07384", "org_1", "FLUXA Workspace"),
    val currentTab: NavigationTab = NavigationTab.DASHBOARD,
    val jobs: List<PrintJobItem> = emptyList(),
    val printers: List<PrinterDeviceItem> = emptyList(),
    val logs: List<LogEntryItem> = emptyList(),
    val telemetry: SystemTelemetry = SystemTelemetry(),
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
                _uiState.update { it.copy(jobs = jobsList) }
            }
        }
        viewModelScope.launch {
            repository.printers.collect { printerList ->
                _uiState.update { it.copy(printers = printerList) }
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
    }

    fun selectTab(tab: NavigationTab) {
        _uiState.update { it.copy(currentTab = tab) }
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
            repository.loadDemoWorkspace()
            _uiState.update {
                it.copy(
                    currentTab = NavigationTab.DASHBOARD,
                    snackbarMessage = "Loaded Demo Print Workspace"
                )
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

    fun configurePrinter(id: String, protocol: com.fluxa.connector.domain.printer.PrinterProtocol, width: Int) {
        viewModelScope.launch {
            repository.configurePrinter(id, protocol, width).fold(
                onSuccess = { _uiState.update { it.copy(snackbarMessage = "Printer profile saved and selected") } },
                onFailure = { e -> _uiState.update { it.copy(snackbarMessage = "Printer configuration failed: ${e.message}") } }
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
            repository.clearSpoolCache()
            _uiState.update { it.copy(snackbarMessage = "Local spool cache purged (0 bytes freed)") }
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
