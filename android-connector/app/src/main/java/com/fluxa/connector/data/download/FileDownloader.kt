package com.fluxa.connector.data.download

import com.fluxa.connector.util.DiagnosticLogger
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.security.MessageDigest
import java.util.Base64

sealed class DownloadResult {
    data class Success(
        val file: File,
        val totalBytes: Long,
        val calculatedSha256: String,
        val checksumVerified: Boolean,
        val serverHeaderLength: Long? = null,
        val serverHeaderSha256: String? = null
    ) : DownloadResult()

    data class Failure(
        val message: String,
        val stage: DownloadFailureStage,
        val httpCode: Int? = null,
        val cause: Throwable? = null
    ) : DownloadResult()
}

enum class DownloadFailureStage {
    CONNECTING,
    STREAMING,
    CHECKSUM_MISMATCH,
    EMPTY_BODY,
    LENGTH_MISMATCH,
    DISK_WRITE,
    CANCELLED
}

class FileDownloader(
    private val okHttpClient: OkHttpClient,
    private val allowedOriginProvider: () -> String? = { null }
) {

    private fun isSameOriginAsBackend(url: String): Boolean {
        val allowedRaw = allowedOriginProvider()?.trim().orEmpty()
        if (allowedRaw.isEmpty()) return true
        val allowed = allowedRaw.toHttpUrlOrNull() ?: return false
        val target = url.toHttpUrlOrNull() ?: return false
        return allowed.scheme.equals(target.scheme, ignoreCase = true) &&
            allowed.host.equals(target.host, ignoreCase = true) &&
            allowed.port == target.port
    }

    private fun normalizeDownloadUrl(rawUrl: String): String {
        val allowedRaw = allowedOriginProvider()?.trim().orEmpty()
        if (allowedRaw.isEmpty()) return rawUrl
        val allowed = allowedRaw.toHttpUrlOrNull() ?: return rawUrl
        val target = rawUrl.toHttpUrlOrNull() ?: return rawUrl
        // Avoid Vercel deployment-protection SSO redirects on internal preview *.vercel.app hosts
        if (
            target.encodedPath == "/api/files/download" &&
            !target.host.equals(allowed.host, ignoreCase = true) &&
            target.host.endsWith(".vercel.app", ignoreCase = true) &&
            allowed.host.endsWith(".vercel.app", ignoreCase = true)
        ) {
            val rewritten = target.newBuilder()
                .scheme(allowed.scheme)
                .host(allowed.host)
                .port(allowed.port)
                .build()
                .toString()
            DiagnosticLogger.log(
                level = DiagnosticLogger.Level.INFO,
                component = "FileDownloader",
                event = "DOWNLOAD_ORIGIN_NORMALIZED",
                details = "Rewrote Vercel preview host ${target.host} to ${allowed.host} for /api/files/download"
            )
            return rewritten
        }
        return rawUrl
    }

    suspend fun download(
        downloadUrl: String,
        targetTempFile: File,
        expectedSha256: String? = null,
        token: String? = null,
        terminalId: String? = null,
        expectedBytes: Long? = null,
        onProgress: (bytesRead: Long, totalBytes: Long, progress: Float) -> Unit = { _, _, _ -> }
    ): DownloadResult = withContext(Dispatchers.IO) {
        val effectiveDownloadUrl = normalizeDownloadUrl(downloadUrl)
        var responseToClose: okhttp3.Response? = null
        try {
            val requestBuilder = Request.Builder()
                .url(effectiveDownloadUrl)
                .header("Accept", "*/*")
                .header("Accept-Encoding", "identity")
                .get()

            if (isSameOriginAsBackend(effectiveDownloadUrl)) {
                if (!token.isNullOrBlank()) {
                    requestBuilder.header("x-api-key", token)
                }
                if (!terminalId.isNullOrBlank()) {
                    requestBuilder.header("x-terminal-id", terminalId)
                    requestBuilder.header("x-connector-id", terminalId)
                }
            }

            val request = requestBuilder.build()

            val response = try {
                okHttpClient.newCall(request).execute().also { responseToClose = it }
            } catch (e: IOException) {
                targetTempFile.delete()
                return@withContext DownloadResult.Failure(
                    message = "Connection failed while opening download stream: ${DiagnosticLogger.redact(e.localizedMessage)}",
                    stage = DownloadFailureStage.CONNECTING,
                    cause = e
                )
            }

            if (!response.isSuccessful) {
                val errBody = try { response.body?.string()?.take(300) } catch (_: Exception) { "" }
                targetTempFile.delete()
                return@withContext DownloadResult.Failure(
                    message = "HTTP ${response.code}: ${response.message}. Response snippet: ${DiagnosticLogger.redact(errBody)}",
                    stage = DownloadFailureStage.CONNECTING,
                    httpCode = response.code
                )
            }

            val contentType = response.header("Content-Type")?.lowercase()
            if (
                contentType != null && (
                    contentType.contains("text/html") ||
                    contentType.contains("application/json") ||
                    contentType.contains("text/plain") ||
                    contentType.contains("application/xml") ||
                    contentType.contains("text/xml")
                )
            ) {
                val errorSnippet = try { response.body?.string()?.take(300) } catch (_: Exception) { "" }
                targetTempFile.delete()
                return@withContext DownloadResult.Failure(
                    message = "Invalid download Content-Type '$contentType'. Expected binary payload (application/pdf or image/*). Response snippet: ${DiagnosticLogger.redact(errorSnippet)}",
                    stage = DownloadFailureStage.CONNECTING,
                    httpCode = response.code
                )
            }

            val body = response.body ?: run {
                targetTempFile.delete()
                return@withContext DownloadResult.Failure(
                    message = "Empty response body from download endpoint",
                    stage = DownloadFailureStage.STREAMING,
                    httpCode = response.code
                )
            }

            val contentLength = body.contentLength()
            val headerChecksum = response.header("X-Content-SHA256")
            if (!expectedSha256.isNullOrBlank() && !headerChecksum.isNullOrBlank()) {
                val cloudBytes = parseSha256ToBytes(expectedSha256)
                val headerBytes = parseSha256ToBytes(headerChecksum)
                if (cloudBytes == null || headerBytes == null || !MessageDigest.isEqual(cloudBytes, headerBytes)) {
                    targetTempFile.delete()
                    return@withContext DownloadResult.Failure(
                        message = "Checksum metadata mismatch between cloud job manifest ($expectedSha256) and HTTP header ($headerChecksum)",
                        stage = DownloadFailureStage.CHECKSUM_MISMATCH,
                        httpCode = response.code
                    )
                }
            }
            val targetChecksum = expectedSha256?.takeIf { it.isNotBlank() } ?: headerChecksum?.takeIf { it.isNotBlank() }

            val digest = MessageDigest.getInstance("SHA-256")
            var totalBytesRead = 0L

            targetTempFile.parentFile?.mkdirs()
            body.byteStream().use { inputStream ->
                val out = try {
                    FileOutputStream(targetTempFile)
                } catch (e: IOException) {
                    targetTempFile.delete()
                    return@withContext DownloadResult.Failure(
                        message = "Cannot open temporary spool file for writing: ${e.localizedMessage}",
                        stage = DownloadFailureStage.DISK_WRITE,
                        cause = e
                    )
                }

                out.use { outputStream ->
                    val buffer = ByteArray(16 * 1024)
                    while (true) {
                        val bytesRead = try {
                            inputStream.read(buffer)
                        } catch (e: IOException) {
                            targetTempFile.delete()
                            return@withContext DownloadResult.Failure(
                                message = "Download interrupted after $totalBytesRead bytes: ${DiagnosticLogger.redact(e.localizedMessage)}",
                                stage = DownloadFailureStage.STREAMING,
                                cause = e
                            )
                        }
                        if (bytesRead == -1) break

                        try {
                            outputStream.write(buffer, 0, bytesRead)
                        } catch (e: IOException) {
                            targetTempFile.delete()
                            return@withContext DownloadResult.Failure(
                                message = "Disk write error after $totalBytesRead bytes: ${e.localizedMessage}",
                                stage = DownloadFailureStage.DISK_WRITE,
                                cause = e
                            )
                        }
                        digest.update(buffer, 0, bytesRead)
                        totalBytesRead += bytesRead

                        val progress = if (contentLength > 0) {
                            (totalBytesRead.toFloat() / contentLength.toFloat()).coerceIn(0f, 1f)
                        } else if (expectedBytes != null && expectedBytes > 0) {
                            (totalBytesRead.toFloat() / expectedBytes.toFloat()).coerceIn(0f, 1f)
                        } else {
                            0f
                        }
                        onProgress(totalBytesRead, if (contentLength > 0) contentLength else (expectedBytes ?: -1L), progress)
                    }
                    try {
                        outputStream.flush()
                        outputStream.fd.sync()
                    } catch (e: IOException) {
                        targetTempFile.delete()
                        return@withContext DownloadResult.Failure(
                            message = "Failed flushing spooled file to storage: ${e.localizedMessage}",
                            stage = DownloadFailureStage.DISK_WRITE,
                            cause = e
                        )
                    }
                }
            }

            val tempFileSize = targetTempFile.length()
            if (totalBytesRead == 0L) {
                targetTempFile.delete()
                return@withContext DownloadResult.Failure("Download contains zero bytes; nothing to render", DownloadFailureStage.EMPTY_BODY)
            }
            if (tempFileSize != totalBytesRead ||
                (contentLength >= 0 && totalBytesRead != contentLength) ||
                (expectedBytes != null && expectedBytes > 0 && totalBytesRead != expectedBytes)) {
                targetTempFile.delete()
                return@withContext DownloadResult.Failure(
                    "Download length mismatch: received=$totalBytesRead, disk=$tempFileSize, HTTP=$contentLength, cloud=$expectedBytes. Refusing to render incomplete or mismatched bytes.",
                    DownloadFailureStage.LENGTH_MISMATCH
                )
            }
            val calculatedDigestBytes = digest.digest()
            val calculatedHash = calculatedDigestBytes.joinToString("") { "%02x".format(it.toInt() and 0xFF) }

            if (!targetChecksum.isNullOrBlank()) {
                val matches = verifySha256(calculatedDigestBytes, targetChecksum)
                if (!matches) {
                    targetTempFile.delete()
                    return@withContext DownloadResult.Failure(
                        message = "SHA-256 mismatch! Expected: $targetChecksum, Calculated: $calculatedHash (Downloaded Android bytes: $totalBytesRead, Temp file size: $tempFileSize, Server Content-Length: $contentLength)",
                        stage = DownloadFailureStage.CHECKSUM_MISMATCH
                    )
                }
            }

            DownloadResult.Success(
                file = targetTempFile,
                totalBytes = totalBytesRead,
                calculatedSha256 = calculatedHash,
                checksumVerified = !targetChecksum.isNullOrBlank(),
                serverHeaderLength = if (contentLength >= 0) contentLength else null,
                serverHeaderSha256 = headerChecksum
            )

        } catch (e: CancellationException) {
            targetTempFile.delete()
            throw e
        } catch (e: IOException) {
            targetTempFile.delete()
            DownloadResult.Failure(
                message = "Network or I/O failure: ${DiagnosticLogger.redact(e.localizedMessage)}",
                stage = DownloadFailureStage.STREAMING,
                cause = e
            )
        } catch (e: Exception) {
            targetTempFile.delete()
            DownloadResult.Failure(
                message = "Download failed: ${DiagnosticLogger.redact(e.localizedMessage)}",
                stage = DownloadFailureStage.STREAMING,
                cause = e
            )
        } finally {
            responseToClose?.close()
        }
    }

    companion object {
        /**
         * Normalizes and verifies that a target checksum string (in any valid cryptographic representation:
         * 64-character lowercase/uppercase hexadecimal, prefixed with "sha256:" / "SHA-256=" / etc.,
         * enclosed in quotes, colon/hyphen separated, or standard 32-byte Base64)
         * matches the calculated raw 32-byte SHA-256 digest using constant-time byte comparison.
         *
         * Returns true if and only if the checksum represents the exact same 32 cryptographic bytes.
         */
        fun verifySha256(calculatedBytes: ByteArray, targetChecksum: String): Boolean {
            val expectedBytes = parseSha256ToBytes(targetChecksum) ?: return false
            return MessageDigest.isEqual(calculatedBytes, expectedBytes)
        }

        fun parseSha256ToBytes(rawChecksum: String): ByteArray? {
            var cleaned = rawChecksum.trim()

            // Strip enclosing double or single quotes (frequently added by HTTP proxies or header formatters)
            if ((cleaned.startsWith("\"") && cleaned.endsWith("\"")) ||
                (cleaned.startsWith("'") && cleaned.endsWith("'"))) {
                cleaned = cleaned.substring(1, cleaned.length - 1).trim()
            }

            // Strip standard algorithm prefixes (RFC 3230 / RFC 5843 / OCI / content addressing)
            val prefixes = listOf(
                "urn:sha256:",
                "sha-256:",
                "sha256:",
                "sha-256=",
                "sha256=",
                "sha256 ",
                "sha-256 "
            )
            for (prefix in prefixes) {
                if (cleaned.startsWith(prefix, ignoreCase = true)) {
                    cleaned = cleaned.substring(prefix.length).trim()
                    break
                }
            }

            // Strip quotes again in case format was: sha256="<hash>"
            if ((cleaned.startsWith("\"") && cleaned.endsWith("\"")) ||
                (cleaned.startsWith("'") && cleaned.endsWith("'"))) {
                cleaned = cleaned.substring(1, cleaned.length - 1).trim()
            }

            // Handle colon-separated or hyphen-separated hex format (e.g. 3a:7b:d3:...)
            val withoutDelimiters = cleaned.replace(":", "").replace("-", "").trim()
            if (withoutDelimiters.length == 64 && withoutDelimiters.all { it in '0'..'9' || it in 'a'..'f' || it in 'A'..'F' }) {
                cleaned = withoutDelimiters
            }

            // Format 1: 64 hexadecimal characters
            if (cleaned.length == 64 && cleaned.all { it in '0'..'9' || it in 'a'..'f' || it in 'A'..'F' }) {
                val result = ByteArray(32)
                for (i in 0 until 32) {
                    val byteStr = cleaned.substring(i * 2, i * 2 + 2)
                    result[i] = byteStr.toInt(16).toByte()
                }
                return result
            }

            // Format 2: Base64 encoded 32-byte digest (standard HTTP Digest header RFC 3230)
            try {
                val decoded = Base64.getDecoder().decode(cleaned)
                if (decoded.size == 32) {
                    return decoded
                }
            } catch (_: IllegalArgumentException) {
                // Try URL-safe decoder
                try {
                    val decoded = Base64.getUrlDecoder().decode(cleaned)
                    if (decoded.size == 32) {
                        return decoded
                    }
                } catch (_: IllegalArgumentException) {
                    // Not a valid Base64 digest
                }
            }

            return null
        }
    }
}
