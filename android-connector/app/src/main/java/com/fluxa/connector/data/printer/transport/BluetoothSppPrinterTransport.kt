package com.fluxa.connector.data.printer.transport

import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothSocket
import android.content.Context
import com.fluxa.connector.data.printer.raster.PdfRasterizer
import com.fluxa.connector.domain.model.PrinterConnectionType
import com.fluxa.connector.domain.model.PrinterDeviceItem
import com.fluxa.connector.domain.model.PrinterStatus
import com.fluxa.connector.domain.printer.PrintConfig
import com.fluxa.connector.domain.printer.PrintResult
import com.fluxa.connector.domain.printer.PrinterEngine
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import java.io.File
import java.io.IOException
import java.util.UUID

/**
 * Bluetooth SPP printer transport for wireless thermal POS receipt and label printers.
 * Rasterizes input PDF into 1-bit monochrome ESC/POS command streams for RFCOMM sockets.
 */
class BluetoothSppPrinterTransport(
    private val context: Context? = null
) : PrinterEngine {

    override val transportType: PrinterConnectionType = PrinterConnectionType.BLUETOOTH_SPP

    companion object {
        private val SPP_UUID: UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB")
    }

    override suspend fun canHandle(printer: PrinterDeviceItem): Boolean {
        return printer.connectionType == PrinterConnectionType.BLUETOOTH_SPP
    }

    override suspend fun checkStatus(printer: PrinterDeviceItem): PrinterStatus = withContext(Dispatchers.IO) {
        if (context == null) return@withContext PrinterStatus.OFFLINE
        try {
            val adapter = BluetoothAdapter.getDefaultAdapter() ?: return@withContext PrinterStatus.OFFLINE
            if (!adapter.isEnabled) return@withContext PrinterStatus.OFFLINE
            val device = findBluetoothDevice(adapter, printer.macAddress)
            if (device != null && device.bondState == BluetoothDevice.BOND_BONDED) PrinterStatus.ONLINE else PrinterStatus.OFFLINE
        } catch (e: SecurityException) { PrinterStatus.OFFLINE }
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
            return@withContext PrintResult.Failure(jobId, "BLUETOOTH_UNAVAILABLE", "Android Bluetooth context unavailable", transportType)
        }

        if (android.os.Build.VERSION.SDK_INT >= 31 && androidx.core.content.ContextCompat.checkSelfPermission(
            context, android.Manifest.permission.BLUETOOTH_CONNECT) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            return@withContext PrintResult.Failure(jobId, "BLUETOOTH_PERMISSION_DENIED", "Grant Nearby Devices permission using Discover in Devices.", transportType)
        }
        var socket: BluetoothSocket? = null
        var totalBytesTransferred = 0L
        try {
            val adapter = BluetoothAdapter.getDefaultAdapter()
            if (adapter == null || !adapter.isEnabled) return@withContext PrintResult.Failure(
                jobId, "BLUETOOTH_DISABLED", "Bluetooth is disabled or unavailable", transportType)
            val device = findBluetoothDevice(adapter, printer.macAddress) ?: return@withContext PrintResult.Failure(
                jobId, "DEVICE_NOT_PAIRED", "Pair ${printer.name} in Android Bluetooth settings first", transportType)
            if (device.type == BluetoothDevice.DEVICE_TYPE_LE) {
                return@withContext PrintResult.Failure(
                    jobId,
                    "BLUETOOTH_BLE_UNSUPPORTED",
                    "BLE-only device '${printer.name}' does not support Classic RFCOMM SPP printing",
                    transportType
                )
            }
            socket = device.createRfcommSocketToServiceRecord(SPP_UUID)
            if (android.os.Build.VERSION.SDK_INT < 31 || androidx.core.content.ContextCompat.checkSelfPermission(
                context, android.Manifest.permission.BLUETOOTH_SCAN) == android.content.pm.PackageManager.PERMISSION_GRANTED) {
                adapter.cancelDiscovery()
            }
            try {
                withTimeout(8_000L) {
                    socket.connect()
                }
            } catch (timeout: kotlinx.coroutines.TimeoutCancellationException) {
                runCatching { socket.close() }
                return@withContext PrintResult.Failure(
                    jobId,
                    "BLUETOOTH_CONNECT_TIMEOUT",
                    "Timed out connecting via Classic SPP to ${printer.name}",
                    transportType,
                    isRetryable = true,
                    cause = timeout
                )
            }

            val outputStream = socket.outputStream
            val totalLen = spoolFile.length().coerceAtLeast(1L)
            // RFCOMM carries bytes; the independently selected driver prepares their format.
            spoolFile.inputStream().use { input ->
                val buffer = ByteArray(4096)
                var count: Int
                while (input.read(buffer).also { count = it } != -1) {
                    outputStream.write(buffer, 0, count)
                    totalBytesTransferred += count
                    onProgress(1, 1, totalBytesTransferred.toFloat() / totalLen)
                }
                outputStream.flush()
            }

            PrintResult.Success(
                jobId = jobId,
                pagesPrinted = 0,
                transport = transportType,
                bytesTransferred = totalBytesTransferred,
                details = "Transferred $totalBytesTransferred ${config.documentFormat} bytes via Bluetooth; physical output is not confirmed",
                physicalCompletionConfirmed = false
            )
        } catch (e: SecurityException) {
            PrintResult.Failure(jobId, "BLUETOOTH_PERMISSION_DENIED", "Bluetooth permission was denied or revoked: ${e.message}", transportType, cause = e)
        } catch (e: CancellationException) {
            throw e
        } catch (e: IOException) {
            val partial = totalBytesTransferred > 0L
            PrintResult.Failure(
                jobId = jobId,
                errorCode = "BLUETOOTH_COMMUNICATION_ERROR",
                message = if (partial) {
                    "Bluetooth socket error after $totalBytesTransferred bytes to ${printer.name}: ${e.localizedMessage}; inspect printer before retrying"
                } else {
                    "Bluetooth socket error communicating with ${printer.name}: ${e.localizedMessage}"
                },
                transport = transportType,
                isRetryable = !partial,
                cause = e,
                deliveryUncertain = partial
            )
        } catch (e: Exception) {
            val partial = totalBytesTransferred > 0L
            PrintResult.Failure(
                jobId = jobId,
                errorCode = "BLUETOOTH_ERROR",
                message = "TRANSFER/BLUETOOTH_ERROR: ${e.javaClass.simpleName}: ${e.localizedMessage}",
                transport = transportType,
                cause = e,
                deliveryUncertain = partial
            )
        } finally {
            try {
                socket?.close()
            } catch (ignored: Exception) {}
        }
    }

    @androidx.annotation.RequiresPermission(android.Manifest.permission.BLUETOOTH_CONNECT)
    private fun findBluetoothDevice(adapter: BluetoothAdapter, macOrName: String): BluetoothDevice? {
        val pairedDevices = adapter.bondedDevices ?: return null
        return pairedDevices.find { it.address.equals(macOrName, ignoreCase = true) || it.name.equals(macOrName, ignoreCase = true) }
    }
}
