package com.fluxa.connector.data.printer.ipp

import com.fluxa.connector.domain.printer.PrintConfig
import com.fluxa.connector.domain.printer.PrinterCapabilities
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.File
import java.io.FileInputStream
import java.nio.ByteBuffer
import java.util.Locale

/**
 * RFC 8010 / RFC 8011 compliant binary IPP (Internet Printing Protocol) packet encoder & response parser.
 */
object IppPacketEncoder {

    // IPP Version 2.0
    const val IPP_VERSION_2_0: Short = 0x0200

    // Operations
    const val OP_PRINT_JOB: Short = 0x0002
    const val OP_VALIDATE_JOB: Short = 0x0004
    const val OP_GET_JOB_ATTRIBUTES: Short = 0x0009
    const val OP_GET_PRINTER_ATTRIBUTES: Short = 0x000B

    // Group Tags
    const val TAG_OPERATION_ATTRIBUTES: Byte = 0x01
    const val TAG_JOB_ATTRIBUTES: Byte = 0x02
    const val TAG_END_OF_ATTRIBUTES: Byte = 0x03

    // Value Tags
    const val TAG_INTEGER: Byte = 0x21
    const val TAG_BOOLEAN: Byte = 0x22
    const val TAG_ENUM: Byte = 0x23
    const val TAG_CHARSET: Byte = 0x47
    const val TAG_NATURAL_LANGUAGE: Byte = 0x48
    const val TAG_URI: Byte = 0x45
    const val TAG_KEYWORD: Byte = 0x44
    const val TAG_NAME: Byte = 0x42
    const val TAG_MIME_TYPE: Byte = 0x49

    // Status Codes
    const val STATUS_SUCCESSFUL_OK: Short = 0x0000
    const val STATUS_SUCCESSFUL_SUBSTITUTED: Short = 0x0001

    /**
     * Builds a compliant RFC 8010 binary IPP Print-Job request packet containing the document payload.
     * Only sends job attributes supported by [capabilities] when capability metadata was queried,
     * and never forces duplex unless requested and supported.
     */
    fun encodePrintJobRequest(
        printerUri: String,
        jobName: String,
        pdfFile: File,
        requestId: Int = 1,
        documentFormat: String = "application/pdf",
        config: PrintConfig = PrintConfig(),
        includeDocument: Boolean = true,
        capabilities: PrinterCapabilities? = null
    ): ByteArray {
        val baos = ByteArrayOutputStream()
        val dos = DataOutputStream(baos)

        // 1. IPP Header (8 bytes)
        dos.writeShort(IPP_VERSION_2_0.toInt())
        dos.writeShort(OP_PRINT_JOB.toInt())
        dos.writeInt(requestId)

        // 2. Operation Attributes Tag (0x01)
        dos.writeByte(TAG_OPERATION_ATTRIBUTES.toInt())
        writeAttribute(dos, TAG_CHARSET, "attributes-charset", "utf-8")
        writeAttribute(dos, TAG_NATURAL_LANGUAGE, "attributes-natural-language", "en-us")
        writeAttribute(dos, TAG_URI, "printer-uri", printerUri)
        writeAttribute(dos, TAG_NAME, "job-name", jobName)
        writeAttribute(dos, TAG_MIME_TYPE, "document-format", documentFormat)

        val desiredSides = if (config.duplex) "two-sided-long-edge" else "one-sided"
        val shouldSendSides = when {
            capabilities == null -> config.duplex
            capabilities.supportedSides.isNotEmpty() -> desiredSides in capabilities.supportedSides
            else -> false
        }

        val desiredColorMode = if (config.color) "color" else "monochrome"
        val shouldSendColorMode = when {
            capabilities == null -> config.color
            capabilities.supportedColorModes.isNotEmpty() -> desiredColorMode in capabilities.supportedColorModes
            else -> false
        }

        val shouldSendCopies = when {
            config.copies > 1 -> capabilities?.maxCopies == null || config.copies <= capabilities.maxCopies
            capabilities?.maxCopies != null -> true
            else -> capabilities == null
        }

        val matchingMedia = capabilities?.supportedMedia?.let { supported ->
            val needle = when (config.paperSize.uppercase(Locale.ROOT)) {
                "LETTER", "NA_LETTER" -> "letter"
                "LEGAL" -> "legal"
                "A4", "ISO_A4" -> "a4"
                else -> config.paperSize.lowercase(Locale.ROOT)
            }
            supported.firstOrNull { needle in it }
        }

        val strictOptionsRequested = (config.duplex && shouldSendSides) ||
            (config.color && shouldSendColorMode) ||
            config.copies > 1
        if (strictOptionsRequested) {
            // Request strict fidelity only when explicit non-default options were negotiated.
            writeBooleanAttribute(dos, "ipp-attribute-fidelity", true)
        }

        val hasJobAttrs = shouldSendCopies || shouldSendSides || shouldSendColorMode || matchingMedia != null
        if (hasJobAttrs) {
            dos.writeByte(TAG_JOB_ATTRIBUTES.toInt())
            if (shouldSendCopies) {
                writeIntAttribute(dos, "copies", config.copies)
            }
            if (shouldSendSides) {
                writeAttribute(dos, TAG_KEYWORD, "sides", desiredSides)
            }
            if (shouldSendColorMode) {
                writeAttribute(dos, TAG_KEYWORD, "print-color-mode", desiredColorMode)
            }
            if (matchingMedia != null) {
                writeAttribute(dos, TAG_KEYWORD, "media", matchingMedia)
            }
        }

        // 3. End of Attributes Tag (0x03)
        dos.writeByte(TAG_END_OF_ATTRIBUTES.toInt())
        dos.flush()

        if (!includeDocument) return baos.toByteArray()
        FileInputStream(pdfFile).use { input ->
            val buffer = ByteArray(16 * 1024)
            var read: Int
            while (input.read(buffer).also { read = it } != -1) {
                baos.write(buffer, 0, read)
            }
        }

        return baos.toByteArray()
    }

