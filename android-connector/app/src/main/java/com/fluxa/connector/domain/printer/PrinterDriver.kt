package com.fluxa.connector.domain.printer

import com.fluxa.connector.domain.model.PrinterConnectionType
import com.fluxa.connector.domain.model.PrinterDeviceItem

/** A protocol/driver is independent of USB, RFCOMM or a network socket. */
enum class PrinterProtocol(val label: String) {
    AUTO("Discover capabilities"), IPP("IPP document printer"), RAW_PDF("Direct PDF (confirmed by operator)"),
    ESC_POS("ESC/POS thermal (confirmed by operator)"), PRINT_SERVICE("Android/manufacturer print service")
}

data class DriverPlan(val protocol: PrinterProtocol, val outputMimeType: String, val convert: Boolean)

object PrinterDriver {
    fun configuredCapabilities(printer: PrinterDeviceItem): PrinterCapabilities {
        val protocol = when {
            printer.protocol != PrinterProtocol.AUTO -> printer.protocol
            printer.connectionType == PrinterConnectionType.IPP -> PrinterProtocol.IPP // legacy saved device
            printer.connectionType == PrinterConnectionType.NETWORK_IP && "application/pdf" in printer.documentFormats -> PrinterProtocol.RAW_PDF
            else -> PrinterProtocol.AUTO
        }
        val formats = when (protocol) {
            PrinterProtocol.RAW_PDF -> setOf("application/pdf")
            PrinterProtocol.ESC_POS -> setOf("application/vnd.fluxa.escpos")
            else -> printer.documentFormats
        }
        return PrinterCapabilities(protocol = protocol, documentFormats = formats)
    }

    fun plan(printer: PrinterDeviceItem, capabilities: PrinterCapabilities, source: DocumentFormat, config: PrintConfig): DriverPlan {
        if (config.copies !in 1..99) throw PrintPipelineException("INVALID_COPIES", "DRIVER", "Copies must be between 1 and 99.")
        if (capabilities.protocol == PrinterProtocol.PRINT_SERVICE) throw PrintPipelineException(
            "AUTOMATIC_PRINT_UNAVAILABLE", "DRIVER", "Android Print Framework requires user confirmation. No documented unattended manufacturer SDK is installed; the system dialog will not be opened.")
        if (capabilities.protocol == PrinterProtocol.AUTO) throw PrintPipelineException(
            "PRINTER_DRIVER_REQUIRED", "CAPABILITIES", "No supported printer language was advertised. Configure a confirmed Direct PDF or ESC/POS profile in Devices. USB/Bluetooth connectivity alone does not identify a driver.")
        if (capabilities.protocol == PrinterProtocol.IPP && printer.connectionType !in listOf(PrinterConnectionType.IPP, PrinterConnectionType.NETWORK_IP)) {
            throw PrintPipelineException("PROTOCOL_TRANSPORT_UNSUPPORTED", "DRIVER", "This IPP driver requires a LAN/Wi-Fi endpoint; IPP-over-USB is not implemented.")
        }
        if (capabilities.protocol != PrinterProtocol.IPP && printer.connectionType == PrinterConnectionType.IPP) {
            throw PrintPipelineException("PROTOCOL_TRANSPORT_UNSUPPORTED", "DRIVER", "The selected endpoint is IPP, not a raw byte stream. Select the IPP driver or configure a separate raw endpoint.")
        }
        if (capabilities.protocol != PrinterProtocol.IPP && config.duplex) throw PrintPipelineException(
            "PRINT_OPTION_UNSUPPORTED", "DRIVER", "This raw driver cannot control duplex. Disable duplex or use a compatible IPP driver.")
        if (capabilities.protocol == PrinterProtocol.ESC_POS) {
            if (config.color) throw PrintPipelineException("PRINT_OPTION_UNSUPPORTED", "DRIVER", "ESC/POS raster output is monochrome; disable color for this thermal printer.")
            if (printer.rasterWidthDots !in setOf(384, 576)) throw PrintPipelineException("INVALID_RASTER_WIDTH", "DRIVER", "Select a 384-dot or 576-dot thermal profile.")
            return DriverPlan(PrinterProtocol.ESC_POS, "application/vnd.fluxa.escpos", true)
        }
        if (source.mimeType in capabilities.documentFormats) return DriverPlan(capabilities.protocol, source.mimeType, false)
        if (source != DocumentFormat.PDF && "application/pdf" in capabilities.documentFormats) {
            return DriverPlan(capabilities.protocol, "application/pdf", true)
        }
        throw PrintPipelineException("PRINTER_DOCUMENT_FORMAT_UNSUPPORTED", "CAPABILITIES",
            "Printer accepts ${capabilities.documentFormats.sorted().joinToString().ifBlank { "no advertised formats" }}; no installed automatic driver converts ${source.mimeType} to those formats. PCL/PostScript/PWG/URF-only devices require an additional driver.")
    }
}
