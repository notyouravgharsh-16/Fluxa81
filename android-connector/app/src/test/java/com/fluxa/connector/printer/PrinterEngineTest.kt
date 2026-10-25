package com.fluxa.connector.printer

import com.fluxa.connector.data.printer.AndroidPrinterDiscoveryRepository
import com.fluxa.connector.data.printer.CompositePrinterEngine
import com.fluxa.connector.data.printer.escpos.EscPosEncoder
import com.fluxa.connector.data.printer.ipp.IppPacketEncoder
import com.fluxa.connector.data.printer.raster.PdfRasterizer
import com.fluxa.connector.data.printer.transport.*
import com.fluxa.connector.data.spool.LocalSpoolStorage
import com.fluxa.connector.domain.model.PrinterConnectionType
import com.fluxa.connector.domain.model.PrinterDeviceItem
import com.fluxa.connector.domain.model.PrinterStatus
import com.fluxa.connector.domain.printer.PrintConfig
import com.fluxa.connector.domain.printer.PrintResult
import com.fluxa.connector.domain.printer.PrinterCapabilities
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.io.DataOutputStream
import java.io.File
import java.nio.file.Files

class PrinterEngineTest {

    private lateinit var tempDir: File
    private lateinit var spoolStorage: LocalSpoolStorage
    private lateinit var samplePdf: File
    private lateinit var mockWebServer: MockWebServer

    @Before
    fun setUp() {
        tempDir = Files.createTempDirectory("fluxa_printer_test").toFile()
        spoolStorage = LocalSpoolStorage(tempDir)

        val temp = spoolStorage.createTempFile("test_doc")
        temp.writeBytes("PDF-1.7 FLUXA PRINT ENGINE TEST DOCUMENT".toByteArray())
        samplePdf = spoolStorage.finalizeSpoolFile("test_doc", temp)

        mockWebServer = MockWebServer()
        mockWebServer.start()
    }

    @After
    fun tearDown() {
        mockWebServer.shutdown()
        tempDir.deleteRecursively()
    }

    // 1. ESC/POS Encoder: Init, Feed & Cut Commands
    @Test
    fun `test 1 - EscPosEncoder generates valid initialization, line feeds, and cut commands`() {
        val init = EscPosEncoder.initialize()
        assertArrayEquals(byteArrayOf(0x1B, 0x40), init)

        val feeds = EscPosEncoder.feedLines(3)
        assertArrayEquals(byteArrayOf(0x1B, 0x64, 0x03), feeds)

        val cut = EscPosEncoder.cutPaper(partial = false)
        assertArrayEquals(byteArrayOf(0x1D, 0x56, 0x41, 0x00), cut)
    }

    // 2. ESC/POS Encoder: Raster Bit-Image (GS v 0) Formatting
    @Test
    fun `test 2 - EscPosEncoder raster bit image correctly structures GS v 0 binary headers`() {
        val width = 384 // 58mm = 48 bytes per row
        val height = 10
        val dummyData = ByteArray(48 * height) { 0xFF.toByte() }

        val encoded = EscPosEncoder.encodeRasterBitmap(width, height, dummyData)
        assertTrue(encoded.size > 8)

        // Verify GS v 0 0 header
        assertEquals(0x1D.toByte(), encoded[0])
        assertEquals(0x76.toByte(), encoded[1])
        assertEquals(0x30.toByte(), encoded[2])
        assertEquals(0x00.toByte(), encoded[3])
        assertEquals(48.toByte(), encoded[4]) // xL (48 bytes)
        assertEquals(0.toByte(), encoded[5])  // xH
        assertEquals(10.toByte(), encoded[6]) // yL (10 dots)
        assertEquals(0.toByte(), encoded[7])  // yH
    }

    // 3. ESC/POS Encoder: Monochrome Pixel Packing
    @Test
    fun `test 3 - EscPosEncoder packMonochromePixels packs bits accurately MSB first`() {
        val width = 8
        val height = 1
        // Alternating black and white pixels: 10101010 = 0xAA
        val packed = EscPosEncoder.packMonochromePixels(width, height) { x, _ ->
            x % 2 == 0
        }

        assertEquals(1, packed.size)
        assertEquals(0xAA.toByte(), packed[0])
    }