    /**
     * Builds an RFC 8010 Get-Job-Attributes request to confirm physical completion after Print-Job acceptance.
     */
    fun encodeGetJobAttributesRequest(
        printerUri: String,
        jobId: Int,
        requestId: Int = 2
    ): ByteArray {
        val baos = ByteArrayOutputStream()
        val dos = DataOutputStream(baos)
        dos.writeShort(IPP_VERSION_2_0.toInt())
        dos.writeShort(OP_GET_JOB_ATTRIBUTES.toInt())
        dos.writeInt(requestId)
        dos.writeByte(TAG_OPERATION_ATTRIBUTES.toInt())
        writeAttribute(dos, TAG_CHARSET, "attributes-charset", "utf-8")
        writeAttribute(dos, TAG_NATURAL_LANGUAGE, "attributes-natural-language", "en-us")
        writeAttribute(dos, TAG_URI, "printer-uri", printerUri)
        writeIntAttribute(dos, "job-id", jobId)
        listOf("job-state", "job-state-reasons", "job-impressions-completed", "job-uri").forEach { attr ->
            writeAttribute(dos, TAG_KEYWORD, "requested-attributes", attr)
        }
        dos.writeByte(TAG_END_OF_ATTRIBUTES.toInt())
        dos.flush()
        return baos.toByteArray()
    }

    fun parseJobAttributes(responseBytes: ByteArray): IppJobAttributes {
        if (responseBytes.size <= 8) return IppJobAttributes()
        return try {
            var parsedJobId: Int? = null
            var parsedJobState: Int? = null
            var parsedImpressions: Int? = null
            var parsedJobUri: String? = null
            val reasons = mutableSetOf<String>()

            DataInputStream(ByteArrayInputStream(responseBytes, 8, responseBytes.size - 8)).use { input ->
                var name = ""
                while (input.available() > 0) {
                    val tag = input.readUnsignedByte()
                    if (tag == TAG_END_OF_ATTRIBUTES.toInt()) break
                    if (tag in 1..15) {
                        name = ""
                        continue
                    }
                    if (input.available() < 2) break
                    val nameLen = input.readUnsignedShort()
                    if (input.available() < nameLen + 2) break
                    val nameBytes = ByteArray(nameLen)
                    input.readFully(nameBytes)
                    if (nameBytes.isNotEmpty()) {
                        name = nameBytes.toString(Charsets.UTF_8)
                    }
                    val valLen = input.readUnsignedShort()
                    if (input.available() < valLen) break
                    val value = ByteArray(valLen)
                    input.readFully(value)

                    when (name) {
                        "job-id" -> if (tag == TAG_INTEGER.toInt() && value.size == 4) {
                            parsedJobId = ByteBuffer.wrap(value).int
                        }
                        "job-state" -> if ((tag == TAG_ENUM.toInt() || tag == TAG_INTEGER.toInt()) && value.size == 4) {
                            parsedJobState = ByteBuffer.wrap(value).int
                        }
                        "job-impressions-completed" -> if (tag == TAG_INTEGER.toInt() && value.size == 4) {
                            parsedImpressions = ByteBuffer.wrap(value).int
                        }
                        "job-uri" -> if (tag == TAG_URI.toInt()) {
                            parsedJobUri = value.toString(Charsets.UTF_8).trim().takeIf { it.isNotBlank() }
                        }
                        "job-state-reasons" -> if (tag in setOf(0x44, 0x41, 0x42)) {
                            val r = value.toString(Charsets.UTF_8).trim().lowercase(Locale.ROOT)
                            if (r.isNotBlank() && r != "none") reasons.add(r)
                        }
                    }
                }
            }

            IppJobAttributes(
                jobId = parsedJobId,
                jobState = parsedJobState,
                jobStateReasons = reasons,
                impressionsCompleted = parsedImpressions,
                jobUri = parsedJobUri
            )
        } catch (_: Exception) {
            IppJobAttributes()
        }
    }

