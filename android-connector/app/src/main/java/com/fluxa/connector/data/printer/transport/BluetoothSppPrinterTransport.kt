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
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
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
        try {
            val adapter = BluetoothAdapter.getDefaultAdapter()
            if (adapter == null || !adapter.isEnabled) return@withContext PrintResult.Failure(
                jobId, "BLUETOOTH_DISABLED", "Bluetooth is disabled or unavailable", transportType)
            val device = findBluetoothDevice(adapter, printer.macAddress) ?: return@withContext PrintResult.Failure(
                jobId, "DEVICE_NOT_PAIRED", "Pair ${printer.name} in Android Bluetooth settings first", transportType)
            socket = device.createRfcommSocketToServiceRecord(SPP_UUID)
            if (android.os.Build.VERSION.SDK_INT < 31 || androidx.core.content.ContextCompat.checkSelfPermission(
                context, android.Manifest.permission.BLUETOOTH_SCAN) == android.content.pm.PackageManager.PERMISSION_GRANTED) {
                adapter.cancelDiscovery()
            }
            socket.connect()

            val outputStream = socket.outputStream
            var totalBytesTransferred = 0L
            // RFCOMM carries bytes; the independently selected driver prepares their format.
            spoolFile.inputStream().use { input ->
                val buffer = ByteArray(4096)
                var count: Int
                while (input.read(buffer).also { count = it } != -1) {
                    outputStream.write(buffer, 0, count)
                    totalBytesTransferred += count
                    onProgress(1, 1, totalBytesTransferred.toFloat() / spoolFile.length())
                }
                outputStream.flush()
            }

            PrintResult.Success(
                jobId = jobId,
                pagesPrinted = 0,
                transport = transportType,
                bytesTransferred = totalBytesTransferred,
                details = "Transferred $totalBytesTransferred ${config.documentFormat} bytes via Bluetooth; physical output is not confirmed"
            )
        } catch (e: SecurityException) {
            PrintResult.Failure(jobId, "BLUETOOTH_PERMISSION_DENIED", "Bluetooth permission was denied or revoked: ${e.message}", transportType, cause = e)
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: IOException) {
            PrintResult.Failure(
                jobId = jobId,
                errorCode = "BLUETOOTH_COMMUNICATION_ERROR",
                message = "Bluetooth socket error communicating with ${printer.name}: ${e.localizedMessage}",
                transport = transportType,
                isRetryable = true,
                cause = e
            )
        } catch (e: Exception) {
            PrintResult.Failure(
                jobId = jobId,
                errorCode = "BLUETOOTH_ERROR",
                message = "TRANSFER/BLUETOOTH_ERROR: ${e.javaClass.simpleName}: ${e.localizedMessage}",
                transport = transportType,
                cause = e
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
