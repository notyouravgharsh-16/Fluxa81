package com.fluxa.connector

import android.app.Activity
import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.os.Build
import android.os.Bundle
import com.fluxa.connector.data.printer.AndroidPrinterDiscoveryRepository
import com.fluxa.connector.data.printer.CompositePrinterEngine
import com.fluxa.connector.data.repository.NetworkConnectorRepository
import com.fluxa.connector.data.spool.LocalSpoolStorage
import com.fluxa.connector.data.storage.SecureStorage
import com.fluxa.connector.domain.printer.PrinterDiscoveryRepository
import com.fluxa.connector.domain.printer.PrinterPrintRepository
import com.fluxa.connector.domain.repository.ConnectorRepository
import com.fluxa.connector.domain.spool.SpoolStorage
import java.lang.ref.WeakReference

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

    @Volatile
    private var resumedActivityRef: WeakReference<Activity>? = null

    val currentResumedActivity: Activity?
        get() = resumedActivityRef?.get()?.takeIf { !it.isFinishing && !it.isDestroyed }

    override fun onCreate() {
        super.onCreate()
        instance = this
        registerActivityTracker()
        secureStorage = SecureStorage(this)
        spoolStorage = LocalSpoolStorage(cacheDir)
        printerEngine = CompositePrinterEngine(
            context = this,
            activityProvider = { currentResumedActivity },
            forceSystemPrintService = { secureStorage.useSystemPrintService }
        )
        printerDiscovery = AndroidPrinterDiscoveryRepository(this)
        repository = NetworkConnectorRepository(
            context = this,
            storage = secureStorage,
            spoolStorage = spoolStorage,
            printerEngine = printerEngine,
            printerDiscovery = printerDiscovery,
            isForegroundPrintUiAvailable = { currentResumedActivity != null }
        )
        createNotificationChannel()
    }

    private fun registerActivityTracker() {
        registerActivityLifecycleCallbacks(object : ActivityLifecycleCallbacks {
            override fun onActivityResumed(activity: Activity) {
                resumedActivityRef = WeakReference(activity)
            }

            override fun onActivityPaused(activity: Activity) {
                if (resumedActivityRef?.get() === activity) {
                    resumedActivityRef = null
                }
            }

            override fun onActivityDestroyed(activity: Activity) {
                if (resumedActivityRef?.get() === activity) {
                    resumedActivityRef = null
                }
            }

            override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {}
            override fun onActivityStarted(activity: Activity) {}
            override fun onActivityStopped(activity: Activity) {}
            override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
        })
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
