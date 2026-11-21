package com.fluxa.connector.data.printer.transport

import com.fluxa.connector.domain.model.PrinterConnectionType
import com.fluxa.connector.domain.model.PrinterDeviceItem
import com.fluxa.connector.domain.model.PrinterStatus
import com.fluxa.connector.domain.printer.PrintConfig
import com.fluxa.connector.domain.printer.PrintResult
import com.fluxa.connector.domain.printer.PrinterEngine
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileInputStream
import java.io.IOException
import java.net.InetSocketAddress
import java.net.Socket
import java.net.SocketTimeoutException

class RawTcpPrinterTransport(
    private val defaultPort: Int = 9100,
    private val connectTimeoutMs: Int = 5000,
    private val writeTimeoutMs: Int = 30000
) : PrinterEngine {

    override val transportType: PrinterConnectionType = PrinterConnectionType.NETWORK_IP

    override suspend fun canHandle(printer: PrinterDeviceItem): Boolean {
        return printer.connectionType == PrinterConnectionType.NETWORK_IP &&
            printer.protocol != com.fluxa.connector.domain.printer.PrinterProtocol.IPP &&
            (printer.port != 631 || printer.protocol == com.fluxa.connector.domain.printer.PrinterProtocol.RAW_PDF) &&
            !printer.ipAddress.isNullOrBlank()
    }

    override suspend fun checkStatus(printer: PrinterDeviceItem): PrinterStatus = withContext(Dispatchers.IO) {
        val ip = printer.ipAddress ?: return@withContext PrinterStatus.OFFLINE
        try {
            Socket().use { socket ->
                socket.connect(InetSocketAddress(ip, printer.port ?: defaultPort), connectTimeoutMs)
                PrinterStatus.ONLINE
            }
        } catch (e: Exception) {
            PrinterStatus.OFFLINE
        }
    }

    override suspend fun print(
        jobId: String,
        spoolFile: File,
        printer: PrinterDeviceItem,
        config: PrintConfig,
        onProgress: (page: Int, totalPages: Int, progress: Float) -> Unit
    ): PrintResult = withContext(Dispatchers.IO) {
        val ip = printer.ipAddress
        if (ip.isNullOrBlank()) {
            return@withContext PrintResult.Failure(
                jobId = jobId,
                errorCode = "MISSING_IP",
                message = "Printer ${printer.name} has no IP address configured",
                transport = transportType
            )
        }

        if (!spoolFile.exists() || spoolFile.length() == 0L) {
            return@withContext PrintResult.Failure(
                jobId = jobId,
                errorCode = "FILE_MISSING",
                message = "Spooled file does not exist on disk",
                transport = transportType
            )
        }

        val port = printer.port ?: defaultPort
        var socket: Socket? = null
        try {
            socket = Socket()
            socket.soTimeout = writeTimeoutMs
            socket.connect(InetSocketAddress(ip, port), connectTimeoutMs)

            val outputStream = socket.getOutputStream()
            val totalSize = spoolFile.length()
            var bytesTransferred = 0L

            FileInputStream(spoolFile).use { inputStream ->
                val buffer = ByteArray(16 * 1024)
                var bytesRead: Int

                while (inputStream.read(buffer).also { bytesRead = it } != -1) {
                    outputStream.write(buffer, 0, bytesRead)
                    bytesTransferred += bytesRead
                    val progress = if (totalSize > 0) (bytesTransferred.toFloat() / totalSize.toFloat()).coerceIn(0f, 1f) else 0.5f
                    onProgress(1, 1, progress)
                }
                outputStream.flush()
            }

            PrintResult.Success(
                jobId = jobId,
                pagesPrinted = 1,
                transport = transportType,
                bytesTransferred = bytesTransferred,
                details = "Streamed $bytesTransferred bytes to $ip:$port"
            )

        } catch (e: SocketTimeoutException) {
            PrintResult.Failure(
                jobId = jobId,
                errorCode = "TIMEOUT",
                message = "Connection or write timed out to $ip:$port",
                transport = transportType,
                isRetryable = true,
                cause = e
            )
        } catch (e: IOException) {
            PrintResult.Failure(
                jobId = jobId,
                errorCode = "SOCKET_ERROR",
                message = "Network socket error communicating with $ip: ${e.localizedMessage}",
                transport = transportType,
                isRetryable = true,
                cause = e
            )
        } catch (e: Exception) {
            PrintResult.Failure(
                jobId = jobId,
                errorCode = "TCP_ERROR",
                message = "Failed to stream print payload: ${e.localizedMessage}",
                transport = transportType,
                cause = e
            )
        } finally {
            try {
                socket?.close()
            } catch (ignored: Exception) {}
        }
    }
}
