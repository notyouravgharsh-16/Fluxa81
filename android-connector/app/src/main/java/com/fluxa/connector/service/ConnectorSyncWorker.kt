package com.fluxa.connector.service

import android.content.Context
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.fluxa.connector.FluxaApp
import com.fluxa.connector.util.DiagnosticLogger
import java.util.concurrent.TimeUnit

/**
 * WorkManager safety net that recovers cloud sync, local spool processing, and daemon startup
 * if Android OS battery optimization or background limits suspend the foreground service.
 */
class ConnectorSyncWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result {
        val app = applicationContext as? FluxaApp ?: return Result.success()
        if (!app.secureStorage.isPaired()) {
            return Result.success()
        }

        DiagnosticLogger.log(
            level = DiagnosticLogger.Level.INFO,
            component = "ConnectorSyncWorker",
            event = "WORKER_SYNC_START",
            connectorId = app.secureStorage.connectorId
        )

        return try {
            val syncResult = app.repository.syncCloudNow()
            app.repository.flushForegroundPrintJobs()
            syncResult.fold(
                onSuccess = { Result.success() },
                onFailure = { error ->
                    DiagnosticLogger.log(
                        level = DiagnosticLogger.Level.WARN,
                        component = "ConnectorSyncWorker",
                        event = "WORKER_SYNC_RETRY",
                        connectorId = app.secureStorage.connectorId,
                        errorCategory = "SYNC_WORKER",
                        failureReason = error.message ?: "Sync failed"
                    )
                    Result.retry()
                }
            )
        } catch (t: Throwable) {
            DiagnosticLogger.log(
                level = DiagnosticLogger.Level.ERROR,
                component = "ConnectorSyncWorker",
                event = "WORKER_SYNC_EXCEPTION",
                connectorId = app.secureStorage.connectorId,
                errorCategory = "SYNC_WORKER",
                failureReason = t.message ?: t.javaClass.simpleName
            )
            Result.retry()
        }
    }

    companion object {
        private const val PERIODIC_WORK_NAME = "fluxa_connector_periodic_sync"
        private const val IMMEDIATE_WORK_NAME = "fluxa_connector_immediate_sync"

        private fun networkConstraints(): Constraints = Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .build()

        fun enqueuePeriodic(context: Context) {
            val request = PeriodicWorkRequestBuilder<ConnectorSyncWorker>(15, TimeUnit.MINUTES)
                .setConstraints(networkConstraints())
                .build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(
                PERIODIC_WORK_NAME,
                ExistingPeriodicWorkPolicy.KEEP,
                request
            )
        }

        fun enqueueImmediate(context: Context) {
            val request = OneTimeWorkRequestBuilder<ConnectorSyncWorker>()
                .setConstraints(networkConstraints())
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork(
                IMMEDIATE_WORK_NAME,
                ExistingWorkPolicy.REPLACE,
                request
            )
        }

        fun cancelAll(context: Context) {
            val wm = WorkManager.getInstance(context)
            wm.cancelUniqueWork(PERIODIC_WORK_NAME)
            wm.cancelUniqueWork(IMMEDIATE_WORK_NAME)
        }
    }
}
