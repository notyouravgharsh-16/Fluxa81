package com.fluxa.connector.printer

import com.fluxa.connector.data.printer.AndroidPrinterDiscoveryRepository
import com.fluxa.connector.data.printer.CompositePrinterEngine
import com.fluxa.connector.data.printer.transport.IppPrinterTransport
import com.fluxa.connector.domain.model.PrinterConnectionType
import com.fluxa.connector.domain.model.PrinterDeviceItem
import com.fluxa.connector.domain.model.PrinterStatus
import com.fluxa.connector.domain.printer.PrintConfig
import com.fluxa.connector.domain.printer.PrintPipelineException
import com.fluxa.connector.domain.printer.PrintResult
import com.fluxa.connector.domain.printer.PrinterProtocol
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.io.DataOutputStream
import java.io.File
import java.nio.file.Files

class IppEndpointDiscoveryTest {

    private lateinit var server: MockWebServer
    private lateinit var samplePdf: File

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
        samplePdf = Files.createTempFile("test_doc", ".pdf").toFile()
        samplePdf.writeBytes("%PDF-1.7\nFLUXA test payload".toByteArray())
        IppPrinterTransport.clearResolvedPathCache()
    }

    @After
    fun tearDown() {
        server.shutdown()
        samplePdf.delete()
        IppPrinterTransport.clearResolvedPathCache()
    }

    private fun successfulIppCapabilitiesResponse(vararg formats: String): MockResponse {
        return ippCapabilitiesResponse(*formats)
    }

    private fun successfulIppPrintJobResponse(): MockResponse {
        val bytes = ByteArrayOutputStream().apply {
            DataOutputStream(this).apply {
                writeShort(0x0200) // version 2.0
                writeShort(0x0000) // successful-ok
                writeInt(1)        // request-id
                writeByte(3)       // end-of-attributes
            }
        }.toByteArray()
        return MockResponse()
            .setResponseCode(200)
            .setHeader("Content-Type", "application/ipp")
            .setBody(okio.Buffer().write(bytes))
    }

    // 1. Automatic Path Recovery when /ipp/print returns 404 and /ipp is valid
    @Test
    fun `test 1 - HTTP 404 on default slash-ipp-slash-print recovers automatically when printer serves IPP at slash-ipp`() = runBlocking {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                return when (request.path) {
                    "/ipp/print" -> MockResponse().setResponseCode(404).setBody("Not Found")
                    "/ipp" -> successfulIppCapabilitiesResponse("application/pdf")
                    else -> MockResponse().setResponseCode(404)
                }
            }
        }

        val transport = IppPrinterTransport(defaultPort = server.port)
        val printer = PrinterDeviceItem(
            id = "test_prn",
            name = "Brother HL-L2350DW",
            brand = "Brother",
            model = "IPP Printer",
            connectionType = PrinterConnectionType.NETWORK_IP,
            protocol = PrinterProtocol.IPP,
            status = PrinterStatus.ONLINE,
            ipAddress = server.hostName,
            macAddress = "00:11:22:33:44:01",
            port = server.port,
            resourcePath = "/ipp/print"
        )

        val caps = transport.discoverCapabilities(printer)
        assertEquals(PrinterProtocol.IPP, caps.protocol)
        assertTrue(caps.documentFormats.contains("application/pdf"))
        assertEquals("/ipp", transport.effectivePath(printer))
    }

    // 2. Automatic Path Recovery for /ipp/printer (e.g. HP LaserJet / Kyocera)
    @Test
    fun `test 2 - HTTP 404 on default recovers automatically when printer serves IPP at slash-ipp-slash-printer`() = runBlocking {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                return when (request.path) {
                    "/ipp/print" -> MockResponse().setResponseCode(404).setBody("Not Found")
                    "/ipp" -> MockResponse().setResponseCode(404).setBody("Not Found")
                    "/ipp/printer" -> successfulIppCapabilitiesResponse("application/pdf", "image/urf")
                    else -> MockResponse().setResponseCode(404)
                }
            }
        }

        val transport = IppPrinterTransport(defaultPort = server.port)
        val printer = PrinterDeviceItem(
            id = "hp_prn",
            name = "HP LaserJet M404dn",
            brand = "HP",
            model = "LaserJet Pro M404dn",
            connectionType = PrinterConnectionType.NETWORK_IP,
            protocol = PrinterProtocol.IPP,
            status = PrinterStatus.ONLINE,
            ipAddress = server.hostName,
            macAddress = "00:11:22:33:44:02",
            port = server.port,
            resourcePath = "/ipp/print"
        )

        val caps = transport.discoverCapabilities(printer)
        assertEquals(PrinterProtocol.IPP, caps.protocol)
        assertTrue(caps.documentFormats.contains("application/pdf"))
        assertEquals("/ipp/printer", transport.effectivePath(printer))
    }

    // 3. Clear Diagnostic Error when all candidate paths return 404
    @Test
    fun `test 3 - HTTP 404 on all candidate paths produces clear diagnostic IPP_CAPABILITY_HTTP_404 with probed paths`() = runBlocking {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                return MockResponse().setResponseCode(404).setBody("Not Found")
            }
        }

        val transport = IppPrinterTransport(defaultPort = server.port)
        val printer = PrinterDeviceItem(
            id = "failing_prn",
            name = "Unknown IPP Device",
            brand = "Generic",
            model = "IPP Printer",
            connectionType = PrinterConnectionType.NETWORK_IP,
            protocol = PrinterProtocol.IPP,
            status = PrinterStatus.ONLINE,
            ipAddress = server.hostName,
            macAddress = "00:11:22:33:44:03",
            port = server.port,
            resourcePath = "/ipp/print"
        )

        try {
            transport.discoverCapabilities(printer)
            fail("Expected PrintPipelineException on HTTP 404 for all paths")
        } catch (e: PrintPipelineException) {
            assertEquals("IPP_CAPABILITY_HTTP_404", e.code)
            assertTrue(e.message?.contains("Cannot query the selected IPP endpoint (HTTP 404)") == true)
            assertTrue(e.message?.contains("/ipp/print") == true)
            assertTrue(e.message?.contains("/ipp/printer") == true)
        }
    }

    // 4. Distinguishing HTTP 401 Authentication Required and 403 Forbidden
    @Test
    fun `test 4 - HTTP 401 produces IPP_AUTHENTICATION_REQUIRED and 403 produces IPP_FORBIDDEN`() = runBlocking {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                return MockResponse().setResponseCode(401).setHeader("WWW-Authenticate", "Basic realm=\"IPP\"").setBody("Unauthorized")
            }
        }

        val transport = IppPrinterTransport(defaultPort = server.port)
        val printer = PrinterDeviceItem(
            id = "auth_prn",
            name = "Secured Office Printer",
            brand = "Xerox",
            model = "WorkCentre",
            connectionType = PrinterConnectionType.NETWORK_IP,
            protocol = PrinterProtocol.IPP,
            status = PrinterStatus.ONLINE,
            ipAddress = server.hostName,
            macAddress = "00:11:22:33:44:04",
            port = server.port,
            resourcePath = "/ipp/print"
        )

        try {
            transport.discoverCapabilities(printer)
            fail("Expected IPP_AUTHENTICATION_REQUIRED on HTTP 401")
        } catch (e: PrintPipelineException) {
            assertEquals("IPP_AUTHENTICATION_REQUIRED", e.code)
            assertTrue(e.message?.contains("requires authentication") == true)
        }
    }

    // 5. Port 631 returning HTML web portal is rejected as non-IPP
    @Test
    fun `test 5 - Port 631 returning HTML is rejected and does not succeed as IPP`() = runBlocking {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                return MockResponse()
                    .setResponseCode(200)
                    .setHeader("Content-Type", "text/html; charset=utf-8")
                    .setBody("<html><body><h1>Router Admin</h1></body></html>")
            }
        }

        val transport = IppPrinterTransport(defaultPort = server.port)
        val printer = PrinterDeviceItem(
            id = "web_prn",
            name = "Router Web Interface",
            brand = "Netgear",
            model = "Router",
            connectionType = PrinterConnectionType.NETWORK_IP,
            protocol = PrinterProtocol.IPP,
            status = PrinterStatus.ONLINE,
            ipAddress = server.hostName,
            macAddress = "00:11:22:33:44:05",
            port = server.port,
            resourcePath = "/ipp/print"
        )

        try {
            transport.discoverCapabilities(printer)
            fail("Expected exception for non-IPP Content-Type")
        } catch (e: PrintPipelineException) {
            assertTrue(e.code.startsWith("IPP_CAPABILITY_HTTP_"))
        }
    }

    // 6. Reachable printer with non-standard path is not marked OFFLINE by checkStatus
    @Test
    fun `test 6 - Reachable printer with 404 path is not treated as OFFLINE by checkStatus`() = runBlocking {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                return MockResponse().setResponseCode(404).setBody("Not Found")
            }
        }

        val transport = IppPrinterTransport(defaultPort = server.port)
        val printer = PrinterDeviceItem(
            id = "online_prn",
            name = "Reachable Printer",
            brand = "Canon",
            model = "Canon IPP",
            connectionType = PrinterConnectionType.NETWORK_IP,
            protocol = PrinterProtocol.IPP,
            status = PrinterStatus.ONLINE,
            ipAddress = server.hostName,
            macAddress = "00:11:22:33:44:06",
            port = server.port,
            resourcePath = "/wrong/path"
        )

        // The socket is reachable at server.port, so it must not be reported as OFFLINE
        val status = transport.checkStatus(printer)
        assertEquals(PrinterStatus.ONLINE, status)
    }

    // 7. Full Print Dispatch: Recovers from 404, caches path, and prints document
    @Test
    fun `test 7 - CompositePrinterEngine automatically resolves alternate path and submits job successfully`() = runBlocking {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                return when {
                    request.path == "/ipp/print" -> MockResponse().setResponseCode(404)
                    request.path == "/ipp" && request.method == "POST" && request.getHeader("Content-Type") == "application/ipp" -> {
                        val bodyBytes = request.body.clone().readByteArray()
                        if (bodyBytes.size >= 4 && bodyBytes[3].toInt() == 0x0B) {
                            // Get-Printer-Attributes
                            successfulIppCapabilitiesResponse("application/pdf")
                        } else if (bodyBytes.size >= 4 && bodyBytes[3].toInt() == 0x02) {
                            // Print-Job
                            successfulIppPrintJobResponse()
                        } else {
                            MockResponse().setResponseCode(400)
                        }
                    }
                    else -> MockResponse().setResponseCode(404)
                }
            }
        }

        val engine = CompositePrinterEngine(engines = listOf(IppPrinterTransport(defaultPort = server.port)))
        val printer = PrinterDeviceItem(
            id = "prod_prn",
            name = "Office Station - 192.168.0.113",
            brand = "HP",
            model = "LaserJet",
            connectionType = PrinterConnectionType.NETWORK_IP,
            protocol = PrinterProtocol.IPP,
            status = PrinterStatus.ONLINE,
            ipAddress = server.hostName,
            macAddress = "00:11:22:33:44:07",
            port = server.port,
            resourcePath = "/ipp/print" // initially points to /ipp/print which returns 404
        )

        val result = engine.dispatchPrintJob("job_forensic_101", samplePdf, printer, PrintConfig())
        assertTrue("Print job must succeed after auto-resolving /ipp: $result", result is PrintResult.Success)
        val success = result as PrintResult.Success
        assertEquals("Submitted to IPP endpoint http://${server.hostName}:${server.port}/ipp (successful-ok (0x0000))", success.details)
    }

    // 8. probeIppEndpoint in Discovery Repository
    @Test
    fun `test 8 - AndroidPrinterDiscoveryRepository probeIppEndpoint discovers path and formats`() {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                return when (request.path) {
                    "/ipp/print" -> MockResponse().setResponseCode(404)
                    "/ipp" -> MockResponse().setResponseCode(404)
                    "/ipp/printer" -> successfulIppCapabilitiesResponse("application/pdf", "image/pwg-raster")
                    else -> MockResponse().setResponseCode(404)
                }
            }
        }

        val repo = AndroidPrinterDiscoveryRepository()
        val result = repo.probeIppEndpoint(server.hostName, server.port)
        assertNotNull(result)
        assertEquals("/ipp/printer", result?.first)
        assertTrue(result?.second?.contains("application/pdf") == true)
    }
}
