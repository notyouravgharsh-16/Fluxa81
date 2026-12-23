package com.fluxa.connector.service

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.fluxa.connector.data.storage.SecureStorage
import com.fluxa.connector.util.DiagnosticLogger

class BootReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: return
        if (action == Intent.ACTION_BOOT_COMPLETED || action == Intent.ACTION_MY_PACKAGE_REPLACED) {
            val storage = SecureStorage(context.applicationContext)
            if (!storage.isPaired()) {
                DiagnosticLogger.log(
                    level = DiagnosticLogger.Level.INFO,
                    component = "BootReceiver",
                    event = "BOOT_SKIPPED_UNPAIRED",
                    details = action
                )
                return
            }
            DiagnosticLogger.log(
                level = DiagnosticLogger.Level.INFO,
                component = "BootReceiver",
                event = "BOOT_RECOVERY_TRIGGERED",
                connectorId = storage.connectorId,
                details = action
            )
            ConnectorForegroundService.startOrSchedule(context)
        }
    }
}
