package com.fluxa.connector.data.printer.transport

import com.fluxa.connector.domain.model.PrinterConnectionType
import com.fluxa.connector.domain.model.PrinterDeviceItem
import com.fluxa.connector.domain.model.PrinterStatus
import com.fluxa.connector.domain.printer.PrintConfig
import com.fluxa.connector.domain.printer.PrintResult
import com.fluxa.connector.domain.printer.PrinterEngine
import com.fluxa.connector.domain.printer.PrinterProtocol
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

        if (config.documentFormat !in setOf("application/pdf", "application/vnd.fluxa.escpos")) {
            return@withContext PrintResult.Failure(
                jobId = jobId,
                errorCode = "PRINTER_DOCUMENT_FORMAT_UNSUPPORTED",
                message = "RAW TCP transport cannot safely stream unsupported format ${config.documentFormat}",
                transport = transportType
            )
        }

        val port = printer.port ?: defaultPort
        var socket: Socket? = null
        var bytesTransferred = 0L
        try {
            socket = Socket()
            socket.soTimeout = writeTimeoutMs
            socket.connect(InetSocketAddress(ip, port), connectTimeoutMs)

            val outputStream = socket.getOutputStream()
            val totalSize = spoolFile.length()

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
                pagesPrinted = 0,
                transport = transportType,
                bytesTransferred = bytesTransferred,
                details = "Streamed $bytesTransferred bytes to $ip:$port; physical output is not confirmed",
                physicalCompletionConfirmed = false
            )

        } catch (e: SocketTimeoutException) {
            val partial = bytesTransferred > 0L
            PrintResult.Failure(
                jobId = jobId,
                errorCode = "TIMEOUT",
                message = if (partial) {
                    "TCP write timed out to $ip:$port after $bytesTransferred bytes; output is uncertain — verify printer before retrying"
                } else {
                    "Connection or write timed out to $ip:$port"
                },
                transport = transportType,
                isRetryable = !partial,
                cause = e,
                deliveryUncertain = partial
            )
        } catch (e: IOException) {
            val partial = bytesTransferred > 0L
            PrintResult.Failure(
                jobId = jobId,
                errorCode = "SOCKET_ERROR",
                message = if (partial) {
                    "Network socket error after $bytesTransferred bytes to $ip: ${e.localizedMessage}; inspect printer before retrying"
                } else {
                    "Network socket error communicating with $ip: ${e.localizedMessage}"
                },
                transport = transportType,
                isRetryable = !partial,
                cause = e,
                deliveryUncertain = partial
            )
        } catch (e: Exception) {
            val partial = bytesTransferred > 0L
            PrintResult.Failure(
                jobId = jobId,
                errorCode = "TCP_ERROR",
                message = "Failed to stream print payload: ${e.localizedMessage}",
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
}
