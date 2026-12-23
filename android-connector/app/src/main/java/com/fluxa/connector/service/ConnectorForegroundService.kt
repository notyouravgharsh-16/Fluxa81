package com.fluxa.connector.service

import android.app.ForegroundServiceStartNotAllowedException
import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.fluxa.connector.FluxaApp
import com.fluxa.connector.R
import com.fluxa.connector.data.storage.SecureStorage
import com.fluxa.connector.ui.MainActivity
import com.fluxa.connector.util.DiagnosticLogger
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

class ConnectorForegroundService : Service() {

    private val serviceScope = CoroutineScope(Dispatchers.IO + SupervisorJob())
    private var syncJob: Job? = null
    private var connectivityManager: ConnectivityManager? = null
    private var networkCallback: ConnectivityManager.NetworkCallback? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        FluxaApp.ensureNotificationChannel(this)
        registerNetworkCallback()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        FluxaApp.ensureNotificationChannel(this)
        val notification = createNotification()
        ServiceCompat.startForeground(
            this,
            NOTIFICATION_ID,
            notification,
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            } else {
                0
            }
        )

        val app = application as? FluxaApp
        if (app?.secureStorage?.isPaired() != true) {
            DiagnosticLogger.log(
                level = DiagnosticLogger.Level.INFO,
                component = "ConnectorForegroundService",
                event = "SERVICE_STOP_UNPAIRED"
            )
            stopSelf()
            return START_NOT_STICKY
        }

        DiagnosticLogger.log(
            level = DiagnosticLogger.Level.INFO,
            component = "ConnectorForegroundService",
            event = "SERVICE_STARTED",
            connectorId = app.secureStorage.connectorId
        )

        startPeriodicSync()
        return START_STICKY
    }

    private fun registerNetworkCallback() {
        val manager = getSystemService(ConnectivityManager::class.java) ?: return
        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                serviceScope.launch {
                    val app = application as? FluxaApp ?: return@launch
                    if (!app.secureStorage.isPaired()) return@launch
                    DiagnosticLogger.log(
                        level = DiagnosticLogger.Level.INFO,
                        component = "ConnectorForegroundService",
                        event = "NETWORK_RECONNECTED",
                        connectorId = app.secureStorage.connectorId
                    )
                    runCatching { app.printerDiscovery.scanPrinters() }
                    runCatching { app.repository.syncCloudNow() }
                }
            }
        }
        try {
            manager.registerDefaultNetworkCallback(callback)
            connectivityManager = manager
            networkCallback = callback
        } catch (t: Throwable) {
            DiagnosticLogger.log(
                level = DiagnosticLogger.Level.WARN,
                component = "ConnectorForegroundService",
                event = "NETWORK_CALLBACK_REGISTER_FAILED",
                errorCategory = "NETWORK_MONITOR",
                failureReason = t.message ?: t.javaClass.simpleName
            )
        }
    }

    private fun startPeriodicSync() {
        if (syncJob?.isActive == true) return
        syncJob = serviceScope.launch {
            while (isActive) {
                val app = application as? FluxaApp
                if (app == null || !app.secureStorage.isPaired()) {
                    stopSelf()
                    break
                }
                try {
                    app.repository.syncCloudNow()
                } catch (t: Throwable) {
                    DiagnosticLogger.log(
                        level = DiagnosticLogger.Level.WARN,
                        component = "ConnectorForegroundService",
                        event = "SERVICE_SYNC_ERROR",
                        connectorId = app.secureStorage.connectorId,
                        errorCategory = "SYNC_LOOP",
                        failureReason = t.message ?: t.javaClass.simpleName
                    )
                }
                delay(SYNC_INTERVAL_MS)
            }
        }
    }

    override fun onDestroy() {
        networkCallback?.let { cb ->
            runCatching { connectivityManager?.unregisterNetworkCallback(cb) }
        }
        networkCallback = null
        connectivityManager = null
        syncJob?.cancel()
        serviceScope.cancel()
        super.onDestroy()
    }

    private fun createNotification(): Notification {
        val pendingIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE
        )

        return NotificationCompat.Builder(this, FluxaApp.CHANNEL_ID)
            .setContentTitle(getString(R.string.service_running_title))
            .setContentText(getString(R.string.service_running_content))
            .setSmallIcon(R.drawable.ic_launcher_foreground)
            .setContentIntent(pendingIntent)
            .setOngoing(true)
            .build()
    }

    companion object {
        private const val NOTIFICATION_ID = 1001
        private const val SYNC_INTERVAL_MS = 10_000L

        fun startOrSchedule(context: Context) {
            val appContext = context.applicationContext
            if (!SecureStorage(appContext).isPaired()) {
                return
            }
            ConnectorSyncWorker.enqueuePeriodic(appContext)
            val serviceIntent = Intent(appContext, ConnectorForegroundService::class.java)
            try {
                ContextCompat.startForegroundService(appContext, serviceIntent)
            } catch (e: Throwable) {
                val blockedInBackground = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                    e is ForegroundServiceStartNotAllowedException
                DiagnosticLogger.log(
                    level = DiagnosticLogger.Level.WARN,
                    component = "ConnectorForegroundService",
                    event = "FGS_START_DEFERRED_TO_WORKER",
                    errorCategory = if (blockedInBackground) "FGS_BG_RESTRICTED" else "FGS_START",
                    failureReason = e.message ?: e.javaClass.simpleName
                )
                ConnectorSyncWorker.enqueueImmediate(appContext)
            }
        }

        fun stop(context: Context) {
            val appContext = context.applicationContext
            ConnectorSyncWorker.cancelAll(appContext)
            runCatching {
                appContext.stopService(Intent(appContext, ConnectorForegroundService::class.java))
            }
        }
    }
}
