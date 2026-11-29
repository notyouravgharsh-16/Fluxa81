package com.fluxa.connector.printer

import com.fluxa.connector.data.printer.CompositePrinterEngine
import com.fluxa.connector.data.printer.transport.AndroidPrintFrameworkTransport
import com.fluxa.connector.domain.model.PrinterConnectionType
import com.fluxa.connector.domain.model.PrinterDeviceItem
import com.fluxa.connector.domain.model.PrinterStatus
import com.fluxa.connector.domain.printer.DocumentFormat
import com.fluxa.connector.domain.printer.PrintConfig
import com.fluxa.connector.domain.printer.PrintResult
import com.fluxa.connector.domain.printer.PrinterCapabilities
import com.fluxa.connector.domain.printer.PrinterDriver
import com.fluxa.connector.domain.printer.PrinterEngine
import com.fluxa.connector.domain.printer.PrinterProtocol
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files

class SystemPrintFallbackTest {

    @Test
    fun `PrinterDriver allows PRINT_SERVICE for PDF and image inputs with color and duplex`() {
        val printer = PrinterDeviceItem(
            id = "usb_1",
            name = "USB Printer",
            brand = "HP",
            model = "DeskJet",
            connectionType = PrinterConnectionType.USB_OTG,
            status = PrinterStatus.ONLINE,
            macAddress = "/dev/bus/usb/001/002",
            protocol = PrinterProtocol.PRINT_SERVICE
        )
        val caps = PrinterDriver.configuredCapabilities(printer)
        val config = PrintConfig(copies = 2, color = true, duplex = true)

        val pdfPlan = PrinterDriver.plan(printer, caps, DocumentFormat.PDF, config)
        assertEquals(PrinterProtocol.PRINT_SERVICE, pdfPlan.protocol)
        assertEquals("application/pdf", pdfPlan.outputMimeType)
        assertFalse(pdfPlan.convert)

        val pngPlan = PrinterDriver.plan(printer, caps, DocumentFormat.PNG, config)
        assertEquals(PrinterProtocol.PRINT_SERVICE, pngPlan.protocol)
        assertEquals("application/pdf", pngPlan.outputMimeType)
        assertTrue(pngPlan.convert)
    }

    @Test
    fun `CompositePrinterEngine catches OutOfMemoryError and returns Failure instead of crashing`() = runBlocking {
        val file = Files.createTempFile("oom", ".pdf").toFile()
        file.writeBytes("%PDF-1.7\ntest".toByteArray())
        val oomEngine = object : PrinterEngine {
            override val transportType = PrinterConnectionType.NETWORK_IP
            override suspend fun canHandle(printer: PrinterDeviceItem) = true
            override suspend fun checkStatus(printer: PrinterDeviceItem) = PrinterStatus.ONLINE
            override suspend fun discoverCapabilities(printer: PrinterDeviceItem) =
                PrinterCapabilities(PrinterProtocol.RAW_PDF, setOf("application/pdf"))
            override suspend fun print(
                jobId: String,
                spoolFile: File,
                printer: PrinterDeviceItem,
                config: PrintConfig,
                onProgress: (Int, Int, Float) -> Unit
            ): PrintResult {
                throw OutOfMemoryError("Simulated OOM during rasterization")
            }
        }
        try {
            val engine = CompositePrinterEngine(
                fallbackToSystemPrintOnRawUsbFailure = { false },
                engines = listOf(oomEngine)
            )
            val printer = PrinterDeviceItem(
                id = "net_1",
                name = "TCP Printer",
                brand = "Test",
                model = "Raw",
                connectionType = PrinterConnectionType.NETWORK_IP,
                status = PrinterStatus.ONLINE,
                ipAddress = "127.0.0.1",
                macAddress = "127.0.0.1",
                protocol = PrinterProtocol.RAW_PDF
            )
            val result = engine.dispatchPrintJob("job_oom", file, printer, PrintConfig())
            assertTrue(result is PrintResult.Failure)
            assertEquals("TRANSFER_MEMORY_LIMIT", (result as PrintResult.Failure).errorCode)
        } finally {
            file.delete()
        }
    }

