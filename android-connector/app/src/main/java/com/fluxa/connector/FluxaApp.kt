package com.fluxa.connector

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.os.Build
import com.fluxa.connector.data.printer.AndroidPrinterDiscoveryRepository
import com.fluxa.connector.data.printer.CompositePrinterEngine
import com.fluxa.connector.data.repository.NetworkConnectorRepository
import com.fluxa.connector.data.spool.LocalSpoolStorage
import com.fluxa.connector.data.storage.SecureStorage
import com.fluxa.connector.domain.printer.PrinterDiscoveryRepository
import com.fluxa.connector.domain.printer.PrinterPrintRepository
import com.fluxa.connector.domain.repository.ConnectorRepository
import com.fluxa.connector.domain.spool.SpoolStorage

class FluxaApp : Application() {

    lateinit var secureStorage: SecureStorage
        private set

    lateinit var spoolStorage: SpoolStorage
        private set

    lateinit var printerEngine: PrinterPrintRepository
        private set

    lateinit var printerDiscovery: PrinterDiscoveryRepository
        private set

    lateinit var repository: ConnectorRepository
        private set

    override fun onCreate() {
        super.onCreate()
        instance = this
        secureStorage = SecureStorage(this)
        spoolStorage = LocalSpoolStorage(cacheDir)
        printerEngine = CompositePrinterEngine(this)
        printerDiscovery = AndroidPrinterDiscoveryRepository(this)
        repository = NetworkConnectorRepository(
            context = this,
            storage = secureStorage,
            spoolStorage = spoolStorage,
            printerEngine = printerEngine,
            printerDiscovery = printerDiscovery
        )
        createNotificationChannel()
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                getString(R.string.notification_channel_name),
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = getString(R.string.notification_channel_desc)
                setShowBadge(false)
            }

            val manager = getSystemService(NotificationManager::class.java)
            manager?.createNotificationChannel(channel)
        }
    }

    companion object {
        const val CHANNEL_ID = "fluxa_connector_daemon"

        lateinit var instance: FluxaApp
            private set
    }
}
