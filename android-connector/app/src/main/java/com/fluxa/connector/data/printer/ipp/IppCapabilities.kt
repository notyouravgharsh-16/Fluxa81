package com.fluxa.connector.data.printer.ipp

import com.fluxa.connector.domain.printer.PrintPipelineException
import com.fluxa.connector.domain.printer.PrinterCapabilities
import com.fluxa.connector.domain.printer.PrinterProtocol
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream
import java.nio.ByteBuffer
import kotlin.math.roundToInt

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

    val DEFAULT_REQUESTED_ATTRIBUTES: List<String> = listOf(
        "document-format-supported",
        "color-supported",
        "sides-supported",
        "print-color-mode-supported",
        "media-supported",
        "printer-resolution-supported",
        "copies-supported",
        "printer-is-accepting-jobs",
        "printer-state",
        "printer-state-reasons",
        "printer-make-and-model"
    )

    fun request(
        printerUri: String,
        requestedAttributes: List<String> = DEFAULT_REQUESTED_ATTRIBUTES
    ): ByteArray {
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
            val supportedSides = mutableSetOf<String>()
            val supportedColorModes = mutableSetOf<String>()
            val supportedMedia = mutableSetOf<String>()
            val supportedResolutionsDpi = mutableSetOf<String>()
            val printerStateReasons = mutableSetOf<String>()
            var colorSupported: Boolean? = null
            var maxCopies: Int? = null
            var isAcceptingJobs: Boolean? = null
            var printerState: Int? = null
            var makeAndModel: String? = null

            DataInputStream(ByteArrayInputStream(bytes, 8, bytes.size - 8)).use { input ->
                var name = ""
                while (input.available() > 0) {
                    val tag = input.readUnsignedByte()
                    if (tag == 3) {
                        if (formats.isEmpty()) throw PrintPipelineException("IPP_FORMATS_MISSING", "CAPABILITIES", "Printer did not advertise document-format-supported; refusing to guess PDF support.")
                        val duplexSupported = if (supportedSides.isEmpty()) null else supportedSides.any { it.startsWith("two-sided") }
                        val resolvedColor = colorSupported ?: if (supportedColorModes.isEmpty()) null else ("color" in supportedColorModes)
                        return PrinterCapabilities(
                            protocol = PrinterProtocol.IPP,
                            documentFormats = formats,
                            colorSupported = resolvedColor,
                            duplexSupported = duplexSupported,
                            supportedSides = supportedSides,
                            supportedColorModes = supportedColorModes,
                            supportedMedia = supportedMedia,
                            supportedResolutionsDpi = supportedResolutionsDpi,
                            maxCopies = maxCopies,
                            isAcceptingJobs = isAcceptingJobs,
                            printerState = printerState,
                            printerStateReasons = printerStateReasons,
                            makeAndModel = makeAndModel
                        )
                    }
                    if (tag in 1..15) { name = ""; continue }
                    val nameBytes = ByteArray(input.readUnsignedShort()); input.readFully(nameBytes)
                    if (nameBytes.isNotEmpty()) name = nameBytes.toString(Charsets.UTF_8)
                    val value = ByteArray(input.readUnsignedShort()); input.readFully(value)
                    when (name) {
                        "document-format-supported" -> if (tag == 0x49) {
                            formats.add(value.toString(Charsets.UTF_8).trim().lowercase())
                        }
                        "color-supported" -> if (tag == 0x22 && value.isNotEmpty()) {
                            colorSupported = value[0].toInt() != 0
                        }
                        "sides-supported" -> if (tag in setOf(0x44, 0x41, 0x42)) {
                            supportedSides.add(value.toString(Charsets.UTF_8).trim().lowercase())
                        }
                        "print-color-mode-supported" -> if (tag in setOf(0x44, 0x41, 0x42)) {
                            supportedColorModes.add(value.toString(Charsets.UTF_8).trim().lowercase())
                        }
                        "media-supported" -> if (tag in setOf(0x44, 0x41, 0x42)) {
                            supportedMedia.add(value.toString(Charsets.UTF_8).trim().lowercase())
                        }
                        "printer-resolution-supported" -> if (tag == 0x32 && value.size == 9) {
                            val buf = ByteBuffer.wrap(value)
                            val xRes = buf.int
                            val yRes = buf.int
                            val unit = buf.get().toInt()
                            val (xDpi, yDpi) = if (unit == 4) {
                                (xRes * 2.54).roundToInt() to (yRes * 2.54).roundToInt()
                            } else {
                                xRes to yRes
                            }
                            supportedResolutionsDpi.add("${xDpi}x${yDpi}dpi")
                        }
                        "copies-supported" -> {
                            if (tag == 0x33 && value.size == 8) {
                                val buf = ByteBuffer.wrap(value)
                                buf.int
                                maxCopies = buf.int
                            } else if (tag == 0x21 && value.size == 4) {
                                maxCopies = ByteBuffer.wrap(value).int
                            }
                        }
                        "printer-is-accepting-jobs" -> if (tag == 0x22 && value.isNotEmpty()) {
                            isAcceptingJobs = value[0].toInt() != 0
                        }
                        "printer-state" -> if ((tag == 0x23 || tag == 0x21) && value.size == 4) {
                            printerState = ByteBuffer.wrap(value).int
                        }
                        "printer-state-reasons" -> if (tag in setOf(0x44, 0x41, 0x42)) {
                            val reason = value.toString(Charsets.UTF_8).trim().lowercase()
                            if (reason.isNotBlank() && reason != "none") printerStateReasons.add(reason)
                        }
                        "printer-make-and-model" -> if (tag in setOf(0x41, 0x42)) {
                            makeAndModel = value.toString(Charsets.UTF_8).trim().takeIf { it.isNotBlank() }
                        }
                    }
                }
            }
            throw IllegalArgumentException("Missing end-of-attributes tag")
        } catch (e: PrintPipelineException) { throw e } catch (e: Exception) {
            throw PrintPipelineException("IPP_CAPABILITIES_MALFORMED", "CAPABILITIES", "Truncated or invalid IPP attribute response: ${e.message}", e)
        }
    }
}
