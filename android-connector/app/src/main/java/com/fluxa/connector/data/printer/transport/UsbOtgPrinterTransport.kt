package com.fluxa.connector.data.printer.transport

import android.content.Context
import android.hardware.usb.UsbConstants
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbDeviceConnection
import android.hardware.usb.UsbEndpoint
import android.hardware.usb.UsbInterface
import android.hardware.usb.UsbManager
import com.fluxa.connector.data.printer.raster.PdfRasterizer
import com.fluxa.connector.domain.model.PrinterConnectionType
import com.fluxa.connector.domain.model.PrinterDeviceItem
import com.fluxa.connector.domain.model.PrinterStatus
import com.fluxa.connector.domain.printer.PrintConfig
import com.fluxa.connector.domain.printer.PrintResult
import com.fluxa.connector.domain.printer.PrinterEngine
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

/**
 * USB OTG printer transport for thermal POS receipt and label printers.
 * Rasterizes input PDF into 1-bit monochrome ESC/POS command streams for USB Bulk OUT endpoints.
 */
class UsbOtgPrinterTransport(
    private val context: Context? = null
) : PrinterEngine {

    override val transportType: PrinterConnectionType = PrinterConnectionType.USB_OTG

    override suspend fun canHandle(printer: PrinterDeviceItem): Boolean {
        return printer.connectionType == PrinterConnectionType.USB_OTG
    }

    override suspend fun checkStatus(printer: PrinterDeviceItem): PrinterStatus = withContext(Dispatchers.IO) {
        if (context == null) return@withContext PrinterStatus.OFFLINE
        val usbManager = context.getSystemService(Context.USB_SERVICE) as? UsbManager
            ?: return@withContext PrinterStatus.OFFLINE

        val targetDevice = findUsbDevice(usbManager, printer)
        if (targetDevice != null && usbManager.hasPermission(targetDevice)) PrinterStatus.ONLINE else PrinterStatus.OFFLINE
    }

    override suspend fun print(
        jobId: String,
        spoolFile: File,
        printer: PrinterDeviceItem,
        config: PrintConfig,
        onProgress: (page: Int, totalPages: Int, progress: Float) -> Unit
    ): PrintResult = withContext(Dispatchers.IO) {
        if (!spoolFile.exists() || spoolFile.length() == 0L) {
            return@withContext PrintResult.Failure(
                jobId = jobId,
                errorCode = "FILE_MISSING",
                message = "Spooled document does not exist on disk",
                transport = transportType
            )
        }

        if (context == null) {
            return@withContext PrintResult.Failure(jobId, "USB_UNAVAILABLE", "Android USB context unavailable", transportType)
        }

        val usbManager = context.getSystemService(Context.USB_SERVICE) as? UsbManager
            ?: return@withContext PrintResult.Failure(
                jobId = jobId,
                errorCode = "USB_UNAVAILABLE",
                message = "Android USB Service unavailable",
                transport = transportType
            )

        val usbDevice = findUsbDevice(usbManager, printer)
            ?: return@withContext PrintResult.Failure(
                jobId = jobId,
                errorCode = "USB_DISCONNECTED",
                message = "USB printer ${printer.name} not found or disconnected",
                transport = transportType,
                isRetryable = true
            )

        if (!usbManager.hasPermission(usbDevice)) {
            return@withContext PrintResult.Failure(
                jobId = jobId,
                errorCode = "USB_PERMISSION_DENIED",
                message = "USB permission not granted for printer ${usbDevice.deviceName}",
                transport = transportType
            )
        }

        var connection: UsbDeviceConnection? = null
        var usbInterface: UsbInterface? = null
        var totalBytesTransferred = 0L

        try {
            connection = usbManager.openDevice(usbDevice)
                ?: return@withContext PrintResult.Failure(
                    jobId = jobId,
                    errorCode = "USB_OPEN_FAILED",
                    message = "Could not open USB connection to ${printer.name}",
                    transport = transportType
                )

            // Find printer interface & bulk OUT endpoint
            var outEndpoint: UsbEndpoint? = null
            for (i in 0 until usbDevice.interfaceCount) {
                val iface = usbDevice.getInterface(i)
                // Composite devices can also expose scanner/storage bulk endpoints.
                if (iface.interfaceClass != UsbConstants.USB_CLASS_PRINTER) continue
                for (j in 0 until iface.endpointCount) {
                    val ep = iface.getEndpoint(j)
                    if (ep.direction == UsbConstants.USB_DIR_OUT && ep.type == UsbConstants.USB_ENDPOINT_XFER_BULK) {
                        usbInterface = iface
                        outEndpoint = ep
                        break
                    }
                }
                if (outEndpoint != null) break
            }

            if (usbInterface == null || outEndpoint == null) {
                return@withContext PrintResult.Failure(
                    jobId = jobId,
                    errorCode = "NO_BULK_ENDPOINT",
                    message = "No USB Bulk OUT endpoint found on printer",
                    transport = transportType
                )
            }

            check(connection.claimInterface(usbInterface, true)) { "Could not claim USB printer interface" }

            val totalLen = spoolFile.length().coerceAtLeast(1L)
            // Only the selected driver prepares printer-language bytes. USB does not render.
            spoolFile.inputStream().use { input ->
                val buffer = ByteArray(4096)
                var count: Int
                while (input.read(buffer).also { count = it } != -1) {
                    var offset = 0
                    while (offset < count) {
                        val written = connection.bulkTransfer(outEndpoint, buffer, offset, count - offset, 5000)
                        if (written <= 0) throw IllegalStateException("USB bulk transfer stopped (code $written) after $totalBytesTransferred bytes; delivery may be partial, inspect printer before retrying")
                        offset += written
                        totalBytesTransferred += written
                    }
                    onProgress(1, 1, totalBytesTransferred.toFloat() / totalLen)
                }
            }

            PrintResult.Success(
                jobId = jobId,
                pagesPrinted = 0,
                transport = transportType,
                bytesTransferred = totalBytesTransferred,
                details = "Transferred $totalBytesTransferred ${config.documentFormat} bytes via USB; physical output is not confirmed",
                physicalCompletionConfirmed = false
            )
        } catch (e: Exception) {
            val partial = totalBytesTransferred > 0L
            PrintResult.Failure(
                jobId = jobId,
                errorCode = "USB_TRANSFER_FAILED",
                message = "TRANSFER/USB_TRANSFER_FAILED: ${e.javaClass.simpleName}: ${e.localizedMessage}",
                transport = transportType,
                cause = e,
                deliveryUncertain = partial
            )
        } finally {
            try {
                usbInterface?.let { connection?.releaseInterface(it) }
                connection?.close()
            } catch (ignored: Exception) {}
        }
    }

    private fun findUsbDevice(usbManager: UsbManager, printer: PrinterDeviceItem): UsbDevice? {
        val macOrName = printer.macAddress
        val parsedVidPid: Pair<Int, Int>? = if (macOrName.startsWith("USB:", ignoreCase = true)) {
            val parts = macOrName.split(':')
            if (parts.size >= 3) {
                val vid = parts[1].toIntOrNull(16)
                val pid = parts[2].toIntOrNull(16)
                if (vid != null && pid != null) vid to pid else null
            } else null
        } else null

        return usbManager.deviceList.values.firstOrNull { device ->
            val permitted = usbManager.hasPermission(device)
            val safeSerial = if (permitted) runCatching { device.serialNumber }.getOrNull() else null
            device.deviceName == macOrName ||
                (safeSerial != null && safeSerial == macOrName) ||
                (printer.usbVendorId != null && printer.usbProductId != null &&
                    device.vendorId == printer.usbVendorId && device.productId == printer.usbProductId &&
                    (printer.usbSerialNumber == null || safeSerial == null || safeSerial == printer.usbSerialNumber)) ||
                (parsedVidPid != null && device.vendorId == parsedVidPid.first && device.productId == parsedVidPid.second)
        }
    }
}