    /**
     * Parses an RFC 8010 binary IPP response and extracts the 16-bit status code.
     */
    fun parseResponseStatus(responseBytes: ByteArray): IppResponse {
        if (responseBytes.size < 8) {
            return IppResponse(
                isSuccess = false,
                statusCode = -1,
                statusMessage = "Malformed IPP response: less than 8 bytes"
            )
        }

        val dis = DataInputStream(ByteArrayInputStream(responseBytes))
        val version = dis.readShort()
        val statusCode = dis.readShort()
        val requestId = dis.readInt()

        val isSuccess = statusCode == STATUS_SUCCESSFUL_OK || statusCode == STATUS_SUCCESSFUL_SUBSTITUTED
        val statusMsg = when (statusCode) {
            STATUS_SUCCESSFUL_OK -> "successful-ok (0x0000)"
            STATUS_SUCCESSFUL_SUBSTITUTED -> "successful-ok-ignored-or-substituted-attributes (0x0001)"
            0x0400.toShort() -> "client-error-bad-request (0x0400)"
            0x0401.toShort() -> "client-error-forbidden (0x0401)"
            0x0404.toShort() -> "client-error-not-found (0x0404)"
            0x0409.toShort() -> "client-error-document-format-not-supported (0x0409)"
            0x040B.toShort() -> "client-error-attributes-or-values-not-supported (0x040B)"
            0x0500.toShort() -> "server-error-internal-error (0x0500)"
            0x0507.toShort() -> "server-error-busy (0x0507)"
            else -> "IPP status 0x%04X".format(statusCode)
        }

        return IppResponse(
            isSuccess = isSuccess,
            statusCode = statusCode.toInt(),
            statusMessage = statusMsg,
            requestId = requestId,
            version = version.toInt()
        )
    }

    private fun writeAttribute(dos: DataOutputStream, tag: Byte, name: String, value: String) {
        val nameBytes = name.toByteArray(Charsets.UTF_8)
        val valueBytes = value.toByteArray(Charsets.UTF_8)

        dos.writeByte(tag.toInt())
        dos.writeShort(nameBytes.size)
        dos.write(nameBytes)
        dos.writeShort(valueBytes.size)
        dos.write(valueBytes)
    }

    private fun writeBooleanAttribute(dos: DataOutputStream, name: String, value: Boolean) {
        val nameBytes = name.toByteArray(Charsets.UTF_8)
        dos.writeByte(TAG_BOOLEAN.toInt())
        dos.writeShort(nameBytes.size)
        dos.write(nameBytes)
        dos.writeShort(1)
        dos.writeByte(if (value) 1 else 0)
    }

    private fun writeIntAttribute(dos: DataOutputStream, name: String, value: Int) {
        val nameBytes = name.toByteArray(Charsets.UTF_8)
        dos.writeByte(TAG_INTEGER.toInt())
        dos.writeShort(nameBytes.size)
        dos.write(nameBytes)
        dos.writeShort(4)
        dos.writeInt(value)
    }

    data class IppResponse(
        val isSuccess: Boolean,
        val statusCode: Int,
        val statusMessage: String,
        val requestId: Int = 1,
        val version: Int = 0x0200
    )

    data class IppJobAttributes(
        val jobId: Int? = null,
        val jobState: Int? = null,
        val jobStateReasons: Set<String> = emptySet(),
        val impressionsCompleted: Int? = null,
        val jobUri: String? = null
    )
}
