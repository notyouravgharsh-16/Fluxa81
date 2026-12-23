package com.fluxa.connector.printer

import com.fluxa.connector.data.printer.BluetoothPrinterFilter
import com.fluxa.connector.data.printer.ipp.IppCapabilities
import com.fluxa.connector.data.printer.ipp.IppPacketEncoder
import com.fluxa.connector.data.printer.raster.DocumentRenderer
import com.fluxa.connector.data.printer.transport.IppPrinterTransport
import com.fluxa.connector.domain.model.PrinterConnectionType
import com.fluxa.connector.domain.model.PrinterDeviceItem
import com.fluxa.connector.domain.model.PrinterReadinessState
import com.fluxa.connector.domain.model.PrinterStatus
import com.fluxa.connector.domain.printer.DocumentFormat
import com.fluxa.connector.domain.printer.PrintConfig
import com.fluxa.connector.domain.printer.PrintPipelineException
import com.fluxa.connector.domain.printer.PrintResult
import com.fluxa.connector.domain.printer.PrinterCapabilities
import com.fluxa.connector.domain.printer.PrinterDriver
import com.fluxa.connector.domain.printer.PrinterProtocol
import com.fluxa.connector.domain.printer.PrinterSelectionOutcome
import com.fluxa.connector.domain.printer.selectTargetPrinter
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okio.Buffer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.io.DataOutputStream
import java.io.File
import java.nio.file.Files

class PhaseBPrinterProtocolAndDiscoveryTest {

