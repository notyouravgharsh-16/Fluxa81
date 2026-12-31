package com.fluxa.connector.data.printer

import android.app.PendingIntent
import android.bluetooth.BluetoothClass
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.hardware.usb.UsbConstants
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbManager
import android.net.ConnectivityManager
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import androidx.core.content.ContextCompat
import com.fluxa.connector.data.printer.ipp.IppCapabilities
import com.fluxa.connector.domain.model.PrinterConnectionType
import com.fluxa.connector.domain.model.PrinterDeviceItem
import com.fluxa.connector.domain.model.PrinterReadinessState
import com.fluxa.connector.domain.model.PrinterStatus
import com.fluxa.connector.domain.printer.PrinterCapabilities
import com.fluxa.connector.domain.printer.PrinterDiscoveryRepository
import com.fluxa.connector.domain.printer.PrinterProtocol
import com.fluxa.connector.util.DiagnosticLogger
import com.google.gson.Gson
import com.google.gson.reflect.TypeToken
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.sync.withPermit
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.net.Inet4Address
import java.net.InetSocketAddress
import java.net.Socket
import java.util.Locale
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume

object BluetoothPrinterFilter {
    const val SPP_UUID_STRING = "00001101-0000-1000-8000-00805F9B34FB"
    val SPP_UUID: UUID = UUID.fromString(SPP_UUID_STRING)

    // Standard Android BluetoothClass.Device.Major constants
    const val MAJOR_MISC = 0x0000
    const val MAJOR_COMPUTER = 0x0100
    const val MAJOR_PHONE = 0x0200
    const val MAJOR_AUDIO_VIDEO = 0x0400
    const val MAJOR_IMAGING = 0x0600
    const val MAJOR_WEARABLE = 0x0700
    const val MAJOR_TOY = 0x0800
    const val MAJOR_HEALTH = 0x0900
    const val MAJOR_UNCATEGORIZED = 0x1F00

    // BluetoothDevice.DEVICE_TYPE_* constants (usable safely in pure JVM tests)
    const val TYPE_CLASSIC = 1
    const val TYPE_LE = 2
    const val TYPE_DUAL = 3

    val REJECTED_MAJOR_CLASSES: Set<Int> = setOf(
        MAJOR_AUDIO_VIDEO,
        MAJOR_PHONE,
        MAJOR_WEARABLE,
        MAJOR_COMPUTER,
        MAJOR_HEALTH,
        MAJOR_TOY
    )

    val PRINTER_KEYWORDS: List<String> = listOf(
        "print", "pos", "esc", "thermal", "epson", "star", "bixolon", "zebra",
        "brother", "hp", "canon", "pantum", "ricoh", "xerox", "kyocera",
        "mtp", "rpp", "gpt", "xp-"
    )

    fun isEligibleBluetoothDevice(
        majorDeviceClass: Int?,
        deviceName: String?,
        uuidStrings: List<String>?,
        hasRenderService: Boolean = false,
        deviceType: Int? = null
    ): Boolean {
        // Reject BLE-only devices: FLUXA Bluetooth transport requires Classic RFCOMM SPP.
        if (deviceType == TYPE_LE) {
            return false
        }

        // 1. Explicitly REJECT non-printer major classes
        if (majorDeviceClass != null && majorDeviceClass in REJECTED_MAJOR_CLASSES) {
            return false
        }

        // 2. ACCEPT if IMAGING (0x0600)
        if (majorDeviceClass == MAJOR_IMAGING) {
            return true
        }

        // 3. Fallback for UNCATEGORIZED (0x1F00), MISC (0x0000), or null class
        val isUncategorizedOrMisc = majorDeviceClass == null ||
            majorDeviceClass == MAJOR_UNCATEGORIZED ||
            majorDeviceClass == MAJOR_MISC

        if (isUncategorizedOrMisc) {
            // Check SPP UUID
            val hasSpp = uuidStrings?.any { it.equals(SPP_UUID_STRING, ignoreCase = true) } == true

            // Check printer keywords (case-insensitive)
            val lowerName = deviceName?.lowercase(Locale.ROOT) ?: ""
            val hasKeyword = PRINTER_KEYWORDS.any { lowerName.contains(it) }

            // Require transport-level evidence and avoid name-only acceptance.
            return (hasSpp || hasRenderService) && (hasRenderService || hasKeyword)
        }

        return false
    }

    fun isEligiblePrinter(device: BluetoothDevice): Boolean {
        val deviceType = try {
            device.type
        } catch (_: SecurityException) {
            null
        }
        val bluetoothClass = try {
            device.bluetoothClass
        } catch (e: SecurityException) {
            null
        }
        val majorClass = bluetoothClass?.majorDeviceClass
        val name = try {
            device.name
        } catch (e: SecurityException) {
            null
        }
        val uuidStrings = try {
            device.uuids?.map { it.toString() }
        } catch (e: SecurityException) {
            null
        }
        val hasRenderService = bluetoothClass?.hasService(BluetoothClass.Service.RENDER) == true
        return isEligibleBluetoothDevice(majorClass, name, uuidStrings, hasRenderService, deviceType)
    }

    fun detectBrand(name: String?): String {
        val lower = name?.lowercase(Locale.ROOT) ?: return "Printer"
        return when {
            "epson" in lower -> "Epson"
            "star" in lower -> "Star"
            "bixolon" in lower -> "Bixolon"
            "zebra" in lower -> "Zebra"
            "brother" in lower -> "Brother"
            "hp" in lower || "laserjet" in lower || "deskjet" in lower -> "HP"
            "canon" in lower -> "Canon"
            "pantum" in lower -> "Pantum"
            "ricoh" in lower -> "Ricoh"
            "xerox" in lower -> "Xerox"
            "kyocera" in lower -> "Kyocera"
            else -> "Printer"
        }
    }
}