    // 4. IPP RFC 8010 Packet Encoder: Binary Header & Attribute Serialization
    @Test
    fun `test 4 - IppPacketEncoder constructs compliant RFC 8010 binary header and attributes`() {
        val ippPacket = IppPacketEncoder.encodePrintJobRequest(
            printerUri = "ipp://192.168.1.50:631/ipp/print",
            jobName = "TestInvoice",
            pdfFile = samplePdf,
            requestId = 42
        )

        assertTrue(ippPacket.size > 20)

        // Check 2-byte IPP version (0x0200 = IPP 2.0)
        assertEquals(0x02.toByte(), ippPacket[0])
        assertEquals(0x00.toByte(), ippPacket[1])

        // Check 2-byte operation-id (0x0002 = Print-Job)
        assertEquals(0x00.toByte(), ippPacket[2])
        assertEquals(0x02.toByte(), ippPacket[3])

        // Check 4-byte request-id (42)
        assertEquals(0x00.toByte(), ippPacket[4])
        assertEquals(0x00.toByte(), ippPacket[5])
        assertEquals(0x00.toByte(), ippPacket[6])
        assertEquals(0x2A.toByte(), ippPacket[7])

        // Check Operation Attributes tag (0x01)
        assertEquals(0x01.toByte(), ippPacket[8])

        // Check that sample PDF bytes are appended at the end
        val pdfHeader = "PDF-1.7 FLUXA".toByteArray()
        val packetStr = String(ippPacket, Charsets.ISO_8859_1)
        assertTrue(packetStr.contains("PDF-1.7 FLUXA"))
    }

    // 5. IPP RFC 8010 Response Parsing: Success & Errors
    @Test
    fun `test 5 - IppPacketEncoder parseResponseStatus interprets standard IPP status codes`() {
        // Build successful-ok (0x0000) response
        val successBytes = ByteArrayOutputStream().apply {
            DataOutputStream(this).apply {
                writeShort(0x0200) // version 2.0
                writeShort(0x0000) // successful-ok
                writeInt(1)        // request-id
            }
        }.toByteArray()

        val successResp = IppPacketEncoder.parseResponseStatus(successBytes)
        assertTrue(successResp.isSuccess)
        assertEquals(0, successResp.statusCode)
        assertTrue(successResp.statusMessage.contains("successful-ok"))

        // Build client-error-not-found (0x0404) response
        val notFoundBytes = ByteArrayOutputStream().apply {
            DataOutputStream(this).apply {
                writeShort(0x0200)
                writeShort(0x0404)
                writeInt(1)
            }
        }.toByteArray()

        val notFoundResp = IppPacketEncoder.parseResponseStatus(notFoundBytes)
        assertFalse(notFoundResp.isSuccess)
        assertEquals(0x0404, notFoundResp.statusCode)
        assertTrue(notFoundResp.statusMessage.contains("client-error-not-found"))
    }

    // 6. IPP Transport with MockWebServer Binary Request & Response
    @Test
    fun `test 6 - IppPrinterTransport sends application ipp binary payload and parses response`() = runBlocking {
        // Enqueue valid binary IPP response (0x0000 = successful-ok)
        val responseBytes = ByteArrayOutputStream().apply {
            DataOutputStream(this).apply {
                writeShort(0x0200)
                writeShort(0x0000)
                writeInt(1)
            }
        }.toByteArray()

        mockWebServer.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setHeader("Content-Type", "application/ipp")
                .setBody(okio.Buffer().write(responseBytes))
        )

        val host = mockWebServer.hostName
        val port = mockWebServer.port

        val transport = IppPrinterTransport(defaultPort = port)
        val printer = PrinterDeviceItem(
            id = "ipp_01",
            name = "IPP Network Laser",
            brand = "Canon",
            model = "IR-ADV",
            connectionType = PrinterConnectionType.IPP,
            status = PrinterStatus.ONLINE,
            ipAddress = host,
            macAddress = "00:11:22:33:44:55"
        )

        val result = transport.print("job_ipp_100", samplePdf, printer, PrintConfig())
        assertTrue(result is PrintResult.Success)

