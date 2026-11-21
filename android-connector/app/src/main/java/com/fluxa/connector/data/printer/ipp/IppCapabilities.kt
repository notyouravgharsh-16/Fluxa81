package com.fluxa.connector.data.printer.ipp

import com.fluxa.connector.domain.printer.PrintPipelineException
import com.fluxa.connector.domain.printer.PrinterCapabilities
import com.fluxa.connector.domain.printer.PrinterProtocol
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream

object IppCapabilities {
    val CANDIDATE_PATHS: List<String> = listOf(
        "/ipp/print",
        "/ipp",
        "/ipp/printer",
        "/ipp/port1",
        "/printers/lp",
        "/printers/printer",
        "/"
    )

    fun request(printerUri: String, requestedAttributes: List<String> = listOf("document-format-supported")): ByteArray {
        val bytes = ByteArrayOutputStream()
        DataOutputStream(bytes).use { out ->
            out.writeShort(0x0200); out.writeShort(0x000B); out.writeInt(1); out.writeByte(1)
            fun attribute(tag: Int, name: String, value: String) {
                out.writeByte(tag)
                val n = name.toByteArray(Charsets.UTF_8); val v = value.toByteArray(Charsets.UTF_8)
                out.writeShort(n.size); out.write(n); out.writeShort(v.size); out.write(v)
            }
            attribute(0x47, "attributes-charset", "utf-8")
            attribute(0x48, "attributes-natural-language", "en-us")
            attribute(0x45, "printer-uri", printerUri)
            requestedAttributes.forEach { attr ->
                attribute(0x44, "requested-attributes", attr)
            }
            out.writeByte(3)
        }
        return bytes.toByteArray()
    }

    fun parse(bytes: ByteArray): PrinterCapabilities {
        val status = IppPacketEncoder.parseResponseStatus(bytes)
        if (!status.isSuccess || status.requestId != 1) throw PrintPipelineException(
            "IPP_CAPABILITY_QUERY_REJECTED", "CAPABILITIES", "Get-Printer-Attributes: ${status.statusMessage}; request id ${status.requestId}")
        try {
            val formats = mutableSetOf<String>()
            DataInputStream(ByteArrayInputStream(bytes, 8, bytes.size - 8)).use { input ->
                var name = ""
                while (input.available() > 0) {
                    val tag = input.readUnsignedByte()
                    if (tag == 3) {
                        if (formats.isEmpty()) throw PrintPipelineException("IPP_FORMATS_MISSING", "CAPABILITIES", "Printer did not advertise document-format-supported; refusing to guess PDF support.")
                        return PrinterCapabilities(PrinterProtocol.IPP, formats)
                    }
                    if (tag in 1..15) { name = ""; continue }
                    val nameBytes = ByteArray(input.readUnsignedShort()); input.readFully(nameBytes)
                    if (nameBytes.isNotEmpty()) name = nameBytes.toString(Charsets.UTF_8)
                    val value = ByteArray(input.readUnsignedShort()); input.readFully(value)
                    if (name == "document-format-supported" && tag == 0x49) formats.add(value.toString(Charsets.UTF_8).lowercase())
                }
            }
            throw IllegalArgumentException("Missing end-of-attributes tag")
        } catch (e: PrintPipelineException) { throw e } catch (e: Exception) {
            throw PrintPipelineException("IPP_CAPABILITIES_MALFORMED", "CAPABILITIES", "Truncated or invalid IPP attribute response: ${e.message}", e)
        }
    }
}
