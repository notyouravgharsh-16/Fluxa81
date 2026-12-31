package com.fluxa.connector.ui

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.viewModels
import androidx.compose.animation.*
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import com.fluxa.connector.FluxaApp
import com.fluxa.connector.domain.model.ConnectionStatus
import com.fluxa.connector.domain.model.JobState
import com.fluxa.connector.domain.model.PrinterStatus
import com.fluxa.connector.service.ConnectorForegroundService
import com.fluxa.connector.ui.components.*
import com.fluxa.connector.ui.screens.*
import com.fluxa.connector.ui.theme.FluxaTheme
import com.fluxa.connector.ui.theme.ObsidianBg

class MainActivity : ComponentActivity() {

    private val viewModel: ConnectorViewModel by viewModels()
    private val discoveryPermissions = registerForActivityResult(
        androidx.activity.result.contract.ActivityResultContracts.RequestMultiplePermissions()
    ) { viewModel.discoverPrinters() }

    private fun discoverPrinters() {
        val missing = mutableListOf<String>()
        if (android.os.Build.VERSION.SDK_INT >= 31) {
            if (checkSelfPermission(android.Manifest.permission.BLUETOOTH_CONNECT) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                missing.add(android.Manifest.permission.BLUETOOTH_CONNECT)
            }
            if (checkSelfPermission(android.Manifest.permission.BLUETOOTH_SCAN) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                missing.add(android.Manifest.permission.BLUETOOTH_SCAN)
            }
        }
        if (android.os.Build.VERSION.SDK_INT >= 33) {
            if (checkSelfPermission(android.Manifest.permission.NEARBY_WIFI_DEVICES) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                missing.add(android.Manifest.permission.NEARBY_WIFI_DEVICES)
            }
        } else {
            if (checkSelfPermission(android.Manifest.permission.ACCESS_COARSE_LOCATION) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                missing.add(android.Manifest.permission.ACCESS_COARSE_LOCATION)
            }
            if (checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                missing.add(android.Manifest.permission.ACCESS_FINE_LOCATION)
            }
        }
        if (missing.isNotEmpty()) {
            discoveryPermissions.launch(missing.toTypedArray())
        } else {
            viewModel.discoverPrinters()
        }
    }

    private val notificationPermissionLauncher = registerForActivityResult(
        androidx.activity.result.contract.ActivityResultContracts.RequestPermission()
    ) { /* Service starts regardless; permission controls Android 13+ notification visibility */ }