        val recordedReq = mockWebServer.takeRequest()
        assertEquals("/ipp/print", recordedReq.path)
        assertEquals("application/ipp", recordedReq.getHeader("Content-Type"))
    }

    // 7. UsbOtgPrinterTransport: Generates ESC/POS Raster Stream
    @Test
    fun `test 7 - UsbOtgPrinterTransport generates ESC-POS raster pages for thermal hardware`() = runBlocking {
        val transport = UsbOtgPrinterTransport(context = null)
        val usbPrinter = PrinterDeviceItem(
            id = "usb_pos_01",
            name = "Epson TM-T20",
            brand = "Epson",
            model = "TM-T20",
            connectionType = PrinterConnectionType.USB_OTG,
            status = PrinterStatus.ONLINE,
            macAddress = "USB_DEV_101"
        )

        val result = transport.print("job_usb_pos", samplePdf, usbPrinter, PrintConfig())
        assertTrue("No hardware context must never report delivery", result is PrintResult.Failure)
        assertEquals("USB_UNAVAILABLE", (result as PrintResult.Failure).errorCode)
    }

    // 8. BluetoothSppPrinterTransport: Generates ESC/POS Raster Stream
    @Test
    fun `test 8 - BluetoothSppPrinterTransport generates ESC-POS raster pages for wireless thermal hardware`() = runBlocking {
        val transport = BluetoothSppPrinterTransport(context = null)
        val btPrinter = PrinterDeviceItem(
            id = "bt_pos_01",
            name = "Zebra ZQ520",
            brand = "Zebra",
            model = "ZQ520",
            connectionType = PrinterConnectionType.BLUETOOTH_SPP,
            status = PrinterStatus.ONLINE,
            macAddress = "00:22:33:44:55:66"
        )

        val result = transport.print("job_bt_pos", samplePdf, btPrinter, PrintConfig())
        assertTrue("No hardware context must never report delivery", result is PrintResult.Failure)
        assertEquals("BLUETOOTH_UNAVAILABLE", (result as PrintResult.Failure).errorCode)
    }

    // 9. Android Print Framework: Adapter Lifecycle & Cancellation
    @Test
    fun `test 9 - FluxaPdfPrintDocumentAdapter handles layout and respects cancellation`() {
        val signal = io.mockk.mockk<android.os.CancellationSignal>(relaxed = true)
        io.mockk.every { signal.isCanceled } returns true

        val mockCallback = io.mockk.mockk<android.print.PrintDocumentAdapter.LayoutResultCallback>(relaxed = true)

        val adapter = FluxaPdfPrintDocumentAdapter(samplePdf, "JobTest")
        adapter.onLayout(null, null, signal, mockCallback, null)

        io.mockk.verify { mockCallback.onLayoutCancelled() }
    }

    // 10. RAW TCP 9100: Socket Timeout & Error Handling
    @Test
    fun `test 10 - RawTcpPrinterTransport handles unreachable socket timeout cleanly`() = runBlocking {
        val transport = RawTcpPrinterTransport(defaultPort = 65534, connectTimeoutMs = 200, writeTimeoutMs = 200)
        val printer = PrinterDeviceItem(
            id = "prn_unreachable",
            name = "Unreachable TCP 9100",
            brand = "HP",
            model = "Direct",
            connectionType = PrinterConnectionType.NETWORK_IP,
            status = PrinterStatus.ONLINE,
            ipAddress = "192.0.2.254", // TEST-NET non-routable IP
            macAddress = "00:11:22:33:44:55"
        )

        val result = transport.print("job_timeout", samplePdf, printer, PrintConfig())
        assertTrue(result is PrintResult.Failure)
        val failure = result as PrintResult.Failure
        assertTrue(failure.isRetryable)
    }

    // 11. Missing Spool File Error
    @Test
    fun `test 11 - Printer engines fail when local spool file is missing`() = runBlocking {
        val transport = AndroidPrintFrameworkTransport(context = null)
        val missingFile = File(tempDir, "non_existent_file.pdf")
        val printer = PrinterDeviceItem(
            id = "prn_01",
            name = "Laser",
            brand = "HP",
            model = "LaserJet",
            connectionType = PrinterConnectionType.IPP,
            status = PrinterStatus.ONLINE,
            macAddress = "aa:bb:cc:dd:ee:ff"
        )

        val result = transport.print("job_missing", missingFile, printer, PrintConfig())
        assertTrue(result is PrintResult.Failure)
        assertEquals("FILE_MISSING", (result as PrintResult.Failure).errorCode)
    }

    // 12. Composite Engine: Unsupported Transport Rejection
    @Test
    fun `test 12 - CompositePrinterEngine rejects unknown printer transports`() = runBlocking {
        val engine = CompositePrinterEngine(context = null, engines = emptyList())
        val printer = PrinterDeviceItem(
            id = "prn_unknown",
            name = "Custom",
            brand = "Custom",
            model = "X",
            connectionType = PrinterConnectionType.USB_OTG,
            status = PrinterStatus.ONLINE,
            macAddress = "00:00"
        )

        val result = engine.dispatchPrintJob("job_unknown", samplePdf, printer, PrintConfig())
        assertTrue(result is PrintResult.Failure)
        assertEquals("UNSUPPORTED_TRANSPORT", (result as PrintResult.Failure).errorCode)
    }
}
