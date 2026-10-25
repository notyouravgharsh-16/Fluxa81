package com.fluxa.connector.printer

import com.fluxa.connector.data.printer.CompositePrinterEngine
import com.fluxa.connector.data.printer.transport.IppPrinterTransport
import com.fluxa.connector.data.printer.transport.RawTcpPrinterTransport
import com.fluxa.connector.domain.model.*
import com.fluxa.connector.domain.printer.*
import kotlinx.coroutines.*
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.*
import org.junit.Test
import java.io.File
import java.net.ServerSocket
import java.nio.file.Files
import java.util.concurrent.TimeUnit

class TransferRegressionTest {
    private fun printer(type: PrinterConnectionType, port: Int? = null) = PrinterDeviceItem(
        "printer", "Office", "Test", "Test", type, PrinterStatus.ONLINE,
        "127.0.0.1", "device", port = port, resourcePath = "/printers/office",
        // RAW success tests explicitly configure direct PDF support; transport alone is insufficient.
        protocol = if (type == PrinterConnectionType.NETWORK_IP) PrinterProtocol.RAW_PDF else PrinterProtocol.IPP
    )

    @Test fun `raw dispatch honors discovered port and transfers exact spool bytes`() = runBlocking {
        val file = Files.createTempFile("raw", ".pdf").toFile()
        val bytes = "%PDF-1.7\ntransport fixture".toByteArray()
        file.writeBytes(bytes)
        try {
            ServerSocket(0).use { server ->
                server.soTimeout = 3000
                val received = async(Dispatchers.IO) {
                    server.accept().use { socket -> socket.soTimeout = 3000; socket.getInputStream().readBytes() }
                }
                val result = CompositePrinterEngine().dispatchPrintJob("raw", file,
                    printer(PrinterConnectionType.NETWORK_IP, server.localPort), PrintConfig())
                assertTrue(result.toString(), result is PrintResult.Success)
                assertArrayEquals(bytes, received.await())
            }
        } finally { file.delete() }
    }

    @Test fun `IPP health check uses same discovered endpoint as dispatch`() = runBlocking {
        val server = MockWebServer()
        server.start()
        try {
            server.enqueue(MockResponse().setResponseCode(405))
            assertEquals(PrinterStatus.ONLINE, IppPrinterTransport().checkStatus(printer(PrinterConnectionType.IPP, server.port)))
            val request = server.takeRequest(2, TimeUnit.SECONDS)!!
            assertEquals("HEAD", request.method)
            assertEquals("/printers/office", request.path)
        } finally { server.shutdown() }
    }

    @Test fun `different jobs on same physical printer serialize and release lock after failure`() = runBlocking {
        val file = Files.createTempFile("serial", ".pdf").toFile()
        file.writeText("%PDF-1.7\ntransport fixture")
        val started = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        val order = mutableListOf<String>()
        val transport = object : PrinterEngine {
            override val transportType = PrinterConnectionType.NETWORK_IP
            override suspend fun canHandle(printer: PrinterDeviceItem) = true
            override suspend fun checkStatus(printer: PrinterDeviceItem) = PrinterStatus.ONLINE
            override suspend fun print(jobId: String, spoolFile: File, printer: PrinterDeviceItem,
                config: PrintConfig, onProgress: (Int, Int, Float) -> Unit): PrintResult {
                order.add(jobId)
                if (jobId == "first") {
                    started.complete(Unit)
                    release.await()
                    throw IllegalStateException("transport failed")
                }
                return PrintResult.Success(jobId, 1, transportType, spoolFile.length())
            }
        }
        try {
            withTimeout(3000) {
                val engine = CompositePrinterEngine(engines = listOf(transport))
                val device = printer(PrinterConnectionType.NETWORK_IP)
                val first = async { engine.dispatchPrintJob("first", file, device, PrintConfig()) }
                started.await()
                val second = async(start = CoroutineStart.UNDISPATCHED) { engine.dispatchPrintJob("second", file, device, PrintConfig()) }
                assertEquals(listOf("first"), order)
                release.complete(Unit)
                assertTrue(first.await() is PrintResult.Failure)
                assertTrue(second.await() is PrintResult.Success)
                assertEquals(listOf("first", "second"), order)
            }
        } finally { file.delete() }
    }
}