    private fun ensureNotificationPermissionIfNeeded() {
        if (android.os.Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) !=
            android.content.pm.PackageManager.PERMISSION_GRANTED
        ) {
            notificationPermissionLauncher.launch(android.Manifest.permission.POST_NOTIFICATIONS)
        }
    }

    override fun onResume() {
        super.onResume()
        if ((application as? FluxaApp)?.secureStorage?.isPaired() == true) {
            ConnectorForegroundService.startOrSchedule(this)
        }
        viewModel.onForegroundResumed()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if ((application as? FluxaApp)?.secureStorage?.isPaired() == true) {
            ensureNotificationPermissionIfNeeded()
            ConnectorForegroundService.startOrSchedule(this)
        }
        setContent {
            FluxaTheme {
                val uiState by viewModel.uiState.collectAsState()
                val snackbarHostState = remember { SnackbarHostState() }

                LaunchedEffect(uiState.connectionStatus) {
                    val paired = (application as? FluxaApp)?.secureStorage?.isPaired() == true
                    when {
                        paired && uiState.connectionStatus != ConnectionStatus.UNPAIRED -> {
                            ensureNotificationPermissionIfNeeded()
                            ConnectorForegroundService.startOrSchedule(this@MainActivity)
                        }
                        !paired && uiState.connectionStatus == ConnectionStatus.UNPAIRED -> {
                            ConnectorForegroundService.stop(this@MainActivity)
                        }
                    }
                }

                LaunchedEffect(uiState.snackbarMessage) {
                    uiState.snackbarMessage?.let { message ->
                        snackbarHostState.showSnackbar(message)
                        viewModel.clearSnackbar()
                    }
                }

                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(ObsidianBg)
                ) {
                    if (uiState.connectionStatus == ConnectionStatus.UNPAIRED) {
                        PairingScreen(
                            onPairSuccess = { token, url -> viewModel.pairWorkspace(token, url) },
                            onDemoLogin = { viewModel.enterDemoMode() },
                            isLoading = uiState.isPairingLoading,
                            errorMessage = uiState.pairingErrorMessage
                        )
                    } else {
                        Scaffold(
                            containerColor = ObsidianBg,
                            topBar = {
                                FluxaTopBar(
                                    organizationName = uiState.connectorInfo.organizationName,
                                    status = uiState.connectionStatus,
                                    terminalName = uiState.connectorInfo.hostname
                                )
                            },
                            bottomBar = {
                                FluxaNavigationBar(
                                    currentTab = uiState.currentTab,
                                    onTabSelected = { tab -> viewModel.selectTab(tab) }
                                )
                            },
                            snackbarHost = { SnackbarHost(hostState = snackbarHostState) }
                        ) { innerPadding ->
                            Box(
                                modifier = Modifier
                                    .fillMaxSize()
                                    .padding(innerPadding)
                            ) {
                                AnimatedContent(
                                    targetState = uiState.currentTab,
                                    transitionSpec = {
                                        fadeIn() togetherWith fadeOut()
                                    },
                                    label = "tabTransition"
                                ) { tab ->
                                    when (tab) {
                                        NavigationTab.DASHBOARD -> {
                                            val activeJob = uiState.jobs.firstOrNull {
                                                it.state == JobState.DOWNLOADING || it.state == JobState.VERIFYING ||
                                                it.state == JobState.CLAIMING || it.state == JobState.PROCESSING ||
                                                it.state == JobState.WAITING_FOR_PRINTER
                                            }
                                            val pendingCount = uiState.jobs.count {
                                                it.state == JobState.QUEUED || it.state == JobState.RECEIVED ||
                                                it.state == JobState.CLAIMING || it.state == JobState.WAITING_FOR_PRINTER
                                            }

                                            DashboardScreen(
                                                connectorInfo = uiState.connectorInfo,
                                                connectionStatus = uiState.connectionStatus,
                                                activeJob = activeJob,
                                                pendingJobsCount = pendingCount,
                                                printers = uiState.printers,
                                                telemetry = uiState.telemetry,
                                                onNavigateToJobs = { viewModel.selectTab(NavigationTab.JOBS) },
                                                onNavigateToPrinters = { viewModel.selectTab(NavigationTab.DEVICES) },
                                                onTriggerTestPrint = { viewModel.triggerTestPrint() },
                                                onSyncNow = { viewModel.syncCloudNow() }
                                            )
                                        }
                                        NavigationTab.JOBS -> {
                                            val isPrinterOnline = uiState.useSystemPrintService ||
                                                uiState.printers.any { it.status == PrinterStatus.ONLINE }
                                            JobsScreen(
                                                jobs = uiState.jobs,
                                                isPrinterOnline = isPrinterOnline,
                                                onCancelJob = { jobId -> viewModel.cancelJob(jobId) },
                                                onRetryJob = { jobId -> viewModel.retryJob(jobId) },
                                                onPrintJob = { jobId -> viewModel.printJob(jobId) }
                                            )
                                        }
                                        NavigationTab.DEVICES -> {
                                            PrintersScreen(
                                                printers = uiState.printers,
                                                discoveryWarning = uiState.discoveryWarning,
                                                onTestPrint = { printer -> viewModel.triggerTestPrint(printer) },
                                                onDiscoverPrinters = { discoverPrinters() },
                                                onConfigurePrinter = { id, protocol, width -> viewModel.configurePrinter(id, protocol, width) },
                                                onSaveManualPrinter = { host, protocol, port, name, existingId, onResult ->
                                                    viewModel.addOrUpdateManualPrinter(host, protocol, port, name, existingId, onResult)
                                                },
                                                onRemoveManualPrinter = { id -> viewModel.removeManualPrinter(id) }
                                            )
                                        }
                                        NavigationTab.ACTIVITY -> {
                                            DiagnosticsScreen(
                                                telemetry = uiState.telemetry,
                                                logs = uiState.logs,
                                                onRunSelfTest = { viewModel.runSelfDiagnostics() },
                                                onClearLogs = { /* Clear logs */ }
                                            )
                                        }
                                        NavigationTab.SETTINGS -> {
                                            SettingsScreen(
                                                connectorInfo = uiState.connectorInfo,
                                                onClearSpoolCache = { viewModel.clearSpoolCache() },
                                                onUnpairWorkspace = { viewModel.unpairWorkspace() },
                                                useSystemPrintService = uiState.useSystemPrintService,
                                                onToggleSystemPrintService = { viewModel.setUseSystemPrintService(it) }
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