    @Test
    fun `CompositePrinterEngine falls back to AndroidPrintFrameworkTransport when raw USB fails`() = runBlocking {
        val file = Files.createTempFile("usb_fallback", ".pdf").toFile()
        file.writeBytes("%PDF-1.7\ntest".toByteArray())
        var rawCalls = 0
        val failingRawUsb = object : PrinterEngine {
            override val transportType = PrinterConnectionType.USB_OTG
            override suspend fun canHandle(printer: PrinterDeviceItem) =
                printer.connectionType == PrinterConnectionType.USB_OTG
            override suspend fun checkStatus(printer: PrinterDeviceItem) = PrinterStatus.ONLINE
            override suspend fun discoverCapabilities(printer: PrinterDeviceItem) =
                PrinterCapabilities(PrinterProtocol.RAW_PDF, setOf("application/pdf"))
            override suspend fun print(
                jobId: String,
                spoolFile: File,
                printer: PrinterDeviceItem,
                config: PrintConfig,
                onProgress: (Int, Int, Float) -> Unit
            ): PrintResult {
                rawCalls++
                return PrintResult.Failure(
                    jobId = jobId,
                    errorCode = "NO_BULK_ENDPOINT",
                    message = "No USB Bulk OUT endpoint found",
                    transport = PrinterConnectionType.USB_OTG
                )
            }
        }

        try {
            val engine = CompositePrinterEngine(
                fallbackToSystemPrintOnRawUsbFailure = { true },
                engines = listOf(failingRawUsb, AndroidPrintFrameworkTransport())
            )
            val usbPrinter = PrinterDeviceItem(
                id = "usb_1",
                name = "HP USB DeskJet",
                brand = "HP",
                model = "DeskJet",
                connectionType = PrinterConnectionType.USB_OTG,
                status = PrinterStatus.ONLINE,
                macAddress = "/dev/bus/usb/001/002",
                protocol = PrinterProtocol.RAW_PDF
            )

            val result = engine.dispatchPrintJob("job_fb", file, usbPrinter, PrintConfig())
            assertEquals(1, rawCalls)
            assertTrue(result is PrintResult.Failure)
            assertEquals("PRINT_UI_FOREGROUND_REQUIRED", (result as PrintResult.Failure).errorCode)
        } finally {
            file.delete()
        }
    }

    @Test
    fun `CompositePrinterEngine routes directly to AndroidPrintFrameworkTransport when forced`() = runBlocking {
        val file = Files.createTempFile("usb_forced", ".pdf").toFile()
        file.writeBytes("%PDF-1.7\ntest".toByteArray())
        var rawCalls = 0
        val rawUsb = object : PrinterEngine {
            override val transportType = PrinterConnectionType.USB_OTG
            override suspend fun canHandle(printer: PrinterDeviceItem) = true
            override suspend fun checkStatus(printer: PrinterDeviceItem) = PrinterStatus.ONLINE
            override suspend fun print(
                jobId: String,
                spoolFile: File,
                printer: PrinterDeviceItem,
                config: PrintConfig,
                onProgress: (Int, Int, Float) -> Unit
            ): PrintResult {
                rawCalls++
                return PrintResult.Success(jobId, 1, PrinterConnectionType.USB_OTG, spoolFile.length())
            }
        }
        try {
            val engine = CompositePrinterEngine(
                forceSystemPrintService = { true },
                engines = listOf(rawUsb, AndroidPrintFrameworkTransport())
            )
            val usbPrinter = PrinterDeviceItem(
                id = "usb_1",
                name = "USB POS",
                brand = "Epson",
                model = "TM-T20",
                connectionType = PrinterConnectionType.USB_OTG,
                status = PrinterStatus.ONLINE,
                macAddress = "/dev/bus/usb/001/002",
                protocol = PrinterProtocol.ESC_POS
            )
            val result = engine.dispatchPrintJob("job_forced", file, usbPrinter, PrintConfig())
            assertEquals(0, rawCalls)
            assertTrue(result is PrintResult.Failure)
            assertEquals("PRINT_UI_FOREGROUND_REQUIRED", (result as PrintResult.Failure).errorCode)
        } finally {
            file.delete()
        }
    }
}
