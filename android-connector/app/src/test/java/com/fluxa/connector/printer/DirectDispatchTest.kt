package com.fluxa.connector.printer

import com.fluxa.connector.data.printer.CompositePrinterEngine
import com.fluxa.connector.domain.model.*
import com.fluxa.connector.domain.printer.*
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.*
import org.junit.Test
import java.nio.file.Files
import java.util.concurrent.TimeUnit

class DirectDispatchTest {
    @Test fun `default composite reaches discovered IPP endpoint instead of activity print dialog`() = runBlocking {
        val file = Files.createTempFile("document", ".pdf").toFile()
        val payload = "%PDF-1.7\ntransport fixture".toByteArray()
        file.writeBytes(payload)
        val server = MockWebServer()
        server.start()
        try {
            val printer = PrinterDeviceItem("ipp", "Office", "Test", "IPP", PrinterConnectionType.IPP,
                PrinterStatus.ONLINE, server.hostName, "test", port = server.port, resourcePath = "/printers/office")
            server.enqueue(ippCapabilitiesResponse("application/pdf", "image/jpeg"))
            server.enqueue(MockResponse().setHeader("Content-Type", "application/ipp")
                .setBody(okio.Buffer().write(byteArrayOf(2, 0, 0, 0, 0, 0, 0, 1))))
            val result = CompositePrinterEngine().dispatchPrintJob("job", file, printer, PrintConfig())
            assertTrue(result.toString(), result is PrintResult.Success)
            val discovery = server.takeRequest(2, TimeUnit.SECONDS)!!
            assertEquals("/printers/office", discovery.path)
            val capabilityBytes = discovery.body.readByteArray()
            assertEquals(0x0B, capabilityBytes[3].toInt()) // Get-Printer-Attributes, not a print side effect
            val request = server.takeRequest(2, TimeUnit.SECONDS)
            assertNotNull(request)
            assertEquals("/printers/office", request!!.path)
            assertEquals("application/ipp", request.getHeader("Content-Type"))
            val bytes = request.body.readByteArray()
            assertArrayEquals(payload, bytes.takeLast(payload.size).toByteArray())

            server.enqueue(ippCapabilitiesResponse("application/pdf"))
            server.enqueue(MockResponse().setHeader("Content-Type", "application/ipp")
                .setBody(okio.Buffer().write(byteArrayOf(2, 0, 4, 9, 0, 0, 0, 1))))
            val rejected = CompositePrinterEngine().dispatchPrintJob("job", file, printer, PrintConfig())
            assertTrue(rejected is PrintResult.Failure)
            assertEquals("IPP_STATUS_1033", (rejected as PrintResult.Failure).errorCode)
        } finally {
            server.shutdown()
            file.delete()
        }
    }
}