    private lateinit var server: MockWebServer
    private lateinit var samplePdf: File

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
        samplePdf = Files.createTempFile("phase_b_ipp", ".pdf").toFile()
        samplePdf.writeBytes("%PDF-1.7\nFixture".toByteArray())
        IppPrinterTransport.clearResolvedPathCache()
    }

    @After
    fun tearDown() {
        server.shutdown()
        samplePdf.delete()
        IppPrinterTransport.clearResolvedPathCache()
    }

    @Test
    fun `BluetoothPrinterFilter rejects BLE-only devices while keeping Classic SPP printers`() {
        val blePrinterNamed = BluetoothPrinterFilter.isEligibleBluetoothDevice(
            majorDeviceClass = BluetoothPrinterFilter.MAJOR_IMAGING,
            deviceName = "Epson BLE Label",
            uuidStrings = listOf(BluetoothPrinterFilter.SPP_UUID_STRING),
            hasRenderService = true,
            deviceType = BluetoothPrinterFilter.TYPE_LE
        )
        assertFalse("BLE-only device must be rejected even if keyword or service matches", blePrinterNamed)

        val classicPrinter = BluetoothPrinterFilter.isEligibleBluetoothDevice(
            majorDeviceClass = BluetoothPrinterFilter.MAJOR_IMAGING,
            deviceName = "Epson TM-P20",
            uuidStrings = listOf(BluetoothPrinterFilter.SPP_UUID_STRING),
            hasRenderService = true,
            deviceType = BluetoothPrinterFilter.TYPE_CLASSIC
        )
        assertTrue("Classic IMAGING printer must be accepted", classicPrinter)
    }

    @Test
    fun `selectTargetPrinter matches exact identity refuses reroute and guards ambiguity`() {
        val prnA = PrinterDeviceItem(
            id = "p1", name = "Canon Office", brand = "Canon", model = "iR",
            connectionType = PrinterConnectionType.IPP, status = PrinterStatus.OFFLINE,
            ipAddress = "192.168.1.10", macAddress = "AA:BB:CC:00:00:01",
            protocol = PrinterProtocol.IPP, readinessState = PrinterReadinessState.OFFLINE
        )
        val prnB = PrinterDeviceItem(
            id = "p2", name = "HP LaserJet", brand = "HP", model = "M404",
            connectionType = PrinterConnectionType.IPP, status = PrinterStatus.ONLINE,
            ipAddress = "192.168.1.11", macAddress = "AA:BB:CC:00:00:02",
            protocol = PrinterProtocol.IPP, readinessState = PrinterReadinessState.READY
        )
        val prnC = prnB.copy(id = "p3", name = "Brother HL", macAddress = "AA:BB:CC:00:00:03")

        val offlineExplicit = selectTargetPrinter(targetPrinterId = "p1", printers = listOf(prnA, prnB))
        assertTrue(offlineExplicit is PrinterSelectionOutcome.Unavailable)
        assertEquals("PRINTER_OFFLINE", (offlineExplicit as PrinterSelectionOutcome.Unavailable).errorCode)

        val ambiguousUnassigned = selectTargetPrinter(printers = listOf(prnB, prnC))
        assertTrue(ambiguousUnassigned is PrinterSelectionOutcome.Unavailable)
        assertEquals("PRINTER_AMBIGUOUS", (ambiguousUnassigned as PrinterSelectionOutcome.Unavailable).errorCode)

        val rawAuto = prnB.copy(protocol = PrinterProtocol.AUTO, readinessState = PrinterReadinessState.DRIVER_REQUIRED)
        val driverReq = selectTargetPrinter(targetPrinterId = rawAuto.id, printers = listOf(rawAuto))
        assertTrue(driverReq is PrinterSelectionOutcome.Unavailable)
        assertEquals("PRINTER_DRIVER_REQUIRED", (driverReq as PrinterSelectionOutcome.Unavailable).errorCode)

        val selectedByIp = selectTargetPrinter(targetIpAddress = "192.168.1.11", printers = listOf(prnA, prnB))
        assertEquals("p2", (selectedByIp as PrinterSelectionOutcome.Selected).printer.id)
    }

    @Test
    fun `IppCapabilities parses extended capabilities and PrinterDriver validates options`() {
        val bytes = ByteArrayOutputStream().apply {
            DataOutputStream(this).use { out ->
                out.writeShort(0x0200); out.writeShort(0x0000); out.writeInt(1)
                out.writeByte(4) // printer-attributes-tag
                fun str(tag: Int, name: String, value: String) {
                    out.writeByte(tag)
                    val nb = name.toByteArray(); out.writeShort(nb.size); out.write(nb)
                    val vb = value.toByteArray(); out.writeShort(vb.size); out.write(vb)
                }
                fun bool(name: String, v: Boolean) {
                    out.writeByte(0x22)
                    val nb = name.toByteArray(); out.writeShort(nb.size); out.write(nb)
                    out.writeShort(1); out.writeByte(if (v) 1 else 0)
                }
                fun intAttr(tag: Int, name: String, v: Int) {
                    out.writeByte(tag)
                    val nb = name.toByteArray(); out.writeShort(nb.size); out.write(nb)
                    out.writeShort(4); out.writeInt(v)
                }
                str(0x49, "document-format-supported", "application/pdf")
                bool("color-supported", false)
                str(0x44, "sides-supported", "one-sided")
                str(0x44, "media-supported", "iso_a4_210x297mm")
                bool("printer-is-accepting-jobs", true)
                intAttr(0x23, "printer-state", 3)
                str(0x41, "printer-make-and-model", "Brother HL-L2350DW")
                out.writeByte(3)
            }
        }.toByteArray()

        val caps = IppCapabilities.parse(bytes)
        assertEquals(false, caps.colorSupported)
        assertEquals(false, caps.duplexSupported)
        assertEquals("Brother HL-L2350DW", caps.makeAndModel)
        assertTrue("iso_a4_210x297mm" in caps.supportedMedia)

        val printer = PrinterDeviceItem("p", "Brother", "Brother", "HL", PrinterConnectionType.IPP, PrinterStatus.ONLINE, "127.0.0.1", "mac", protocol = PrinterProtocol.IPP)
        try {
            PrinterDriver.plan(printer, caps, DocumentFormat.PDF, PrintConfig(duplex = true))
            fail("Expected PRINT_OPTION_UNSUPPORTED when duplex requested on simplex printer")
        } catch (e: PrintPipelineException) {
            assertEquals("PRINT_OPTION_UNSUPPORTED", e.code)
        }

        // Default simplex B&W plan succeeds cleanly and packet omits unsupported attributes
        val validPlan = PrinterDriver.plan(printer, caps, DocumentFormat.PDF, PrintConfig())
        assertEquals("application/pdf", validPlan.outputMimeType)

        val packet = IppPacketEncoder.encodePrintJobRequest(
            printerUri = "ipp://127.0.0.1:631/ipp/print",
            jobName = "Doc",
            pdfFile = samplePdf,
            config = PrintConfig(),
            capabilities = caps
        )
        val packetStr = String(packet, Charsets.ISO_8859_1)
        assertFalse("Unsupported print-color-mode should not be emitted", packetStr.contains("print-color-mode"))
        assertFalse("Plain simplex default must not force fidelity flag", packetStr.contains("ipp-attribute-fidelity"))
    }

    @Test
    fun `IppPrinterTransport polls Get-Job-Attributes for physical completion and detects aborted jobs`() = runBlocking {
        fun ippJobResponse(status: Int, reqId: Int, jobId: Int, jobState: Int, impressions: Int? = null): MockResponse {
            val bytes = ByteArrayOutputStream().apply {
                DataOutputStream(this).use { out ->
                    out.writeShort(0x0200); out.writeShort(status); out.writeInt(reqId)
                    out.writeByte(2) // job-attributes
                    fun writeIntAttr(name: String, tag: Int, value: Int) {
                        out.writeByte(tag)
                        val nb = name.toByteArray(); out.writeShort(nb.size); out.write(nb)
                        out.writeShort(4); out.writeInt(value)
                    }
                    writeIntAttr("job-id", 0x21, jobId)
                    writeIntAttr("job-state", 0x23, jobState)
                    if (impressions != null) writeIntAttr("job-impressions-completed", 0x21, impressions)
                    out.writeByte(3)
                }
            }.toByteArray()
            return MockResponse().setResponseCode(200).setHeader("Content-Type", "application/ipp")
                .setBody(Buffer().write(bytes))
        }

        server.enqueue(ippJobResponse(0x0000, 1, jobId = 77, jobState = 5)) // Print-Job -> processing
        server.enqueue(ippJobResponse(0x0000, 100, jobId = 77, jobState = 9, impressions = 3)) // Get-Job-Attributes -> completed

        val printer = PrinterDeviceItem("p_ipp", "Office", "HP", "Laser", PrinterConnectionType.IPP, PrinterStatus.ONLINE, server.hostName, "mac", port = server.port)
        val result = IppPrinterTransport(server.port).print("j_1", samplePdf, printer, PrintConfig())
        assertTrue(result is PrintResult.Success)
        val success = result as PrintResult.Success
        assertTrue(success.physicalCompletionConfirmed)
        assertEquals(3, success.pagesPrinted)
        assertEquals("77", success.spoolerJobId)

        // Second scenario: aborted after queue acceptance
        server.enqueue(ippJobResponse(0x0000, 1, jobId = 78, jobState = 5))
        server.enqueue(ippJobResponse(0x0000, 100, jobId = 78, jobState = 8)) // aborted
        val aborted = IppPrinterTransport(server.port).print("j_2", samplePdf, printer, PrintConfig())
        assertTrue(aborted is PrintResult.Failure)
        assertEquals("IPP_JOB_ABORTED", (aborted as PrintResult.Failure).errorCode)
        assertFalse(aborted.deliveryUncertain)
    }

    @Test
    fun `DocumentRenderer parses little and big endian JPEG EXIF orientation and page ranges`() {
        fun buildMinimalExifJpeg(orientation: Int, littleEndian: Boolean): ByteArray {
            val tiff = ByteArrayOutputStream().apply {
                DataOutputStream(this).use { out ->
                    fun s16(v: Int) = if (littleEndian) {
                        out.writeByte(v and 0xFF); out.writeByte((v shr 8) and 0xFF)
                    } else out.writeShort(v)
                    fun s32(v: Int) = if (littleEndian) {
                        out.writeByte(v and 0xFF); out.writeByte((v shr 8) and 0xFF)
                        out.writeByte((v shr 16) and 0xFF); out.writeByte((v shr 24) and 0xFF)
                    } else out.writeInt(v)

                    out.writeBytes(if (littleEndian) "II" else "MM")
                    s16(42)
                    s32(8) // IFD0 starts right after 8-byte header
                    s16(1) // 1 entry
                    s16(0x0112) // Orientation tag
                    s16(3) // SHORT
                    s32(1) // count
                    s16(orientation)
                    s16(0) // padding
                }
            }.toByteArray()

            val segLen = 2 + 6 + tiff.size
            return ByteArrayOutputStream().apply {
                write(byteArrayOf(0xFF.toByte(), 0xD8.toByte())) // SOI
                write(byteArrayOf(0xFF.toByte(), 0xE1.toByte())) // APP1
                write((segLen shr 8) and 0xFF)
                write(segLen and 0xFF)
                write("Exif\u0000\u0000".toByteArray())
                write(tiff)
                write(byteArrayOf(0xFF.toByte(), 0xD9.toByte())) // EOI
            }.toByteArray()
        }

        assertEquals(6, DocumentRenderer.readJpegExifOrientation(buildMinimalExifJpeg(6, littleEndian = true)))
        assertEquals(8, DocumentRenderer.readJpegExifOrientation(buildMinimalExifJpeg(8, littleEndian = false)))
        assertEquals(1, DocumentRenderer.readJpegExifOrientation("%PDF-1.7".toByteArray()))

        assertEquals(listOf(0, 1, 2, 4), DocumentRenderer.parsePageRange("1-3, 5", totalPages = 6))
        try {
            DocumentRenderer.parsePageRange("1-9", totalPages = 4)
            fail("Out of range pages must fail validation")
        } catch (e: PrintPipelineException) {
            assertEquals("INVALID_PAGE_RANGE", e.code)
        }
    }
}
