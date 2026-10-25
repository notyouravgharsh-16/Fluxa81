package com.fluxa.connector.data.printer.transport

import com.fluxa.connector.data.printer.ipp.IppPacketEncoder
import com.fluxa.connector.domain.model.PrinterConnectionType
import com.fluxa.connector.domain.model.PrinterDeviceItem
import com.fluxa.connector.domain.model.PrinterStatus
import com.fluxa.connector.domain.printer.PrintConfig
import com.fluxa.connector.domain.printer.PrintResult
import com.fluxa.connector.domain.printer.PrinterEngine
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.File
import java.util.concurrent.TimeUnit

class IppPrinterTransport(
    private val defaultPort: Int = 631
) : PrinterEngine {

    override val transportType: PrinterConnectionType = PrinterConnectionType.IPP

    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(5, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .writeTimeout(30, TimeUnit.SECONDS)
        // Print-Job is not idempotent: a connection failure must not replay a physical job.
        .retryOnConnectionFailure(false)
        .followRedirects(false)
        .followSslRedirects(false)
        .build()

    private fun endpoint(printer: PrinterDeviceItem) = okhttp3.HttpUrl.Builder()
        .scheme(if (printer.secure) "https" else "http").host(requireNotNull(printer.ipAddress))
        .port(printer.port ?: defaultPort).encodedPath(printer.resourcePath).build()

    private fun printerUri(printer: PrinterDeviceItem) = endpoint(printer).toString()
        .replaceFirst("https://", "ipps://").replaceFirst("http://", "ipp://")

    override suspend fun canHandle(printer: PrinterDeviceItem): Boolean {
        return (printer.connectionType == PrinterConnectionType.IPP ||
            (printer.connectionType == PrinterConnectionType.NETWORK_IP && printer.protocol == com.fluxa.connector.domain.printer.PrinterProtocol.IPP)) && !printer.ipAddress.isNullOrBlank()
    }

    override suspend fun discoverCapabilities(printer: PrinterDeviceItem): com.fluxa.connector.domain.printer.PrinterCapabilities = withContext(Dispatchers.IO) {
        // Do not silently replace an explicit profile (especially PRINT_SERVICE) with IPP.
        if (printer.protocol !in listOf(com.fluxa.connector.domain.printer.PrinterProtocol.AUTO,
                com.fluxa.connector.domain.printer.PrinterProtocol.IPP)) {
            return@withContext com.fluxa.connector.domain.printer.PrinterDriver.configuredCapabilities(printer)
        }
        val request = Request.Builder().url(endpoint(printer)).post(
            com.fluxa.connector.data.printer.ipp.IppCapabilities.request(printerUri(printer))
                .toRequestBody("application/ipp".toMediaTypeOrNull())).build()
        httpClient.newCall(request).execute().use { response ->
            if (!response.isSuccessful) throw com.fluxa.connector.domain.printer.PrintPipelineException(
                "IPP_CAPABILITY_HTTP_${response.code}", "CAPABILITIES", "Cannot query the selected IPP endpoint (HTTP ${response.code}). Check its port/path and authentication.")
            if (response.header("Content-Type")?.substringBefore(';')?.trim() != "application/ipp") {
                throw com.fluxa.connector.domain.printer.PrintPipelineException("IPP_INVALID_CONTENT_TYPE", "CAPABILITIES", "Endpoint is not returning application/ipp. It may be a printer web-admin page, not a print endpoint.")
            }
            val body = response.body ?: throw IllegalStateException("IPP capability response is empty")
            if (body.contentLength() > 1024 * 1024) throw IllegalStateException("IPP capability response exceeds 1 MiB")
            val source = body.source()
            val bytes = source.readByteArray(minOf(1024L * 1024, body.contentLength().takeIf { it >= 0 } ?: run {
                source.request(1024L * 1024 + 1)
                if (source.buffer.size > 1024 * 1024) throw IllegalStateException("IPP capability response exceeds 1 MiB")
                source.buffer.size
            }))
            com.fluxa.connector.data.printer.ipp.IppCapabilities.parse(bytes)
        }
    }

    override suspend fun checkStatus(printer: PrinterDeviceItem): PrinterStatus = withContext(Dispatchers.IO) {
        val ip = printer.ipAddress ?: return@withContext PrinterStatus.OFFLINE
        try {
            val request = Request.Builder()
                .url(endpoint(printer))
                .head()
                .build()

            httpClient.newCall(request).execute().use { response ->
                if (response.isSuccessful || response.code in listOf(400, 405)) {
                    PrinterStatus.ONLINE
                } else {
                    PrinterStatus.OFFLINE
                }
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
                message = "IPP printer ${printer.name} has no IP address configured",
                transport = transportType
            )
        }

        if (!spoolFile.exists() || spoolFile.length() == 0L) {
            return@withContext PrintResult.Failure(
                jobId = jobId,
                errorCode = "FILE_MISSING",
                message = "Spooled PDF document missing from disk",
                transport = transportType
            )
        }

        val ippEndpointUrl = endpoint(printer).toString()
        val printerUri = printerUri(printer)

        return@withContext try {
            onProgress(1, 1, 0.2f)

            // Encode RFC 8010 compliant binary IPP Print-Job request packet
            val ippPacketBytes = IppPacketEncoder.encodePrintJobRequest(
                printerUri = printerUri,
                jobName = "FLUXA_Job_$jobId",
                pdfFile = spoolFile,
                documentFormat = config.documentFormat,
                config = config,
                includeDocument = false
            )

            val mediaType = "application/ipp".toMediaTypeOrNull()
            val requestBody = object : okhttp3.RequestBody() {
                override fun contentType() = mediaType
                override fun isOneShot() = true
                override fun contentLength() = ippPacketBytes.size.toLong() + spoolFile.length()
                override fun writeTo(sink: okio.BufferedSink) {
                    sink.write(ippPacketBytes)
                    spoolFile.inputStream().use { input ->
                        val buffer = ByteArray(16 * 1024)
                        var count: Int
                        while (input.read(buffer).also { count = it } != -1) sink.write(buffer, 0, count)
                    }
                }
            }

            val request = Request.Builder()
                .url(ippEndpointUrl)
                .post(requestBody)
                .addHeader("Content-Type", "application/ipp")
                .addHeader("User-Agent", "FLUXA-Android-IPP/2.0")
                .build()

            onProgress(1, 1, 0.6f)
            httpClient.newCall(request).execute().use { response ->
                onProgress(1, 1, 0.9f)

                if (!response.isSuccessful) {
                    return@withContext PrintResult.Failure(
                        jobId = jobId,
                        errorCode = "IPP_HTTP_${response.code}",
                        message = "IPP endpoint returned HTTP ${response.code}: ${response.message}",
                        transport = transportType,
                        isRetryable = response.code in 500..599
                    )
                }

                if (response.header("Content-Type")?.substringBefore(';')?.trim() != "application/ipp") {
                    return@withContext PrintResult.Failure(jobId, "IPP_INVALID_CONTENT_TYPE", "TRANSFER: IPP endpoint returned a non-IPP response; acceptance cannot be verified.", transportType)
                }
                val responseSource = response.body?.source()
                responseSource?.request(1024L * 1024 + 1)
                if (responseSource != null && responseSource.buffer.size > 1024 * 1024) {
                    return@withContext PrintResult.Failure(jobId, "IPP_RESPONSE_TOO_LARGE", "TRANSFER: IPP response exceeds 1 MiB; delivery is unconfirmed. Inspect the printer before retrying.", transportType)
                }
                val responseBodyBytes = responseSource?.readByteArray() ?: byteArrayOf()
                val ippResponse = IppPacketEncoder.parseResponseStatus(responseBodyBytes)
                if (ippResponse.requestId != 1) {
                    return@withContext PrintResult.Failure(jobId, "IPP_RESPONSE_ID_MISMATCH", "TRANSFER: Response does not match the submitted request; delivery is unconfirmed.", transportType)
                }
                if (ippResponse.statusCode == 1) {
                    return@withContext PrintResult.Failure(jobId, "IPP_OPTIONS_SUBSTITUTED", "TRANSFER: Printer ignored or substituted requested options despite attribute fidelity. Job may have printed; inspect output before retrying.", transportType)
                }

                if (ippResponse.isSuccess) {
                    onProgress(1, 1, 1.0f)
                    PrintResult.Success(
                        jobId = jobId,
                        pagesPrinted = 0, // IPP acceptance is not evidence of physical output.
                        transport = transportType,
                        bytesTransferred = requestBody.contentLength(),
                        details = "Submitted to IPP endpoint $ippEndpointUrl (${ippResponse.statusMessage})"
                    )
                } else {
                    PrintResult.Failure(
                        jobId = jobId,
                        errorCode = "IPP_STATUS_${ippResponse.statusCode}",
                        message = "IPP printer rejected request: ${ippResponse.statusMessage}",
                        transport = transportType,
                        isRetryable = ippResponse.statusCode == 0x0507 // server-error-busy
                    )
                }
            }
        } catch (e: Exception) {
            PrintResult.Failure(
                jobId = jobId,
                errorCode = "IPP_CONNECTION_ERROR",
                message = "Failed to communicate with IPP printer at $ippEndpointUrl: ${e.localizedMessage}",
                transport = transportType,
                isRetryable = true,
                cause = e
            )
        }
    }
}
