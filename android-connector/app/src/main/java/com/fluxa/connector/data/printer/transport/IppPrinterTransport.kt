package com.fluxa.connector.data.printer.transport

import android.util.Log
import com.fluxa.connector.data.printer.ipp.IppCapabilities
import com.fluxa.connector.data.printer.ipp.IppPacketEncoder
import com.fluxa.connector.domain.model.PrinterConnectionType
import com.fluxa.connector.domain.model.PrinterDeviceItem
import com.fluxa.connector.domain.model.PrinterStatus
import com.fluxa.connector.domain.printer.PrintConfig
import com.fluxa.connector.domain.printer.PrintPipelineException
import com.fluxa.connector.domain.printer.PrintResult
import com.fluxa.connector.domain.printer.PrinterEngine
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.File
import java.io.IOException
import java.net.InetSocketAddress
import java.net.Socket
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

class IppPrinterTransport(
    private val defaultPort: Int = 631
) : PrinterEngine {

    companion object {
        private const val TAG = "FLUXA_IPP"
        val resolvedPathCache = ConcurrentHashMap<String, String>()

        fun clearResolvedPathCache() {
            resolvedPathCache.clear()
        }

        private fun logDebug(tag: String, msg: String) {
            try {
                Log.d(tag, msg)
            } catch (t: Throwable) {
                // Ignore or print in local JVM unit tests where android.util.Log is unmocked
            }
        }

        private fun logInfo(tag: String, msg: String) {
            try {
                Log.i(tag, msg)
            } catch (t: Throwable) {
                // Ignore or print in local JVM unit tests where android.util.Log is unmocked
            }
        }

        private fun logWarn(tag: String, msg: String) {
            try {
                Log.w(tag, msg)
            } catch (t: Throwable) {
                // Ignore or print in local JVM unit tests where android.util.Log is unmocked
            }
        }
    }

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

    private fun printerKey(printer: PrinterDeviceItem): String {
        return "${printer.ipAddress}:${printer.port ?: defaultPort}"
    }

    fun effectivePath(printer: PrinterDeviceItem): String {
        val cached = resolvedPathCache[printerKey(printer)]
        if (!cached.isNullOrBlank()) return cached
        val rawPath = printer.resourcePath.ifBlank { "/ipp/print" }
        return if (rawPath.startsWith("/")) rawPath else "/$rawPath"
    }

    private fun endpointForPath(printer: PrinterDeviceItem, path: String) = okhttp3.HttpUrl.Builder()
        .scheme(if (printer.secure) "https" else "http").host(requireNotNull(printer.ipAddress))
        .port(printer.port ?: defaultPort).encodedPath(if (path.startsWith("/")) path else "/$path").build()

    private fun endpoint(printer: PrinterDeviceItem) = endpointForPath(printer, effectivePath(printer))

    private fun printerUriForPath(printer: PrinterDeviceItem, path: String) = endpointForPath(printer, path).toString()
        .replaceFirst("https://", "ipps://").replaceFirst("http://", "ipp://")

    private fun printerUri(printer: PrinterDeviceItem) = printerUriForPath(printer, effectivePath(printer))

    override suspend fun canHandle(printer: PrinterDeviceItem): Boolean {
        if (printer.ipAddress.isNullOrBlank()) return false
        if (printer.connectionType == PrinterConnectionType.IPP) return true
        if (printer.connectionType == PrinterConnectionType.NETWORK_IP) {
            if (printer.protocol == com.fluxa.connector.domain.printer.PrinterProtocol.IPP) return true
            if (printer.protocol == com.fluxa.connector.domain.printer.PrinterProtocol.AUTO && (printer.port == 631 || printer.port == null)) return true
        }
        return false
    }

    private fun isPortOpen(host: String, port: Int, timeoutMs: Int = 1000): Boolean {
        return try {
            Socket().use { socket ->
                socket.connect(InetSocketAddress(host, port), timeoutMs)
                true
            }
        } catch (e: Exception) {
            false
        }
    }

    override suspend fun discoverCapabilities(printer: PrinterDeviceItem): com.fluxa.connector.domain.printer.PrinterCapabilities = withContext(Dispatchers.IO) {
        // Do not silently replace an explicit profile (especially PRINT_SERVICE) with IPP.
        if (printer.protocol !in listOf(com.fluxa.connector.domain.printer.PrinterProtocol.AUTO,
                com.fluxa.connector.domain.printer.PrinterProtocol.IPP)) {
            return@withContext com.fluxa.connector.domain.printer.PrinterDriver.configuredCapabilities(printer)
        }

        val ip = requireNotNull(printer.ipAddress) { "Printer IP address is required for IPP capability discovery" }
        val port = printer.port ?: defaultPort
        val key = printerKey(printer)

        val configured = effectivePath(printer)
        val candidatePaths = (listOf(configured) + IppCapabilities.CANDIDATE_PATHS).distinct()

        var lastHttpCode: Int? = null
        var lastErrorMsg: String? = null
        var sawAuthError = false
        var authErrorCode: Int? = null

        logDebug(TAG, "Starting IPP discovery for ${printer.name} at $ip:$port (configured: $configured, candidates: ${candidatePaths.size})")

        for (candidatePath in candidatePaths) {
            val candidateUrl = endpointForPath(printer, candidatePath)
            val candidateUri = printerUriForPath(printer, candidatePath)
            logDebug(TAG, "Probing candidate IPP endpoint: $candidateUrl")

            try {
                val reqBody = IppCapabilities.request(candidateUri).toRequestBody("application/ipp".toMediaTypeOrNull())
                val request = Request.Builder()
                    .url(candidateUrl)
                    .post(reqBody)
                    .addHeader("Content-Type", "application/ipp")
                    .addHeader("User-Agent", "FLUXA-Android-IPP/2.0")
                    .build()

                val callResponse = try {
                    httpClient.newCall(request).execute()
                } catch (e: IOException) {
                    logWarn(TAG, "Connection failure querying candidate endpoint $candidateUrl: ${e.message}")
                    // If connection fails immediately to host:port, break early
                    if (!isPortOpen(ip, port, 1000)) {
                        throw PrintPipelineException(
                            "IPP_CONNECTION_ERROR",
                            "CAPABILITIES",
                            "Cannot connect to IPP printer at $ip:$port: ${e.message}",
                            e
                        )
                    }
                    continue
                }

                callResponse.use { response ->
                    lastHttpCode = response.code
                    val contentType = response.header("Content-Type")?.substringBefore(';')?.trim()
                    logDebug(TAG, "Candidate endpoint $candidateUrl returned HTTP ${response.code}, Content-Type: $contentType")

                    if (response.code in listOf(401, 403)) {
                        sawAuthError = true
                        authErrorCode = response.code
                        return@use
                    }

                    if (response.code == 404) {
                        logDebug(TAG, "Candidate path $candidatePath returned HTTP 404 on $ip:$port")
                        return@use
                    }

                    if (response.isSuccessful) {
                        if (contentType != "application/ipp") {
                            logWarn(TAG, "Endpoint $candidateUrl returned HTTP ${response.code} but non-IPP Content-Type: $contentType")
                            lastErrorMsg = "Endpoint returned HTTP ${response.code} with Content-Type '$contentType' instead of application/ipp."
                            return@use
                        }

                        val body = response.body ?: throw IllegalStateException("IPP capability response is empty")
                        if (body.contentLength() > 1024 * 1024) throw IllegalStateException("IPP capability response exceeds 1 MiB")
                        val source = body.source()
                        val bytes = source.readByteArray(minOf(1024L * 1024, body.contentLength().takeIf { it >= 0 } ?: run {
                            source.request(1024L * 1024 + 1)
                            if (source.buffer.size > 1024 * 1024) throw IllegalStateException("IPP capability response exceeds 1 MiB")
                            source.buffer.size
                        }))

                        val capabilities = IppCapabilities.parse(bytes)
                        resolvedPathCache[key] = candidatePath
                        logInfo(TAG, "Successfully validated IPP endpoint $candidateUrl with formats: ${capabilities.documentFormats}")
                        return@withContext capabilities
                    } else {
                        lastErrorMsg = "HTTP ${response.code} ${response.message}"
                    }
                }
            } catch (e: PrintPipelineException) {
                // If it's a parse exception on formats, bubble up unless formats missing and others left
                if (e.code == "IPP_FORMATS_MISSING" || e.code == "IPP_CAPABILITIES_MALFORMED") {
                    throw e
                }
                throw e
            } catch (e: Exception) {
                logWarn(TAG, "Error probing candidate $candidateUrl: ${e.message}")
            }
        }

        // If we reach here, no candidate path succeeded
        if (sawAuthError) {
            val code = authErrorCode ?: 401
            val errCode = if (code == 401) "IPP_AUTHENTICATION_REQUIRED" else "IPP_FORBIDDEN"
            throw PrintPipelineException(
                errCode,
                "CAPABILITIES",
                "IPP endpoint on $ip:$port requires authentication (HTTP $code). Check printer credentials and authentication settings."
            )
        }

        val rawPortOpen = isPortOpen(ip, 9100, 1000)
        val rawHint = if (rawPortOpen) {
            " Port 9100 (RAW JetDirect) is open on this device; you can configure this printer as Direct PDF or RAW in Devices."
        } else ""

        val finalCode = lastHttpCode ?: 404
        val errMessage = if (finalCode == 404) {
            "Cannot query the selected IPP endpoint (HTTP 404). Probed candidate paths [${candidatePaths.joinToString()}]. Check its port/path and authentication.$rawHint"
        } else {
            "Cannot query the selected IPP endpoint (HTTP $finalCode: ${lastErrorMsg ?: "rejected"}). Check its port/path and authentication.$rawHint"
        }

        throw PrintPipelineException("IPP_CAPABILITY_HTTP_$finalCode", "CAPABILITIES", errMessage)
    }

    override suspend fun checkStatus(printer: PrinterDeviceItem): PrinterStatus = withContext(Dispatchers.IO) {
        val ip = printer.ipAddress ?: return@withContext PrinterStatus.OFFLINE
        val port = printer.port ?: defaultPort
        try {
            val request = Request.Builder()
                .url(endpoint(printer))
                .head()
                .build()

            httpClient.newCall(request).execute().use { response ->
                if (response.isSuccessful || response.code in listOf(400, 401, 403, 405)) {
                    PrinterStatus.ONLINE
                } else if (response.code == 404) {
                    // Avoid incorrectly treating a reachable printer as offline just because one path gave 404
                    if (isPortOpen(ip, port, 1000)) {
                        PrinterStatus.ONLINE
                    } else {
                        PrinterStatus.OFFLINE
                    }
                } else {
                    if (isPortOpen(ip, port, 1000)) PrinterStatus.ONLINE else PrinterStatus.OFFLINE
                }
            }
        } catch (e: Exception) {
            // If HTTP request throws (e.g. connection refused), check socket
            if (isPortOpen(ip, port, 1000)) {
                PrinterStatus.ONLINE
            } else {
                PrinterStatus.OFFLINE
            }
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

            // Encode RFC 8010 compliant binary IPP Print-Job request packet using discovered capabilities
            val ippPacketBytes = IppPacketEncoder.encodePrintJobRequest(
                printerUri = printerUri,
                jobName = "FLUXA_Job_$jobId",
                pdfFile = spoolFile,
                documentFormat = config.documentFormat,
                config = config,
                includeDocument = false,
                capabilities = printer.capabilities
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
                    val errorCode = when (response.code) {
                        401 -> "IPP_AUTHENTICATION_REQUIRED"
                        403 -> "IPP_FORBIDDEN"
                        404 -> "IPP_HTTP_404"
                        else -> "IPP_HTTP_${response.code}"
                    }
                    val msg = when (response.code) {
                        401, 403 -> "IPP endpoint returned HTTP ${response.code} (authentication required). Check printer security settings."
                        404 -> "IPP endpoint returned HTTP 404 (path not found on printer). Endpoint: $ippEndpointUrl"
                        else -> "IPP endpoint returned HTTP ${response.code}: ${response.message}"
                    }
                    return@withContext PrintResult.Failure(
                        jobId = jobId,
                        errorCode = errorCode,
                        message = msg,
                        transport = transportType,
                        isRetryable = response.code in 500..599
                    )
                }

                if (response.header("Content-Type")?.substringBefore(';')?.trim() != "application/ipp") {
                    return@withContext PrintResult.Failure(jobId, "IPP_INVALID_CONTENT_TYPE", "TRANSFER: IPP endpoint returned a non-IPP response; acceptance cannot be verified.", transportType, deliveryUncertain = true)
                }
                val responseSource = response.body?.source()
                responseSource?.request(1024L * 1024 + 1)
                if (responseSource != null && responseSource.buffer.size > 1024 * 1024) {
                    return@withContext PrintResult.Failure(jobId, "IPP_RESPONSE_TOO_LARGE", "TRANSFER: IPP response exceeds 1 MiB; delivery is unconfirmed. Inspect the printer before retrying.", transportType, deliveryUncertain = true)
                }
                val responseBodyBytes = responseSource?.readByteArray() ?: byteArrayOf()
                val ippResponse = IppPacketEncoder.parseResponseStatus(responseBodyBytes)
                if (ippResponse.requestId != 1) {
                    return@withContext PrintResult.Failure(jobId, "IPP_RESPONSE_ID_MISMATCH", "TRANSFER: Response does not match the submitted request; delivery is unconfirmed.", transportType, deliveryUncertain = true)
                }
                if (ippResponse.statusCode == 1) {
                    return@withContext PrintResult.Failure(jobId, "IPP_OPTIONS_SUBSTITUTED", "TRANSFER: Printer ignored or substituted requested options despite attribute fidelity. Job may have printed; inspect output before retrying.", transportType, deliveryUncertain = true)
                }

                if (ippResponse.isSuccess) {
                    val printJobAttrs = IppPacketEncoder.parseJobAttributes(responseBodyBytes)
                    val ippJobId = printJobAttrs.jobId
                    val spoolerJobId = ippJobId?.toString()
                    var finalAttrs = printJobAttrs

                    if (finalAttrs.jobState in setOf(7, 8)) {
                        return@withContext PrintResult.Failure(
                            jobId = jobId,
                            errorCode = "IPP_JOB_ABORTED",
                            message = "Printer rejected or aborted job #$ippJobId (${finalAttrs.jobStateReasons.joinToString().ifBlank { "state=${finalAttrs.jobState}" }})",
                            transport = transportType,
                            deliveryUncertain = false
                        )
                    }

                    if (ippJobId != null && finalAttrs.jobState != 9) {
                        finalAttrs = pollJobCompletion(ippEndpointUrl, printerUri, ippJobId, finalAttrs)
                        if (finalAttrs.jobState in setOf(7, 8)) {
                            return@withContext PrintResult.Failure(
                                jobId = jobId,
                                errorCode = "IPP_JOB_ABORTED",
                                message = "Printer canceled or aborted job #$ippJobId (${finalAttrs.jobStateReasons.joinToString().ifBlank { "state=${finalAttrs.jobState}" }})",
                                transport = transportType,
                                deliveryUncertain = false
                            )
                        }
                    }

                    val confirmedComplete = finalAttrs.jobState == 9
                    val pagesConfirmed = if (confirmedComplete) (finalAttrs.impressionsCompleted ?: 1).coerceAtLeast(1) else 0
                    val detailsText = if (confirmedComplete) {
                        "Confirmed completed on IPP endpoint $ippEndpointUrl (${ippResponse.statusMessage}, jobId=$ippJobId)"
                    } else {
                        "Submitted to IPP endpoint $ippEndpointUrl (${ippResponse.statusMessage})"
                    }

                    onProgress(1, 1, 1.0f)
                    PrintResult.Success(
                        jobId = jobId,
                        pagesPrinted = pagesConfirmed,
                        transport = transportType,
                        bytesTransferred = requestBody.contentLength(),
                        details = detailsText,
                        physicalCompletionConfirmed = confirmedComplete,
                        spoolerJobId = spoolerJobId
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
            // Connection/read failures during POST Print-Job may occur after the printer received bytes.
            val uncertain = e !is java.net.ConnectException && e !is java.net.UnknownHostException
            PrintResult.Failure(
                jobId = jobId,
                errorCode = "IPP_CONNECTION_ERROR",
                message = "Failed to communicate with IPP printer at $ippEndpointUrl: ${e.localizedMessage}",
                transport = transportType,
                isRetryable = !uncertain,
                deliveryUncertain = uncertain,
                cause = e
            )
        }
    }

    private suspend fun pollJobCompletion(
        ippEndpointUrl: String,
        printerUri: String,
        ippJobId: Int,
        initialAttrs: IppPacketEncoder.IppJobAttributes
    ): IppPacketEncoder.IppJobAttributes {
        var latest = initialAttrs
        val maxPolls = 12
        for (attempt in 0 until maxPolls) {
            try {
                val requestId = 100 + attempt
                val queryBytes = IppPacketEncoder.encodeGetJobAttributesRequest(
                    printerUri = printerUri,
                    jobId = ippJobId,
                    requestId = requestId
                )
                val req = Request.Builder()
                    .url(ippEndpointUrl)
                    .post(queryBytes.toRequestBody("application/ipp".toMediaTypeOrNull()))
                    .addHeader("Content-Type", "application/ipp")
                    .addHeader("User-Agent", "FLUXA-Android-IPP/2.0")
                    .build()

                httpClient.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) return latest
                    val ct = resp.header("Content-Type")?.substringBefore(';')?.trim()
                    if (ct != "application/ipp") return latest
                    val source = resp.body?.source() ?: return latest
                    source.request(1024L * 1024 + 1)
                    if (source.buffer.size > 1024 * 1024) {
                        logWarn("IPP", "Get-Job-Attributes response exceeded 1 MiB for job #$ippJobId")
                        return latest
                    }
                    val bytes = source.readByteArray()
                    val status = IppPacketEncoder.parseResponseStatus(bytes)
                    if (!status.isSuccess) return latest
                    latest = IppPacketEncoder.parseJobAttributes(bytes)
                    if (latest.jobState in setOf(7, 8, 9)) {
                        return latest
                    }
                }
            } catch (e: Exception) {
                logWarn("IPP", "pollJobCompletion failed for job #$ippJobId attempt=$attempt: ${e.message}")
                return latest
            }
            kotlinx.coroutines.delay(if (attempt < 4) 500L else 1000L)
        }
        return latest
    }
}
