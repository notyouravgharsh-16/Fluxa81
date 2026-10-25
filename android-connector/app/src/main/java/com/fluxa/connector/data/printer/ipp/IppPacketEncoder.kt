package com.fluxa.connector.data.printer.ipp

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.File
import java.io.FileInputStream

/**
 * RFC 8010 / RFC 8011 compliant binary IPP (Internet Printing Protocol) packet encoder & response parser.
 */
object IppPacketEncoder {

    // IPP Version 2.0
    const val IPP_VERSION_2_0: Short = 0x0200

    // Operations
    const val OP_PRINT_JOB: Short = 0x0002
    const val OP_VALIDATE_JOB: Short = 0x0004
    const val OP_GET_PRINTER_ATTRIBUTES: Short = 0x000B

    // Group Tags
    const val TAG_OPERATION_ATTRIBUTES: Byte = 0x01
    const val TAG_JOB_ATTRIBUTES: Byte = 0x02
    const val TAG_END_OF_ATTRIBUTES: Byte = 0x03

    // Value Tags
    const val TAG_CHARSET: Byte = 0x47
    const val TAG_NATURAL_LANGUAGE: Byte = 0x48
    const val TAG_URI: Byte = 0x45
    const val TAG_NAME: Byte = 0x42
    const val TAG_MIME_TYPE: Byte = 0x49

    // Status Codes
    const val STATUS_SUCCESSFUL_OK: Short = 0x0000
    const val STATUS_SUCCESSFUL_SUBSTITUTED: Short = 0x0001

    /**
     * Builds a compliant RFC 8010 binary IPP Print-Job request packet containing the PDF document.
     */
    fun encodePrintJobRequest(
        printerUri: String,
        jobName: String,
        pdfFile: File,
        requestId: Int = 1,
        documentFormat: String = "application/pdf",
        config: com.fluxa.connector.domain.printer.PrintConfig = com.fluxa.connector.domain.printer.PrintConfig(),
        includeDocument: Boolean = true
    ): ByteArray {
        val baos = ByteArrayOutputStream()
        val dos = DataOutputStream(baos)

        // 1. IPP Header (8 bytes)
        dos.writeShort(IPP_VERSION_2_0.toInt())
        dos.writeShort(OP_PRINT_JOB.toInt())
        dos.writeInt(requestId)

        // 2. Operation Attributes Tag (0x01)
        dos.writeByte(TAG_OPERATION_ATTRIBUTES.toInt())

        // attributes-charset = utf-8
        writeAttribute(dos, TAG_CHARSET, "attributes-charset", "utf-8")

        // attributes-natural-language = en-us
        writeAttribute(dos, TAG_NATURAL_LANGUAGE, "attributes-natural-language", "en-us")

        // printer-uri = ipp://...
        writeAttribute(dos, TAG_URI, "printer-uri", printerUri)

        // job-name
        writeAttribute(dos, TAG_NAME, "job-name", jobName)

        writeAttribute(dos, TAG_MIME_TYPE, "document-format", documentFormat)
        // Refuse silent option substitution (e.g. duplex/color/copies ignored by hardware).
        dos.writeByte(0x22)
        val fidelity = "ipp-attribute-fidelity".toByteArray()
        dos.writeShort(fidelity.size); dos.write(fidelity); dos.writeShort(1); dos.writeByte(1)
        dos.writeByte(TAG_JOB_ATTRIBUTES.toInt())
        dos.writeByte(0x21)
        val copiesName = "copies".toByteArray()
        dos.writeShort(copiesName.size); dos.write(copiesName); dos.writeShort(4); dos.writeInt(config.copies)
        writeAttribute(dos, 0x44, "sides", if (config.duplex) "two-sided-long-edge" else "one-sided")
        writeAttribute(dos, 0x44, "print-color-mode", if (config.color) "color" else "monochrome")

        // 3. End of Attributes Tag (0x03)
        dos.writeByte(TAG_END_OF_ATTRIBUTES.toInt())
        dos.flush()

        // The HTTP transport streams the file separately to avoid buffering large PDFs in RAM.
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

    data class IppResponse(
        val isSuccess: Boolean,
        val statusCode: Int,
        val statusMessage: String,
        val requestId: Int = 1,
        val version: Int = 0x0200
    )
}