class AndroidPrinterDiscoveryRepository(
    private val context: Context? = null
) : PrinterDiscoveryRepository {

    private data class ManualPrinterEntry(
        val id: String,
        val host: String,
        val protocol: String,
        val port: Int,
        val displayName: String? = null
    )

    private val gson = Gson()
    private val _discoveredPrinters = MutableStateFlow<List<PrinterDeviceItem>>(emptyList())
    override val discoveredPrinters: Flow<List<PrinterDeviceItem>> = _discoveredPrinters.asStateFlow()

    private val _defaultPrinter = MutableStateFlow<PrinterDeviceItem?>(null)
    override val defaultPrinter: Flow<PrinterDeviceItem?> = _defaultPrinter.asStateFlow()

    private val _discoveryWarning = MutableStateFlow<String?>(null)
    override val discoveryWarning: Flow<String?> = _discoveryWarning.asStateFlow()

    private val nsdManager = context?.getSystemService(Context.NSD_SERVICE) as? NsdManager
    private val discoveredMap = ConcurrentHashMap<String, PrinterDeviceItem>()
    private val manualPrinters = ConcurrentHashMap<String, ManualPrinterEntry>()
    private val permissionRequested = ConcurrentHashMap.newKeySet<String>()
    private val scanMutex = Mutex()
    private val resolveMutex = Mutex()
    private val discoveryScope = CoroutineScope(Dispatchers.IO + SupervisorJob())
    private val profiles = context?.getSharedPreferences("printer_profiles", Context.MODE_PRIVATE)
    private var selectedKey: String? = profiles?.getString("default", null)

    private val usbEventReceiver = object : BroadcastReceiver() {
        override fun onReceive(ctx: Context, intent: Intent) {
            when (intent.action) {
                usbPermissionAction(ctx),
                UsbManager.ACTION_USB_DEVICE_ATTACHED,
                UsbManager.ACTION_USB_DEVICE_DETACHED -> {
                    val granted = intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)
                    DiagnosticLogger.log(
                        level = DiagnosticLogger.Level.INFO,
                        component = "PrinterDiscovery",
                        event = "USB_HARDWARE_EVENT",
                        details = "${intent.action} granted=$granted"
                    )
                    discoveryScope.launch {
                        scanUsbPrinters(ctx)
                    }
                }
            }
        }
    }

    init {
        loadManualPrinters()
        context?.let { ctx ->
            val filter = IntentFilter().apply {
                addAction(usbPermissionAction(ctx))
                addAction(UsbManager.ACTION_USB_DEVICE_ATTACHED)
                addAction(UsbManager.ACTION_USB_DEVICE_DETACHED)
            }
            try {
                ContextCompat.registerReceiver(
                    ctx,
                    usbEventReceiver,
                    filter,
                    ContextCompat.RECEIVER_NOT_EXPORTED
                )
            } catch (e: Exception) {
                DiagnosticLogger.log(
                    level = DiagnosticLogger.Level.ERROR,
                    component = "PrinterDiscovery",
                    event = "USB_RECEIVER_REGISTER_FAILED",
                    errorCategory = "USB_DISCOVERY",
                    failureReason = "${e.javaClass.simpleName}: ${e.message}",
                    details = "Failed to register USB hardware BroadcastReceiver"
                )
                _discoveryWarning.value = "USB printer hot-plug detection unavailable: ${e.message ?: e.javaClass.simpleName}"
            }
        }
    }

    fun unregisterReceivers() {
        context?.let { ctx ->
            try {
                ctx.unregisterReceiver(usbEventReceiver)
            } catch (e: Exception) {
                DiagnosticLogger.log(
                    level = DiagnosticLogger.Level.WARN,
                    component = "PrinterDiscovery",
                    event = "USB_RECEIVER_UNREGISTER_FAILED",
                    details = "${e.javaClass.simpleName}: ${e.message}"
                )
            }
        }
        discoveryScope.cancel()
    }

    private fun loadManualPrinters() {
        val raw = profiles?.getString(KEY_MANUAL_PRINTERS, null) ?: return
        try {
            val type = object : TypeToken<List<ManualPrinterEntry>>() {}.type
            val list: List<ManualPrinterEntry> = gson.fromJson(raw, type) ?: emptyList()
            for (entry in list) {
                manualPrinters[entry.id] = entry
                val protocol = PrinterProtocol.entries.firstOrNull { it.name == entry.protocol } ?: PrinterProtocol.RAW_PDF
                val device = buildManualPrinterDevice(
                    id = entry.id,
                    host = entry.host,
                    protocol = protocol,
                    port = entry.port,
                    displayName = entry.displayName,
                    reachable = false,
                    ippProbe = null,
                    initialRestore = true
                )
                addOrUpdateDevice(device)
            }
        } catch (e: Exception) {
            DiagnosticLogger.log(
                level = DiagnosticLogger.Level.ERROR,
                component = "PrinterDiscovery",
                event = "MANUAL_PRINTERS_LOAD_FAILED",
                errorCategory = "STORAGE",
                failureReason = "${e.javaClass.simpleName}: ${e.message}",
                details = "Failed to parse persisted manual printers"
            )
            _discoveryWarning.value = "Failed to load saved manual printers: ${e.message ?: e.javaClass.simpleName}"
        }
    }

    private fun saveManualPrinters() {
        try {
            val json = gson.toJson(manualPrinters.values.sortedBy { it.id })
            profiles?.edit()?.putString(KEY_MANUAL_PRINTERS, json)?.apply()
        } catch (e: Exception) {
            DiagnosticLogger.log(
                level = DiagnosticLogger.Level.ERROR,
                component = "PrinterDiscovery",
                event = "MANUAL_PRINTERS_SAVE_FAILED",
                errorCategory = "STORAGE",
                failureReason = "${e.javaClass.simpleName}: ${e.message}"
            )
        }
    }

    private fun buildManualPrinterDevice(
        id: String,
        host: String,
        protocol: PrinterProtocol,
        port: Int,
        displayName: String?,
        reachable: Boolean,
        ippProbe: Pair<String, PrinterCapabilities>?,
        initialRestore: Boolean = false
    ): PrinterDeviceItem {
        val caps = ippProbe?.second
        val probedName = caps?.makeAndModel?.takeIf { it.isNotBlank() }
        val resolvedName = displayName?.trim()?.takeIf { it.isNotEmpty() }
            ?: probedName?.let { "$it ($host)" }
            ?: if (protocol == PrinterProtocol.IPP) "IPP Printer ($host:$port)" else "RAW Printer ($host:$port)"
        val resolvedStatus = when {
            initialRestore -> PrinterStatus.ONLINE
            !reachable -> PrinterStatus.OFFLINE
            protocol == PrinterProtocol.IPP && (caps?.isAcceptingJobs == false || caps?.printerState == 5) -> PrinterStatus.OFFLINE
            protocol == PrinterProtocol.IPP && caps?.printerState == 4 -> PrinterStatus.BUSY
            else -> PrinterStatus.ONLINE
        }
        val formats = when {
            protocol == PrinterProtocol.IPP -> caps?.documentFormats.orEmpty()
            protocol == PrinterProtocol.RAW_PDF -> setOf("application/pdf")
            else -> emptySet()
        }
        val resourcePath = if (protocol == PrinterProtocol.IPP) (ippProbe?.first ?: "/ipp/print") else ""
        val readinessReason = when {
            !initialRestore && !reachable -> "Unreachable on $host:$port (check Wi-Fi, IP, and port)"
            protocol == PrinterProtocol.IPP && caps?.printerStateReasons?.isNotEmpty() == true ->
                caps.printerStateReasons.joinToString()
            else -> null
        }
        return PrinterDeviceItem(
            id = id,
            name = resolvedName,
            brand = BluetoothPrinterFilter.detectBrand(probedName ?: resolvedName),
            model = probedName ?: if (protocol == PrinterProtocol.IPP) "Manual IPP Printer" else "Manual RAW TCP ($port)",
            connectionType = PrinterConnectionType.NETWORK_IP,
            protocol = protocol,
            documentFormats = formats,
            secure = (port == 443),
            status = resolvedStatus,
            ipAddress = host,
            port = port,
            resourcePath = resourcePath,
            macAddress = "$host:$port",
            isDefault = false,
            paperLevelPercent = if (resolvedStatus == PrinterStatus.OFFLINE) 0 else 100,
            healthPercent = if (resolvedStatus == PrinterStatus.OFFLINE) 20 else 100,
            readinessReason = readinessReason,
            capabilities = caps,
            isManual = true
        )
    }

    private fun hasManualPrinterForEndpoint(host: String, port: Int): Boolean {
        return manualPrinters.values.any { it.host.equals(host, ignoreCase = true) && it.port == port }
    }

    private fun usbPermissionAction(ctx: Context) = "${ctx.packageName}.USB_PERMISSION"

    private fun profileKey(device: PrinterDeviceItem) = "${device.connectionType}:${device.macAddress}:${device.port ?: 0}"

    private fun deriveReadinessState(device: PrinterDeviceItem): PrinterReadinessState {
        if (device.readinessState == PrinterReadinessState.UNSUPPORTED) return PrinterReadinessState.UNSUPPORTED
        if (device.readinessState == PrinterReadinessState.DISCOVERED &&
            device.connectionType == PrinterConnectionType.USB_OTG &&
            device.status == PrinterStatus.OFFLINE
        ) {
            return PrinterReadinessState.DISCOVERED
        }
        return when (device.status) {
            PrinterStatus.BUSY -> PrinterReadinessState.BUSY
            PrinterStatus.OFFLINE, PrinterStatus.ERROR, PrinterStatus.PAUSED, PrinterStatus.MAINTENANCE ->
                PrinterReadinessState.OFFLINE
            PrinterStatus.ONLINE -> {
                val effectiveProtocol = device.protocol
                when {
                    effectiveProtocol == PrinterProtocol.PRINT_SERVICE ||
                        effectiveProtocol == PrinterProtocol.RAW_PDF ||
                        effectiveProtocol == PrinterProtocol.ESC_POS -> PrinterReadinessState.READY
                    effectiveProtocol == PrinterProtocol.IPP &&
                        device.documentFormats.isNotEmpty() -> PrinterReadinessState.READY
                    effectiveProtocol == PrinterProtocol.IPP -> PrinterReadinessState.REACHABLE
                    effectiveProtocol == PrinterProtocol.AUTO &&
                        device.connectionType == PrinterConnectionType.NETWORK_IP &&
                        "application/pdf" in device.documentFormats -> PrinterReadinessState.READY
                    else -> PrinterReadinessState.DRIVER_REQUIRED
                }
            }
        }
    }

    private fun deriveReadinessReason(device: PrinterDeviceItem, readiness: PrinterReadinessState): String? {
        return when (readiness) {
            PrinterReadinessState.UNSUPPORTED -> device.readinessReason ?: "Device does not expose a printable endpoint"
            PrinterReadinessState.DRIVER_REQUIRED -> "Select printer protocol (RAW PDF, ESC/POS, or Android Print Service) in Devices"
            PrinterReadinessState.DISCOVERED -> "USB permission required before printer can accept jobs"
            PrinterReadinessState.REACHABLE -> "Endpoint reachable; awaiting capability confirmation"
            PrinterReadinessState.OFFLINE -> device.readinessReason ?: "Printer is ${device.status.name.lowercase()}"
            else -> null
        }
    }

    private fun publishDevices() {
        val list = discoveredMap.values.sortedBy { it.id }.map { it.copy(isDefault = profileKey(it) == selectedKey) }
        _defaultPrinter.value = list.firstOrNull { it.isDefault }
        _discoveredPrinters.value = list
    }

    private fun addOrUpdateDevice(device: PrinterDeviceItem) {
        val key = profileKey(device)
        val savedProtocol = profiles?.getString("$key.protocol", null)?.let { saved ->
            PrinterProtocol.entries.firstOrNull { it.name == saved }
        }
        val provisional = device.copy(
            protocol = savedProtocol ?: device.protocol,
            rasterWidthDots = profiles?.getInt("$key.width", 576) ?: 576
        )
        val readiness = deriveReadinessState(provisional)
        discoveredMap[device.id] = provisional.copy(
            readinessState = readiness,
            readinessReason = provisional.readinessReason ?: deriveReadinessReason(provisional, readiness)
        )
        publishDevices()
    }

    private suspend fun resolveNsdService(service: NsdServiceInfo): NsdServiceInfo? {
        val nsd = nsdManager ?: return null
        return resolveMutex.withLock {
            withTimeoutOrNull(1500L) {
                suspendCancellableCoroutine { continuation ->
                    nsd.resolveService(service, object : NsdManager.ResolveListener {
                        override fun onResolveFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {
                            DiagnosticLogger.log(
                                level = DiagnosticLogger.Level.WARN,
                                component = "PrinterDiscovery",
                                event = "NSD_RESOLVE_FAILED",
                                errorCategory = "MDNS_DISCOVERY",
                                failureReason = "NsdManager errorCode=$errorCode",
                                details = "service=${serviceInfo.serviceName} type=${serviceInfo.serviceType}"
                            )
                            if (continuation.isActive) continuation.resume(null)
                        }

                        override fun onServiceResolved(serviceInfo: NsdServiceInfo) {
                            if (continuation.isActive) continuation.resume(serviceInfo)
                        }
                    })
                }
            }
        }
    }

    private fun handleResolvedService(serviceInfo: NsdServiceInfo) {
        val host = if (Build.VERSION.SDK_INT >= 34) {
            serviceInfo.hostAddresses.filterIsInstance<Inet4Address>().firstOrNull()?.hostAddress
                ?: serviceInfo.hostAddresses.firstOrNull()?.hostAddress
                ?: @Suppress("DEPRECATION") serviceInfo.host?.hostAddress
        } else {
            @Suppress("DEPRECATION")
            serviceInfo.host?.hostAddress
        } ?: return

        val port = serviceInfo.port
        val name = serviceInfo.serviceName ?: "Unknown Network Printer"
        val id = "net_${host}_$port"
        val isIpp = serviceInfo.serviceType.contains("_ipp")
        val isIpps = serviceInfo.serviceType.contains("_ipps")
        val pdlBytes = serviceInfo.attributes["pdl"]
        val formats = pdlBytes?.toString(Charsets.UTF_8)?.split(',')?.map { it.trim().lowercase() }?.toSet() ?: emptySet()
        val rp = serviceInfo.attributes["rp"]?.toString(Charsets.UTF_8)?.let { "/${it.trimStart('/')}" } ?: "/ipp/print"

        val device = PrinterDeviceItem(
            id = id,
            name = name,
            brand = BluetoothPrinterFilter.detectBrand(name),
            model = if (isIpp) "IPP Printer" else "PDL Printer",
            connectionType = PrinterConnectionType.NETWORK_IP,
            protocol = if (isIpp) PrinterProtocol.IPP else PrinterProtocol.AUTO,
            documentFormats = formats,
            secure = isIpps,
            status = PrinterStatus.ONLINE,
            ipAddress = host,
            port = port,
            resourcePath = rp,
            macAddress = host,
            isDefault = false,
            paperLevelPercent = 100,
            healthPercent = 100
        )
        addOrUpdateDevice(device)
    }

    internal fun getLocalIpAddress(context: Context): String? = resolveLocalIpAddress(context)

    internal fun checkTcpPort(host: String, port: Int, timeoutMs: Int = 250): Boolean {
        return try {
            Socket().use { socket ->
                socket.connect(InetSocketAddress(host, port), timeoutMs)
                true
            }
        } catch (_: Exception) {
            false
        }
    }

    internal fun probeIppEndpoint(targetHost: String, port: Int, timeoutMs: Int = 1000): Pair<String, Set<String>>? {
        return probeIppDetails(targetHost, port, timeoutMs)?.let { (path, caps) -> path to caps.documentFormats }
    }

    internal fun probeIppDetails(
        targetHost: String,
        port: Int,
        timeoutMs: Int = 1000,
        useTls: Boolean = (port == 443)
    ): Pair<String, PrinterCapabilities>? {
        val client = OkHttpClient.Builder()
            .connectTimeout(timeoutMs.toLong(), TimeUnit.MILLISECONDS)
            .readTimeout(timeoutMs.toLong(), TimeUnit.MILLISECONDS)
            .followRedirects(false)
            .build()

        val httpScheme = if (useTls) "https" else "http"
        val ippScheme = if (useTls) "ipps" else "ipp"

        for (path in IppCapabilities.CANDIDATE_PATHS) {
            try {
                val url = okhttp3.HttpUrl.Builder()
                    .scheme(httpScheme)
                    .host(targetHost)
                    .port(port)
                    .encodedPath(path)
                    .build()
                val uri = "$ippScheme://$targetHost:$port$path"
                val body = IppCapabilities.request(uri).toRequestBody("application/ipp".toMediaTypeOrNull())
                val request = Request.Builder()
                    .url(url)
                    .post(body)
                    .addHeader("Content-Type", "application/ipp")
                    .addHeader("User-Agent", "FLUXA-Android-IPP/2.0")
                    .build()

                client.newCall(request).execute().use { response ->
                    val ct = response.header("Content-Type")?.substringBefore(';')?.trim()
                    if (response.isSuccessful && ct == "application/ipp") {
                        val bytes = response.body?.bytes() ?: byteArrayOf()
                        val caps = try {
                            IppCapabilities.parse(bytes)
                        } catch (e: Exception) {
                            DiagnosticLogger.log(
                                level = DiagnosticLogger.Level.WARN,
                                component = "PrinterDiscovery",
                                event = "IPP_CAPABILITIES_PARSE_FAILED",
                                errorCategory = "IPP_PROBE",
                                failureReason = "${e.javaClass.simpleName}: ${e.message}",
                                details = "host=$targetHost port=$port path=$path bytes=${bytes.size}"
                            )
                            PrinterCapabilities(protocol = PrinterProtocol.IPP, documentFormats = emptySet())
                        }
                        return Pair(path, caps)
                    } else if (response.code != 404) {
                        DiagnosticLogger.log(
                            level = DiagnosticLogger.Level.WARN,
                            component = "PrinterDiscovery",
                            event = "IPP_PROBE_UNEXPECTED_RESPONSE",
                            errorCategory = "IPP_PROBE",
                            details = "host=$targetHost port=$port path=$path http=${response.code} contentType=${ct ?: "none"}"
                        )
                    }
                }
            } catch (e: Exception) {
                DiagnosticLogger.log(
                    level = DiagnosticLogger.Level.WARN,
                    component = "PrinterDiscovery",
                    event = "IPP_PROBE_FAILED",
                    errorCategory = "IPP_PROBE",
                    failureReason = "${e.javaClass.simpleName}: ${e.message}",
                    details = "host=$targetHost port=$port path=$path scheme=$httpScheme"
                )
            }
        }
        return null
    }

    private suspend fun scanSubnetPorts(context: Context) = coroutineScope {
        val localIp = getLocalIpAddress(context) ?: return@coroutineScope
        val parts = localIp.split('.')
        if (parts.size != 4) return@coroutineScope
        val subnetPrefix = "${parts[0]}.${parts[1]}.${parts[2]}"
        val ownHostSuffix = parts[3].toIntOrNull() ?: -1

        val semaphore = Semaphore(32)

        val sweepJobs = (1..254).filter { it != ownHostSuffix }.map { hostSuffix ->
            val targetHost = "$subnetPrefix.$hostSuffix"
            async(Dispatchers.IO) {
                val is631Open = semaphore.withPermit { checkTcpPort(targetHost, 631) }
                val is9100Open = semaphore.withPermit { checkTcpPort(targetHost, 9100) }

                if (is631Open && !hasManualPrinterForEndpoint(targetHost, 631)) {
                    val id631 = "net_${targetHost}_631"
                    val existing = discoveredMap[id631]
                    if (existing == null || existing.name.startsWith("IPP Printer (") || existing.name.startsWith("RAW Printer (") || existing.name.startsWith("Network Device (")) {
                        // Validate if port 631 actually responds to IPP on candidate paths
                        val ippValidation = probeIppDetails(targetHost, 631)
                        if (ippValidation != null) {
                            val (workingPath, caps) = ippValidation
                            val resolvedStatus = when {
                                caps.isAcceptingJobs == false || caps.printerState == 5 -> PrinterStatus.OFFLINE
                                caps.printerState == 4 -> PrinterStatus.BUSY
                                else -> PrinterStatus.ONLINE
                            }
                            val resolvedModel = caps.makeAndModel ?: "IPP Network Printer"
                            val resolvedBrand = caps.makeAndModel?.let { BluetoothPrinterFilter.detectBrand(it) } ?: "Network Printer"
                            val device = PrinterDeviceItem(
                                id = id631,
                                name = caps.makeAndModel?.let { "$it ($targetHost)" } ?: "IPP Printer ($targetHost:631)",
                                brand = resolvedBrand,
                                model = resolvedModel,
                                connectionType = PrinterConnectionType.NETWORK_IP,
                                protocol = PrinterProtocol.IPP,
                                documentFormats = caps.documentFormats,
                                secure = false,
                                status = resolvedStatus,
                                ipAddress = targetHost,
                                port = 631,
                                resourcePath = workingPath,
                                macAddress = targetHost,
                                isDefault = false,
                                paperLevelPercent = 100,
                                healthPercent = if (resolvedStatus == PrinterStatus.OFFLINE) 20 else 100,
                                readinessReason = if (caps.printerStateReasons.isNotEmpty()) caps.printerStateReasons.joinToString() else null,
                                capabilities = caps
                            )
                            addOrUpdateDevice(device)
                        } else if (is9100Open && !hasManualPrinterForEndpoint(targetHost, 9100)) {
                            // Port 631 is open but does NOT speak IPP, while port 9100 is open -> register as RAW (needs driver confirmation)
                            val id9100 = "net_${targetHost}_9100"
                            val device = PrinterDeviceItem(
                                id = id9100,
                                name = "RAW Printer ($targetHost:9100)",
                                brand = "Network Printer",
                                model = "JetDirect / RAW 9100",
                                connectionType = PrinterConnectionType.NETWORK_IP,
                                protocol = PrinterProtocol.AUTO,
                                documentFormats = emptySet(),
                                secure = false,
                                status = PrinterStatus.ONLINE,
                                ipAddress = targetHost,
                                port = 9100,
                                resourcePath = "",
                                macAddress = targetHost,
                                isDefault = false,
                                paperLevelPercent = 100,
                                healthPercent = 100
                            )
                            addOrUpdateDevice(device)
                        } else {
                            // Port 631 is open (e.g. web portal / router / NAS) but not an IPP printer; NEVER mark ONLINE or printable!
                            val device = PrinterDeviceItem(
                                id = id631,
                                name = "Network Device ($targetHost:631)",
                                brand = "Network Device",
                                model = "Unverified Device (Port 631)",
                                connectionType = PrinterConnectionType.NETWORK_IP,
                                protocol = PrinterProtocol.AUTO,
                                documentFormats = emptySet(),
                                secure = false,
                                status = PrinterStatus.OFFLINE,
                                ipAddress = targetHost,
                                port = 631,
                                resourcePath = "",
                                macAddress = targetHost,
                                isDefault = false,
                                paperLevelPercent = 0,
                                healthPercent = 0,
                                readinessState = PrinterReadinessState.UNSUPPORTED,
                                readinessReason = "Port 631 responded over TCP but rejected IPP Get-Printer-Attributes"
                            )
                            addOrUpdateDevice(device)
                        }
                    }
                } else if (is9100Open && !hasManualPrinterForEndpoint(targetHost, 9100)) {
                    val id9100 = "net_${targetHost}_9100"
                    val existing = discoveredMap[id9100]
                    if (existing == null || existing.name.startsWith("RAW Printer (") || existing.name.startsWith("IPP Printer (")) {
                        val device = PrinterDeviceItem(
                            id = id9100,
                            name = "RAW Printer ($targetHost:9100)",
                            brand = "Network Printer",
                            model = "JetDirect / RAW 9100",
                            connectionType = PrinterConnectionType.NETWORK_IP,
                            protocol = PrinterProtocol.AUTO,
                            documentFormats = emptySet(),
                            secure = false,
                            status = PrinterStatus.ONLINE,
                            ipAddress = targetHost,
                            port = 9100,
                            resourcePath = "",
                            macAddress = targetHost,
                            isDefault = false,
                            paperLevelPercent = 100,
                            healthPercent = 100
                        )
                        addOrUpdateDevice(device)
                    }
                }
            }
        }
        sweepJobs.awaitAll()
    }

    private suspend fun scanNetworkPrinters(context: Context): List<String> {
        val warnings = mutableListOf<String>()

        if (Build.VERSION.SDK_INT >= 33) {
            val hasNearby = ContextCompat.checkSelfPermission(
                context,
                android.Manifest.permission.NEARBY_WIFI_DEVICES
            ) == android.content.pm.PackageManager.PERMISSION_GRANTED
            if (!hasNearby) {
                val msg = "Nearby Wi-Fi Devices permission is required for mDNS printer discovery. Grant it or use Manual IP."
                warnings.add(msg)
                DiagnosticLogger.log(
                    level = DiagnosticLogger.Level.WARN,
                    component = "PrinterDiscovery",
                    event = "MISSING_NEARBY_WIFI_PERMISSION",
                    errorCategory = "PERMISSION",
                    failureReason = msg
                )
            }
        } else {
            val hasLocation = ContextCompat.checkSelfPermission(
                context,
                android.Manifest.permission.ACCESS_FINE_LOCATION
            ) == android.content.pm.PackageManager.PERMISSION_GRANTED
            if (!hasLocation) {
                val msg = "Location permission is required for Wi-Fi/mDNS printer discovery on Android 12 and below."
                warnings.add(msg)
                DiagnosticLogger.log(
                    level = DiagnosticLogger.Level.WARN,
                    component = "PrinterDiscovery",
                    event = "MISSING_LOCATION_PERMISSION",
                    errorCategory = "PERMISSION",
                    failureReason = msg
                )
            }
        }

        val localIp = getLocalIpAddress(context)
        if (localIp.isNullOrBlank()) {
            val msg = "Wi-Fi / local network unavailable. Connect to the printer's Wi-Fi or add a printer by Manual IP."
            warnings.add(msg)
            DiagnosticLogger.log(
                level = DiagnosticLogger.Level.WARN,
                component = "PrinterDiscovery",
                event = "WIFI_UNAVAILABLE",
                errorCategory = "NETWORK",
                failureReason = msg
            )
            return warnings
        }

        val wifiManager = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
        val multicastLock = try {
            wifiManager?.createMulticastLock("fluxa_mdns_lock")?.apply {
                setReferenceCounted(true)
                acquire()
            }
        } catch (e: Exception) {
            val msg = "Could not acquire Wi-Fi multicast lock for mDNS discovery: ${e.message ?: e.javaClass.simpleName}"
            warnings.add(msg)
            DiagnosticLogger.log(
                level = DiagnosticLogger.Level.WARN,
                component = "PrinterDiscovery",
                event = "MULTICAST_LOCK_FAILED",
                errorCategory = "MDNS_DISCOVERY",
                failureReason = "${e.javaClass.simpleName}: ${e.message}"
            )
            null
        }

        val nsd = nsdManager
        if (nsd == null) {
            val msg = "Android NsdManager service unavailable; falling back to TCP subnet scan."
            warnings.add(msg)
            DiagnosticLogger.log(
                level = DiagnosticLogger.Level.WARN,
                component = "PrinterDiscovery",
                event = "NSD_SERVICE_UNAVAILABLE",
                errorCategory = "MDNS_DISCOVERY",
                failureReason = msg
            )
        }
        val serviceTypes = listOf("_ipp._tcp", "_ipps._tcp", "_pdl-datastream._tcp")
        val activeListeners = mutableListOf<NsdManager.DiscoveryListener>()

        try {
            coroutineScope {
                val resolveJobs = ConcurrentHashMap.newKeySet<Job>()

                if (nsd != null) {
                    for (type in serviceTypes) {
                        val listener = object : NsdManager.DiscoveryListener {
                            override fun onDiscoveryStarted(regType: String) {
                                DiagnosticLogger.log(
                                    level = DiagnosticLogger.Level.INFO,
                                    component = "PrinterDiscovery",
                                    event = "NSD_DISCOVERY_STARTED",
                                    details = "type=$regType"
                                )
                            }

                            override fun onServiceFound(service: NsdServiceInfo) {
                                val job = launch(Dispatchers.IO) {
                                    val resolved = resolveNsdService(service)
                                    if (resolved != null) {
                                        handleResolvedService(resolved)
                                    }
                                }
                                resolveJobs.add(job)
                                job.invokeOnCompletion { resolveJobs.remove(job) }
                            }

                            override fun onServiceLost(service: NsdServiceInfo) {
                                val idToRemove = discoveredMap.entries.find {
                                    !it.value.isManual && it.value.name == service.serviceName
                                }?.key
                                if (idToRemove != null) {
                                    discoveredMap.remove(idToRemove)
                                    publishDevices()
                                }
                            }

                            override fun onDiscoveryStopped(serviceType: String) {}

                            override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) {
                                val msg = "mDNS discovery failed for $serviceType (code $errorCode)"
                                synchronized(warnings) { warnings.add(msg) }
                                DiagnosticLogger.log(
                                    level = DiagnosticLogger.Level.WARN,
                                    component = "PrinterDiscovery",
                                    event = "NSD_START_DISCOVERY_FAILED",
                                    errorCategory = "MDNS_DISCOVERY",
                                    failureReason = msg
                                )
                            }

                            override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) {
                                DiagnosticLogger.log(
                                    level = DiagnosticLogger.Level.WARN,
                                    component = "PrinterDiscovery",
                                    event = "NSD_STOP_DISCOVERY_FAILED",
                                    errorCategory = "MDNS_DISCOVERY",
                                    failureReason = "type=$serviceType errorCode=$errorCode"
                                )
                            }
                        }
                        try {
                            nsd.discoverServices(type, NsdManager.PROTOCOL_DNS_SD, listener)
                            activeListeners.add(listener)
                        } catch (e: Exception) {
                            val msg = "Failed to start mDNS scan for $type: ${e.message ?: e.javaClass.simpleName}"
                            synchronized(warnings) { warnings.add(msg) }
                            DiagnosticLogger.log(
                                level = DiagnosticLogger.Level.WARN,
                                component = "PrinterDiscovery",
                                event = "NSD_DISCOVER_EXCEPTION",
                                errorCategory = "MDNS_DISCOVERY",
                                failureReason = "${e.javaClass.simpleName}: ${e.message}",
                                details = "type=$type"
                            )
                        }
                    }
                }

                // Concurrently run Strategy B (TCP Subnet Sweep)
                val sweepJob = launch(Dispatchers.IO) {
                    scanSubnetPorts(context)
                }

                sweepJob.join()

                // Allow pending mDNS resolves a brief window to complete
                val deadline = System.currentTimeMillis() + 1500L
                while (resolveJobs.isNotEmpty() && System.currentTimeMillis() < deadline) {
                    delay(100L)
                }
            }
        } finally {
            for (listener in activeListeners) {
                try {
                    nsd?.stopServiceDiscovery(listener)
                } catch (e: Exception) {
                    DiagnosticLogger.log(
                        level = DiagnosticLogger.Level.WARN,
                        component = "PrinterDiscovery",
                        event = "NSD_STOP_EXCEPTION",
                        errorCategory = "MDNS_DISCOVERY",
                        failureReason = "${e.javaClass.simpleName}: ${e.message}"
                    )
                }
            }
            try {
                if (multicastLock?.isHeld == true) {
                    multicastLock.release()
                }
            } catch (e: Exception) {
                DiagnosticLogger.log(
                    level = DiagnosticLogger.Level.WARN,
                    component = "PrinterDiscovery",
                    event = "MULTICAST_LOCK_RELEASE_FAILED",
                    errorCategory = "MDNS_DISCOVERY",
                    failureReason = "${e.javaClass.simpleName}: ${e.message}"
                )
            }
        }

        // Refresh reachability of persisted manual printers without overwriting user edits
        for (entry in manualPrinters.values) {
            val reachable = checkTcpPort(entry.host, entry.port, timeoutMs = 800)
            val proto = PrinterProtocol.entries.firstOrNull { it.name == entry.protocol } ?: PrinterProtocol.RAW_PDF
            val ippProbe = if (reachable && proto == PrinterProtocol.IPP) {
                probeIppDetails(entry.host, entry.port, timeoutMs = 1500, useTls = (entry.port == 443))
            } else {
                null
            }
            val updated = buildManualPrinterDevice(
                id = entry.id,
                host = entry.host,
                protocol = proto,
                port = entry.port,
                displayName = entry.displayName,
                reachable = reachable,
                ippProbe = ippProbe
            )
            addOrUpdateDevice(updated)
        }

        return warnings
    }

    private fun scanUsbPrinters(ctx: Context) {
        val usbManager = ctx.getSystemService(Context.USB_SERVICE) as? UsbManager ?: return
        val usbDevices = usbManager.deviceList?.values.orEmpty()
        val connectedIds = mutableSetOf<String>()

        usbDevices.forEach { dev ->
            val hasPrinterInterface = (0 until dev.interfaceCount).any {
                dev.getInterface(it).interfaceClass == UsbConstants.USB_CLASS_PRINTER
            }
            if (!hasPrinterInterface) return@forEach

            val permitted = usbManager.hasPermission(dev)
            if (!permitted && permissionRequested.add(dev.deviceName)) {
                val mutabilityFlag = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    PendingIntent.FLAG_MUTABLE
                } else {
                    0
                }
                val permissionIntent = PendingIntent.getBroadcast(
                    ctx,
                    dev.deviceId,
                    Intent(usbPermissionAction(ctx)).setPackage(ctx.packageName),
                    mutabilityFlag or PendingIntent.FLAG_UPDATE_CURRENT
                )
                usbManager.requestPermission(dev, permissionIntent)
            }

            val safeSerial = if (permitted) {
                runCatching { dev.serialNumber }.getOrNull()?.trim()?.takeIf { it.isNotBlank() }
            } else {
                null
            }
            val stableId = if (safeSerial != null) {
                "usb_${dev.vendorId}_${dev.productId}_$safeSerial"
            } else {
                "usb_${dev.vendorId}_${dev.productId}_${dev.deviceId}"
            }
            val stableMac = buildString {
                append("USB:")
                append("%04x:%04x".format(Locale.US, dev.vendorId, dev.productId))
                if (safeSerial != null) {
                    append(":")
                    append(safeSerial)
                }
            }
            connectedIds.add(stableId)

            val device = PrinterDeviceItem(
                id = stableId,
                name = dev.productName ?: "USB Printer (${"%04x:%04x".format(Locale.US, dev.vendorId, dev.productId)})",
                brand = dev.manufacturerName ?: "USB",
                model = dev.productName ?: "USB Printer",
                connectionType = PrinterConnectionType.USB_OTG,
                status = if (permitted) PrinterStatus.ONLINE else PrinterStatus.OFFLINE,
                macAddress = stableMac,
                isDefault = false,
                paperLevelPercent = 100,
                healthPercent = 100,
                readinessState = if (permitted) PrinterReadinessState.DRIVER_REQUIRED else PrinterReadinessState.DISCOVERED,
                usbVendorId = dev.vendorId,
                usbProductId = dev.productId,
                usbSerialNumber = safeSerial
            )
            addOrUpdateDevice(device)
        }

        discoveredMap.keys.removeAll { it.startsWith("usb_") && it !in connectedIds }
        permissionRequested.retainAll(usbDevices.map { it.deviceName }.toSet())
        publishDevices()
    }

    override suspend fun scanPrinters(): Result<List<PrinterDeviceItem>> = withContext(Dispatchers.IO) {
        if (context == null) return@withContext Result.success(emptyList())

        scanMutex.withLock {
            // 1. Scan USB OTG Printers
            scanUsbPrinters(context)

            // 2. Scan Bluetooth Devices with strict printer filtering
            val bluetoothAllowed = if (Build.VERSION.SDK_INT >= 31) {
                androidx.core.content.ContextCompat.checkSelfPermission(
                    context,
                    android.Manifest.permission.BLUETOOTH_CONNECT
                ) == android.content.pm.PackageManager.PERMISSION_GRANTED
            } else {
                true
            }
            discoveredMap.keys.removeAll { it.startsWith("bt_") }
            if (bluetoothAllowed) {
                val adapter = (context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter
                if (adapter?.isEnabled == true) {
                    try {
                        adapter.bondedDevices.orEmpty().forEach { device ->
                            if (BluetoothPrinterFilter.isEligiblePrinter(device)) {
                                val brand = BluetoothPrinterFilter.detectBrand(device.name)
                                val bluetoothClass = try {
                                    device.bluetoothClass
                                } catch (e: SecurityException) {
                                    null
                                }
                                val serviceUuids = try {
                                    device.uuids?.map { it.toString() }?.toSet().orEmpty()
                                } catch (e: SecurityException) {
                                    emptySet()
                                }
                                addOrUpdateDevice(
                                    PrinterDeviceItem(
                                        id = "bt_${device.address}",
                                        name = device.name ?: device.address,
                                        brand = brand,
                                        model = "Paired SPP Printer",
                                        connectionType = PrinterConnectionType.BLUETOOTH_SPP,
                                        status = PrinterStatus.ONLINE,
                                        macAddress = device.address,
                                        bluetoothClassMajor = bluetoothClass?.majorDeviceClass,
                                        bluetoothHasRenderService = bluetoothClass?.hasService(BluetoothClass.Service.RENDER) == true,
                                        bluetoothServiceUuids = serviceUuids
                                    )
                                )
                            }
                        }
                    } catch (e: SecurityException) {
                        DiagnosticLogger.log(
                            level = DiagnosticLogger.Level.WARN,
                            component = "PrinterDiscovery",
                            event = "BLUETOOTH_PERMISSION_DENIED",
                            errorCategory = "PERMISSION",
                            failureReason = "${e.javaClass.simpleName}: ${e.message}"
                        )
                        _discoveryWarning.value = "Bluetooth permission missing or revoked; grant Nearby Devices permission."
                    }
                }
            }
            publishDevices()

            // 3. Scan Network Printers via dual-strategy (mDNS + TCP Port Sweep)
            val networkWarnings = scanNetworkPrinters(context)
            _discoveryWarning.value = networkWarnings.distinct().takeIf { it.isNotEmpty() }?.joinToString(" • ")

            Result.success(_discoveredPrinters.value)
        }
    }

    override suspend fun addOrUpdateManualPrinter(
        host: String,
        protocol: PrinterProtocol,
        port: Int,
        displayName: String?,
        existingId: String?
    ): Result<PrinterDeviceItem> = withContext(Dispatchers.IO) {
        val cleanHost = host.trim()
            .removePrefix("http://")
            .removePrefix("https://")
            .removePrefix("ipp://")
            .removePrefix("ipps://")
            .substringBefore('/')
            .trim()
        if (cleanHost.isEmpty() || cleanHost.any { it.isWhitespace() }) {
            return@withContext Result.failure(IllegalArgumentException("Enter a valid IP address or hostname (e.g., 192.168.1.50)."))
        }
        if (port !in 1..65535) {
            return@withContext Result.failure(IllegalArgumentException("Port must be between 1 and 65535."))
        }
        val effectiveProtocol = if (protocol == PrinterProtocol.IPP) PrinterProtocol.IPP else PrinterProtocol.RAW_PDF
        val normalizedId = "manual_${cleanHost.lowercase(Locale.ROOT).replace(':', '_')}_$port"

        val reachable = checkTcpPort(cleanHost, port, timeoutMs = 1500)
        val ippProbe = if (reachable && effectiveProtocol == PrinterProtocol.IPP) {
            probeIppDetails(cleanHost, port, timeoutMs = 2000, useTls = (port == 443))
        } else {
            null
        }

        if (!reachable) {
            DiagnosticLogger.log(
                level = DiagnosticLogger.Level.WARN,
                component = "PrinterDiscovery",
                event = "MANUAL_PRINTER_UNREACHABLE",
                errorCategory = "NETWORK",
                details = "host=$cleanHost port=$port protocol=${effectiveProtocol.name}"
            )
        } else {
            DiagnosticLogger.log(
                level = DiagnosticLogger.Level.INFO,
                component = "PrinterDiscovery",
                event = "MANUAL_PRINTER_PROBED",
                details = "host=$cleanHost port=$port protocol=${effectiveProtocol.name} ippOk=${ippProbe != null}"
            )
        }

        val cleanName = displayName?.trim()?.takeIf { it.isNotEmpty() }
        if (!existingId.isNullOrBlank() && existingId != normalizedId) {
            manualPrinters.remove(existingId)
            discoveredMap.remove(existingId)
        }

        val entry = ManualPrinterEntry(
            id = normalizedId,
            host = cleanHost,
            protocol = effectiveProtocol.name,
            port = port,
            displayName = cleanName
        )
        manualPrinters[normalizedId] = entry
        saveManualPrinters()

        // Remove any auto-discovered duplicate at same IP+port so manual entry is authoritative
        discoveredMap.keys.removeAll { key ->
            key != normalizedId && key == "net_${cleanHost}_$port"
        }

        val device = buildManualPrinterDevice(
            id = normalizedId,
            host = cleanHost,
            protocol = effectiveProtocol,
            port = port,
            displayName = cleanName,
            reachable = reachable,
            ippProbe = ippProbe
        )
        addOrUpdateDevice(device)
        Result.success(discoveredMap[normalizedId] ?: device)
    }

    override suspend fun removeManualPrinter(printerId: String): Result<Unit> = withContext(Dispatchers.IO) {
        val removedEntry = manualPrinters.remove(printerId)
        val removedDevice = discoveredMap.remove(printerId)
        if (removedEntry == null && removedDevice == null) {
            return@withContext Result.failure(IllegalArgumentException("Manual printer not found."))
        }
        saveManualPrinters()
        if (removedDevice != null && profileKey(removedDevice) == selectedKey) {
            selectedKey = null
            profiles?.edit()?.remove("default")?.apply()
        }
        publishDevices()
        DiagnosticLogger.log(
            level = DiagnosticLogger.Level.INFO,
            component = "PrinterDiscovery",
            event = "MANUAL_PRINTER_REMOVED",
            printerId = printerId
        )
        Result.success(Unit)
    }

    override suspend fun setDefaultPrinter(printerId: String): Result<Unit> {
        val device = discoveredMap[printerId] ?: return Result.failure(IllegalArgumentException("Printer is no longer available"))
        selectedKey = profileKey(device)
        profiles?.edit()?.putString("default", selectedKey)?.apply()
        publishDevices()
        return Result.success(Unit)
    }

    override suspend fun configurePrinter(printerId: String, protocol: PrinterProtocol, rasterWidthDots: Int): Result<Unit> {
        val device = discoveredMap[printerId] ?: return Result.failure(IllegalArgumentException("Printer is no longer available"))
        if (rasterWidthDots !in setOf(384, 576)) return Result.failure(IllegalArgumentException("Unsupported thermal width"))
        val key = profileKey(device)
        profiles?.edit()?.putString("$key.protocol", protocol.name)?.putInt("$key.width", rasterWidthDots)?.apply()
        val updatedBase = device.copy(protocol = protocol, rasterWidthDots = rasterWidthDots, readinessReason = null)
        val readiness = deriveReadinessState(updatedBase)
        discoveredMap[printerId] = updatedBase.copy(
            readinessState = readiness,
            readinessReason = deriveReadinessReason(updatedBase, readiness)
        )
        return setDefaultPrinter(printerId)
    }

    override suspend fun getPrinterById(printerId: String): PrinterDeviceItem? {
        return _discoveredPrinters.value.find { it.id == printerId }
    }

    override suspend fun testConnection(printer: PrinterDeviceItem): Result<PrinterStatus> {
        return when (printer.connectionType) {
            PrinterConnectionType.USB_OTG -> {
                val usbManager = context?.getSystemService(Context.USB_SERVICE) as? UsbManager
                    ?: return Result.success(PrinterStatus.OFFLINE)
                val match = usbManager.deviceList.values.firstOrNull { dev ->
                    (printer.usbVendorId != null && printer.usbProductId != null &&
                        dev.vendorId == printer.usbVendorId && dev.productId == printer.usbProductId) ||
                        dev.deviceName == printer.macAddress
                }
                Result.success(if (match != null && usbManager.hasPermission(match)) PrinterStatus.ONLINE else PrinterStatus.OFFLINE)
            }
            PrinterConnectionType.BLUETOOTH_SPP -> {
                val adapter = (context?.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter
                val paired = try {
                    adapter?.isEnabled == true && adapter.bondedDevices.orEmpty().any {
                        it.address.equals(printer.macAddress, ignoreCase = true)
                    }
                } catch (_: SecurityException) {
                    false
                }
                Result.success(if (paired) PrinterStatus.ONLINE else PrinterStatus.OFFLINE)
            }
            PrinterConnectionType.IPP, PrinterConnectionType.NETWORK_IP -> {
                val ip = printer.ipAddress ?: return Result.success(PrinterStatus.OFFLINE)
                val port = printer.port ?: if (printer.connectionType == PrinterConnectionType.IPP) 631 else 9100
                val ok = checkTcpPort(ip, port)
                Result.success(if (ok) PrinterStatus.ONLINE else PrinterStatus.OFFLINE)
            }
        }
    }

    companion object {
        private const val KEY_MANUAL_PRINTERS = "manual_printers"

        fun resolveLocalIpAddress(context: Context): String? {
            val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
            val activeNetwork = cm?.activeNetwork
            val linkProperties = cm?.getLinkProperties(activeNetwork)
            val linkAddresses = linkProperties?.linkAddresses.orEmpty()

            val ipFromLink = linkAddresses
                .map { it.address }
                .filterIsInstance<Inet4Address>()
                .firstOrNull { !it.isLoopbackAddress && it.isSiteLocalAddress }
                ?.hostAddress
                ?: linkAddresses
                    .map { it.address }
                    .filterIsInstance<Inet4Address>()
                    .firstOrNull { !it.isLoopbackAddress }
                    ?.hostAddress

            if (!ipFromLink.isNullOrBlank()) return ipFromLink

            val wm = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
            @Suppress("DEPRECATION")
            val ipInt = wm?.connectionInfo?.ipAddress ?: 0
            if (ipInt != 0) {
                return String.format(
                    Locale.US,
                    "%d.%d.%d.%d",
                    ipInt and 0xff,
                    ipInt shr 8 and 0xff,
                    ipInt shr 16 and 0xff,
                    ipInt shr 24 and 0xff
                )
            }
            return null
        }
    }
}
