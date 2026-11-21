package com.fluxa.connector.data.printer

import android.bluetooth.BluetoothClass
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.content.Context
import android.hardware.usb.UsbConstants
import android.hardware.usb.UsbManager
import android.net.ConnectivityManager
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import com.fluxa.connector.data.printer.ipp.IppCapabilities
import com.fluxa.connector.domain.model.PrinterConnectionType
import com.fluxa.connector.domain.model.PrinterDeviceItem
import com.fluxa.connector.domain.model.PrinterStatus
import com.fluxa.connector.domain.printer.PrinterDiscoveryRepository
import com.fluxa.connector.domain.printer.PrinterProtocol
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
        hasRenderService: Boolean = false
    ): Boolean {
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
        return isEligibleBluetoothDevice(majorClass, name, uuidStrings, hasRenderService)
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

    private val _discoveredPrinters = MutableStateFlow<List<PrinterDeviceItem>>(emptyList())
    override val discoveredPrinters: Flow<List<PrinterDeviceItem>> = _discoveredPrinters.asStateFlow()

    private val _defaultPrinter = MutableStateFlow<PrinterDeviceItem?>(null)
    override val defaultPrinter: Flow<PrinterDeviceItem?> = _defaultPrinter.asStateFlow()

    private val nsdManager = context?.getSystemService(Context.NSD_SERVICE) as? NsdManager
    private val discoveredMap = ConcurrentHashMap<String, PrinterDeviceItem>()
    private val permissionRequested = ConcurrentHashMap.newKeySet<String>()
    private val scanMutex = Mutex()
    private val resolveMutex = Mutex()
    private val profiles = context?.getSharedPreferences("printer_profiles", Context.MODE_PRIVATE)
    private var selectedKey: String? = profiles?.getString("default", null)

    private fun profileKey(device: PrinterDeviceItem) = "${device.connectionType}:${device.macAddress}:${device.port ?: 0}"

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
        discoveredMap[device.id] = device.copy(
            protocol = savedProtocol ?: device.protocol,
            rasterWidthDots = profiles?.getInt("$key.width", 576) ?: 576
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

    internal fun getLocalIpAddress(context: Context): String? {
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

    internal fun checkTcpPort(host: String, port: Int): Boolean {
        return try {
            Socket().use { socket ->
                socket.connect(InetSocketAddress(host, port), 250)
                true
            }
        } catch (e: Exception) {
            false
        }
    }

    internal fun probeIppEndpoint(targetHost: String, port: Int, timeoutMs: Int = 1000): Pair<String, Set<String>>? {
        val client = OkHttpClient.Builder()
            .connectTimeout(timeoutMs.toLong(), TimeUnit.MILLISECONDS)
            .readTimeout(timeoutMs.toLong(), TimeUnit.MILLISECONDS)
            .followRedirects(false)
            .build()

        for (path in IppCapabilities.CANDIDATE_PATHS) {
            try {
                val url = okhttp3.HttpUrl.Builder()
                    .scheme("http")
                    .host(targetHost)
                    .port(port)
                    .encodedPath(path)
                    .build()
                val uri = "ipp://$targetHost:$port$path"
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
                        val formats = try {
                            IppCapabilities.parse(bytes).documentFormats
                        } catch (e: Exception) {
                            emptySet()
                        }
                        return Pair(path, formats)
                    }
                }
            } catch (ignored: Exception) {}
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

                if (is631Open) {
                    val id631 = "net_${targetHost}_631"
                    val existing = discoveredMap[id631]
                    if (existing == null || existing.name.startsWith("IPP Printer (") || existing.name.startsWith("RAW Printer (") || existing.name.startsWith("Network Device (")) {
                        // Validate if port 631 actually responds to IPP on candidate paths
                        val ippValidation = probeIppEndpoint(targetHost, 631)
                        if (ippValidation != null) {
                            val (workingPath, formats) = ippValidation
                            val device = PrinterDeviceItem(
                                id = id631,
                                name = "IPP Printer ($targetHost:631)",
                                brand = "Network Printer",
                                model = "IPP Network Printer",
                                connectionType = PrinterConnectionType.NETWORK_IP,
                                protocol = PrinterProtocol.IPP,
                                documentFormats = formats,
                                secure = false,
                                status = PrinterStatus.ONLINE,
                                ipAddress = targetHost,
                                port = 631,
                                resourcePath = workingPath,
                                macAddress = targetHost,
                                isDefault = false,
                                paperLevelPercent = 100,
                                healthPercent = 100
                            )
                            addOrUpdateDevice(device)
                        } else if (is9100Open) {
                            // Port 631 is open but does NOT speak IPP, while port 9100 is open -> register as RAW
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
                            // Port 631 is open (e.g. web portal) but not an IPP printer; never mark as IPP
                            val device = PrinterDeviceItem(
                                id = id631,
                                name = "Network Device ($targetHost:631)",
                                brand = "Network Device",
                                model = "Unverified Device (Port 631)",
                                connectionType = PrinterConnectionType.NETWORK_IP,
                                protocol = PrinterProtocol.AUTO,
                                documentFormats = emptySet(),
                                secure = false,
                                status = PrinterStatus.ONLINE,
                                ipAddress = targetHost,
                                port = 631,
                                resourcePath = "",
                                macAddress = targetHost,
                                isDefault = false,
                                paperLevelPercent = 100,
                                healthPercent = 100
                            )
                            addOrUpdateDevice(device)
                        }
                    }
                } else if (is9100Open) {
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

    private suspend fun scanNetworkPrinters(context: Context) {
        val wifiManager = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
        val multicastLock = try {
            wifiManager?.createMulticastLock("fluxa8_mdns_lock")?.apply {
                setReferenceCounted(true)
                acquire()
            }
        } catch (e: Exception) {
            null
        }

        val nsd = nsdManager
        val serviceTypes = listOf("_ipp._tcp", "_ipps._tcp", "_pdl-datastream._tcp")
        val activeListeners = mutableListOf<NsdManager.DiscoveryListener>()

        try {
            coroutineScope {
                val resolveJobs = ConcurrentHashMap.newKeySet<Job>()

                if (nsd != null) {
                    for (type in serviceTypes) {
                        val listener = object : NsdManager.DiscoveryListener {
                            override fun onDiscoveryStarted(regType: String) {}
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
                                val idToRemove = discoveredMap.entries.find { it.value.name == service.serviceName }?.key
                                if (idToRemove != null) {
                                    discoveredMap.remove(idToRemove)
                                    publishDevices()
                                }
                            }

                            override fun onDiscoveryStopped(serviceType: String) {}
                            override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) {}
                            override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) {}
                        }
                        try {
                            nsd.discoverServices(type, NsdManager.PROTOCOL_DNS_SD, listener)
                            activeListeners.add(listener)
                        } catch (e: Exception) {
                            // Ignore if discovery fails to start for a specific service type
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
                    // Ignore failure to stop
                }
            }
            try {
                if (multicastLock?.isHeld == true) {
                    multicastLock.release()
                }
            } catch (e: Exception) {
                // Ignore failure to release
            }
        }
    }

    override suspend fun scanPrinters(): Result<List<PrinterDeviceItem>> = withContext(Dispatchers.IO) {
        if (context == null) return@withContext Result.success(emptyList())

        scanMutex.withLock {
            // 1. Scan USB OTG Printers
            val usbManager = context.getSystemService(Context.USB_SERVICE) as? UsbManager
            val usbDevices = usbManager?.deviceList?.values.orEmpty()
            val connectedIds = usbDevices.map { "usb_${it.deviceId}" }.toSet()
            discoveredMap.keys.removeAll { it.startsWith("usb_") && it !in connectedIds }
            permissionRequested.retainAll(usbDevices.map { it.deviceName }.toSet())
            publishDevices()
            usbDevices.forEach { dev ->
                for (i in 0 until dev.interfaceCount) {
                    if (dev.getInterface(i).interfaceClass == UsbConstants.USB_CLASS_PRINTER) {
                        val permitted = usbManager?.hasPermission(dev) == true
                        if (!permitted && permissionRequested.add(dev.deviceName)) {
                            val permissionIntent = android.app.PendingIntent.getBroadcast(
                                context,
                                dev.deviceId,
                                android.content.Intent("${context.packageName}.USB_PERMISSION").setPackage(context.packageName),
                                android.app.PendingIntent.FLAG_IMMUTABLE or android.app.PendingIntent.FLAG_UPDATE_CURRENT
                            )
                            usbManager?.requestPermission(dev, permissionIntent)
                        }
                        val device = PrinterDeviceItem(
                            id = "usb_${dev.deviceId}",
                            name = dev.productName ?: "USB Printer",
                            brand = dev.manufacturerName ?: "Unknown",
                            model = dev.productName ?: "Thermal/Pos",
                            connectionType = PrinterConnectionType.USB_OTG,
                            status = if (permitted) PrinterStatus.ONLINE else PrinterStatus.OFFLINE,
                            macAddress = dev.deviceName,
                            isDefault = false,
                            paperLevelPercent = 100,
                            healthPercent = 100
                        )
                        addOrUpdateDevice(device)
                        break
                    }
                }
            }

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
                        // Permission not granted or revoked
                    }
                }
            }
            publishDevices()

            // 3. Scan Network Printers via dual-strategy (mDNS + TCP Port Sweep)
            scanNetworkPrinters(context)

            Result.success(_discoveredPrinters.value)
        }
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
        discoveredMap[printerId] = device.copy(protocol = protocol, rasterWidthDots = rasterWidthDots)
        return setDefaultPrinter(printerId)
    }

    override suspend fun getPrinterById(printerId: String): PrinterDeviceItem? {
        return _discoveredPrinters.value.find { it.id == printerId }
    }

    override suspend fun testConnection(printer: PrinterDeviceItem): Result<PrinterStatus> {
        val ip = printer.ipAddress ?: return Result.success(PrinterStatus.OFFLINE)
        val port = printer.port ?: if (printer.connectionType == PrinterConnectionType.IPP) 631 else 9100
        val ok = checkTcpPort(ip, port)
        return Result.success(if (ok) PrinterStatus.ONLINE else PrinterStatus.OFFLINE)
    }
}
