package com.fluxa.connector.pipeline

import android.content.Context
import com.fluxa.connector.data.repository.NetworkConnectorRepository
import com.fluxa.connector.data.spool.LocalJobStateStore
import com.fluxa.connector.data.spool.LocalSpoolStorage
import com.fluxa.connector.data.storage.SecureStorage
import com.fluxa.connector.domain.model.JobState
import com.fluxa.connector.domain.model.PrinterConnectionType
import com.fluxa.connector.domain.model.PrinterDeviceItem
import com.fluxa.connector.domain.model.PrinterReadinessState
import com.fluxa.connector.domain.model.PrinterStatus
import com.fluxa.connector.domain.model.recoverJobState
import com.fluxa.connector.domain.printer.PrintConfig
import com.fluxa.connector.domain.printer.PrintResult
import com.fluxa.connector.domain.printer.PrinterDiscoveryRepository
import com.fluxa.connector.domain.printer.PrinterPrintRepository
import com.fluxa.connector.domain.printer.PrinterProtocol
import com.fluxa.connector.util.DiagnosticLogger
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import okio.Buffer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.File
import java.nio.file.Files
import java.security.MessageDigest
import java.util.Collections

class PhaseBRecoveryAndMultiFileTest {

    private lateinit var tempDir: File
    private lateinit var spoolStorage: LocalSpoolStorage
    private lateinit var server: MockWebServer
    private lateinit var repoScope: CoroutineScope

    @Before
    fun setUp() {
        tempDir = Files.createTempDirectory("fluxa_phase_b_pipeline").toFile()
        spoolStorage = LocalSpoolStorage(tempDir)
        server = MockWebServer()
        server.start()
        repoScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    }

    @After
    fun tearDown() {
        repoScope.cancel()
        server.shutdown()
        tempDir.deleteRecursively()
    }

    private fun sha256Hex(bytes: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it.toInt() and 0xFF) }

    @Test
    fun `LocalJobStateStore persists multi-file manifests and blocks duplicate reprints after restart`() {
        val journalDir = File(tempDir, "journal")
        val store1 = LocalJobStateStore(journalDir)
        val entries = listOf(
            LocalJobStateStore.PersistedFileEntry("f2", 1, "b.png", "image/png", 200L, "h2", "h2", "/tmp/b.png"),
            LocalJobStateStore.PersistedFileEntry("f1", 0, "a.pdf", "application/pdf", 100L, "h1", "h1", "/tmp/a.pdf")
        )
        store1.saveVerifiedFiles("job_multi", entries)
        store1.markSubmitting("job_multi", "att_1", "prn_1", "IPP:192.168.1.10", 2)

        // Simulate full app process kill and restart reading only disk journal
        val store2 = LocalJobStateStore(journalDir)
        val restored = store2.get("job_multi")
        assertNotNull(restored)
        assertEquals(2, restored!!.verifiedFiles.size)
        assertEquals(0, restored.verifiedFiles[0].fileIndex)
        assertEquals("f1", restored.verifiedFiles[0].fileId)
        assertEquals(LocalJobStateStore.DispatchPhase.SUBMITTING, restored.dispatchPhase)
        assertTrue(store2.shouldPreventAutoReprint("job_multi"))

        store2.markSubmitted("job_multi", 2, 2, spoolerJobId = "77", phase = LocalJobStateStore.DispatchPhase.SUBMITTED_UNCONFIRMED)
        assertTrue(store2.shouldPreventAutoReprint("job_multi"))
        assertEquals(JobState.PROCESSING, recoverJobState("PROCESSING", true, true, blockedByLocalDispatch = true))

        store2.markFailed("job_retryable", "CONNECT_FAIL", "Offline", uncertain = false)
        assertFalse(store2.shouldPreventAutoReprint("job_retryable"))
    }

    @Test
    fun `LocalSpoolStorage orders multi-file entries cleans orphans and purges job`() {
        val t1 = spoolStorage.createTempFileForEntry("job_mf", 1, "fileB")
        t1.writeBytes("%PDF-1.7 B".toByteArray())
        val f1 = spoolStorage.finalizeSpoolFileForEntry("job_mf", 1, "fileB", t1, "pdf")

        val t0 = spoolStorage.createTempFileForEntry("job_mf", 0, "fileA")
        t0.writeBytes("%PDF-1.7 A".toByteArray())
        val f0 = spoolStorage.finalizeSpoolFileForEntry("job_mf", 0, "fileA", t0, "pdf")

        val orphan = spoolStorage.createTempFile("abandoned")
        orphan.setLastModified(System.currentTimeMillis() - 60_000L)

        val ordered = spoolStorage.getSpoolFiles("job_mf")
        assertEquals(listOf(f0.name, f1.name), ordered.map { it.name })

        val removed = spoolStorage.purgeOrphanTempFiles(maxAgeMs = 1_000L)
        assertEquals(1, removed)
        assertFalse(orphan.exists())

        assertTrue(spoolStorage.deleteSpoolFile("job_mf"))
        assertTrue(spoolStorage.getSpoolFiles("job_mf").isEmpty())
    }

    @Test
    fun `DiagnosticLogger redacts API keys auth headers and signed URL tokens`() {
        val raw = "Failed GET https://storage.example/file?signature=secretSig123&token=abcXYZ x-api-key: fluxa_0123456789abcdef FLX-TOK-ABCD1234 Authorization: Bearer eyJhbGci"
        val clean = DiagnosticLogger.redact(raw)
        assertFalse(clean.contains("secretSig123"))
        assertFalse(clean.contains("abcXYZ"))
        assertFalse(clean.contains("fluxa_0123456789abcdef"))
        assertFalse(clean.contains("FLX-TOK-ABCD1234"))
        assertFalse(clean.contains("eyJhbGci"))
        assertTrue(clean.contains("[REDACTED"))
    }

    @Test
    fun `NetworkConnectorRepository downloads verifies and prints multi-file job in order without false COMPLETED`() = runBlocking {
        val pdfBytes = "%PDF-1.7\nPage1Payload".toByteArray()
        val pngBytes = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x01, 0x02)
        val pdfSha = sha256Hex(pdfBytes)
        val pngSha = sha256Hex(pngBytes)

        val statusTransitions = Collections.synchronizedList(mutableListOf<String>())
        val recordedEvents = Collections.synchronizedList(mutableListOf<String>())
        val dispatchedFiles = Collections.synchronizedList(mutableListOf<String>())

        val baseUrl = server.url("/").toString().removeSuffix("/")
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                return when (request.path) {
                    "/api/v1/connector/heartbeat" -> MockResponse()
                        .setResponseCode(200)
                        .setHeader("Content-Type", "application/json")
                        .setBody(
                            """
                            {
                              "success": true,
                              "connectorStatus": "ONLINE",
                              "pendingJobCount": 1,
                              "jobs": [
                                {
                                  "id": "job_multi_1",
                                  "title": "Packet.pdf",
                                  "status": "RELEASED",
                                  "copies": 1,
                                  "color": false,
                                  "duplex": false,
                                  "printerId": "prn_cloud_1",
                                  "printer": { "id": "prn_cloud_1", "name": "FrontDesk-IPP", "status": "ONLINE", "ipAddress": "127.0.0.1" },
                                  "fileCount": 2,
                                  "files": [
                                    { "id": "f0", "fileName": "first.pdf", "fileSize": ${pdfBytes.size}, "mimeType": "application/pdf", "checksumSha256": "$pdfSha", "url": "$baseUrl/files/f0" },
                                    { "id": "f1", "fileName": "second.png", "fileSize": ${pngBytes.size}, "mimeType": "image/png", "checksumSha256": "$pngSha", "url": "$baseUrl/files/f1" }
                                  ]
                                }
                              ]
                            }
                            """.trimIndent()
                        )
                    "/api/v1/connector/jobs/job_multi_1/claim" -> MockResponse()
                        .setResponseCode(200)
                        .setHeader("Content-Type", "application/json")
                        .setBody(
                            """
                            {
                              "success": true,
                              "job": {
                                "id": "job_multi_1",
                                "title": "Packet.pdf",
                                "status": "CLAIMED",
                                "copies": 1,
                                "color": false,
                                "duplex": false,
                                "printerId": "prn_cloud_1",
                                "printer": { "id": "prn_cloud_1", "name": "FrontDesk-IPP", "status": "ONLINE", "ipAddress": "127.0.0.1" },
                                "files": [
                                  { "id": "f0", "fileName": "first.pdf", "fileSize": ${pdfBytes.size}, "mimeType": "application/pdf", "checksumSha256": "$pdfSha", "url": "$baseUrl/files/f0" },
                                  { "id": "f1", "fileName": "second.png", "fileSize": ${pngBytes.size}, "mimeType": "image/png", "checksumSha256": "$pngSha", "url": "$baseUrl/files/f1" }
                                ]
                              }
                            }
                            """.trimIndent()
                        )
                    "/files/f0" -> MockResponse().setResponseCode(200)
                        .setHeader("Content-Type", "application/pdf")
                        .setHeader("X-Content-SHA256", pdfSha)
                        .setBody(Buffer().write(pdfBytes))
                    "/files/f1" -> MockResponse().setResponseCode(200)
                        .setHeader("Content-Type", "image/png")
                        .setHeader("X-Content-SHA256", pngSha)
                        .setBody(Buffer().write(pngBytes))
                    "/api/v1/connector/jobs/job_multi_1/status" -> {
                        val bodyStr = request.body.readUtf8()
                        statusTransitions.add(bodyStr)
                        MockResponse().setResponseCode(200).setHeader("Content-Type", "application/json")
                            .setBody("""{"success": true}""")
                    }
                    "/api/v1/connector/jobs/job_multi_1/events" -> {
                        recordedEvents.add(request.body.readUtf8())
                        MockResponse().setResponseCode(200).setHeader("Content-Type", "application/json")
                            .setBody("""{"success": true}""")
                    }
                    else -> MockResponse().setResponseCode(404)
                }
            }
        }

        val context = mockk<Context>(relaxed = true)
        val storage = mockk<SecureStorage>(relaxed = true)
        every { storage.isPaired() } returns false // Prevent background startAutoSyncPolling loop race before explicit calls
        every { storage.backendUrl } returns baseUrl
        every { storage.workspaceToken } returns "fluxa_0123456789abcdef"
        every { storage.connectorId } returns "conn_test_1"
        every { storage.organizationId } returns "org_1"
        every { storage.organizationName } returns "Org"
        every { storage.useSystemPrintService } returns false

        val readyPrinter = PrinterDeviceItem(
            id = "prn_cloud_1",
            name = "FrontDesk-IPP",
            brand = "HP",
            model = "LaserJet",
            connectionType = PrinterConnectionType.IPP,
            status = PrinterStatus.ONLINE,
            ipAddress = "127.0.0.1",
            macAddress = "00:11:22:33:44:55",
            protocol = PrinterProtocol.IPP,
            documentFormats = setOf("application/pdf"),
            readinessState = PrinterReadinessState.READY
        )
        val discoveryFlow = MutableStateFlow(listOf(readyPrinter))
        val discovery = object : PrinterDiscoveryRepository {
            override val discoveredPrinters: Flow<List<PrinterDeviceItem>> = discoveryFlow
            override val defaultPrinter: Flow<PrinterDeviceItem?> = MutableStateFlow(readyPrinter)
            override suspend fun scanPrinters() = Result.success(discoveryFlow.value)
            override suspend fun setDefaultPrinter(printerId: String) = Result.success(Unit)
            override suspend fun getPrinterById(printerId: String) = readyPrinter
            override suspend fun testConnection(printer: PrinterDeviceItem) = Result.success(PrinterStatus.ONLINE)
        }
        val fakeEngine = object : PrinterPrintRepository {
            override suspend fun dispatchPrintJob(
                jobId: String,
                spoolFile: File,
                printer: PrinterDeviceItem,
                config: PrintConfig,
                onProgress: (Int, Int, Float) -> Unit
            ): PrintResult {
                dispatchedFiles.add(spoolFile.name)
                return PrintResult.Success(
                    jobId = jobId,
                    pagesPrinted = 0,
                    transport = printer.connectionType,
                    bytesTransferred = spoolFile.length(),
                    details = "Submitted to simulated queue",
                    physicalCompletionConfirmed = false,
                    spoolerJobId = "42"
                )
            }
        }

        val journal = LocalJobStateStore(File(tempDir, "repo_journal"))
        val repository = NetworkConnectorRepository(
            context = context,
            storage = storage,
            spoolStorage = spoolStorage,
            printerEngine = fakeEngine,
            printerDiscovery = discovery,
            scope = repoScope,
            jobStateStore = journal
        )

        // Enable paired mode only after initialization
        every { storage.isPaired() } returns true
        assertTrue(repository.syncCloudNow().isSuccess)

        val claimAndDownload = repository.claimAndDownloadJob("job_multi_1")
        assertTrue("Expected multi-file pipeline success: $claimAndDownload", claimAndDownload.isSuccess)

        assertEquals(2, dispatchedFiles.size)
        assertTrue(dispatchedFiles[0].contains("_F0_f0"))
        assertTrue(dispatchedFiles[1].contains("_F1_f1"))

        assertTrue(recordedEvents.any { it.contains("\"DOWNLOADED\"") })
        assertTrue(recordedEvents.any { it.contains("\"VERIFIED\"") })
        assertTrue(recordedEvents.any { it.contains("\"SPOOLED\"") })

        assertTrue(statusTransitions.any { it.contains("\"PROCESSING\"") })
        assertTrue(statusTransitions.any { it.contains("\"PRINT_SUBMITTED\"") })
        assertFalse(
            "Unconfirmed transport must NOT prematurely report COMPLETED",
            statusTransitions.any { it.contains("\"COMPLETED\"") }
        )

        val finalJob = repository.jobs.first().first { it.id == "job_multi_1" }
        assertEquals(JobState.PROCESSING, finalJob.state)
        assertTrue(finalJob.isPhysicalOutcomeUncertain)
        assertEquals(2, finalJob.files.size)

        // Attempting to call printJob again must be blocked by durable local dispatch journal
        val dupResult = repository.printJob("job_multi_1")
        assertTrue(dupResult.isFailure)
        assertEquals(2, dispatchedFiles.size)
    }

    @Test
    fun `checksum mismatch on second file rejects entire multi-file job without printing`() = runBlocking {
        val pdfBytes = "%PDF-1.7\nFileZeroValid".toByteArray()
        val pngBytes = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x01)
        val pdfSha = sha256Hex(pdfBytes)
        val badSha = "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff"
        val dispatched = Collections.synchronizedList(mutableListOf<String>())
        val statuses = Collections.synchronizedList(mutableListOf<String>())

        val baseUrl = server.url("/").toString().removeSuffix("/")
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse = when (request.path) {
                "/api/v1/connector/heartbeat" -> MockResponse().setResponseCode(200)
                    .setHeader("Content-Type", "application/json")
                    .setBody(
                        """
                        {
                          "success": true,
                          "pendingJobCount": 1,
                          "jobs": [
                            {
                              "id": "job_bad_chk",
                              "status": "RELEASED",
                              "files": [
                                { "id": "f0", "fileName": "a.pdf", "fileSize": ${pdfBytes.size}, "mimeType": "application/pdf", "checksumSha256": "$pdfSha", "url": "$baseUrl/f0" },
                                { "id": "f1", "fileName": "b.png", "fileSize": ${pngBytes.size}, "mimeType": "image/png", "checksumSha256": "$badSha", "url": "$baseUrl/f1" }
                              ]
                            }
                          ]
                        }
                        """.trimIndent()
                    )
                "/api/v1/connector/jobs/job_bad_chk/claim" -> MockResponse().setResponseCode(200)
                    .setHeader("Content-Type", "application/json")
                    .setBody(
                        """
                        {
                          "success": true,
                          "job": {
                            "id": "job_bad_chk",
                            "status": "CLAIMED",
                            "files": [
                              { "id": "f0", "fileName": "a.pdf", "fileSize": ${pdfBytes.size}, "mimeType": "application/pdf", "checksumSha256": "$pdfSha", "url": "$baseUrl/f0" },
                              { "id": "f1", "fileName": "b.png", "fileSize": ${pngBytes.size}, "mimeType": "image/png", "checksumSha256": "$badSha", "url": "$baseUrl/f1" }
                            ]
                          }
                        }
                        """.trimIndent()
                    )
                "/f0" -> MockResponse().setResponseCode(200).setBody(Buffer().write(pdfBytes))
                "/f1" -> MockResponse().setResponseCode(200).setBody(Buffer().write(pngBytes))
                "/api/v1/connector/jobs/job_bad_chk/status" -> {
                    statuses.add(request.body.readUtf8())
                    MockResponse().setResponseCode(200).setBody("""{"success": true}""")
                }
                else -> MockResponse().setResponseCode(404)
            }
        }

        val context = mockk<Context>(relaxed = true)
        val storage = mockk<SecureStorage>(relaxed = true)
        every { storage.isPaired() } returns false
        every { storage.backendUrl } returns baseUrl
        every { storage.workspaceToken } returns "tok"
        every { storage.connectorId } returns "conn_1"

        val discovery = object : PrinterDiscoveryRepository {
            override val discoveredPrinters = MutableStateFlow(emptyList<PrinterDeviceItem>())
            override val defaultPrinter = MutableStateFlow<PrinterDeviceItem?>(null)
            override suspend fun scanPrinters() = Result.success(emptyList<PrinterDeviceItem>())
            override suspend fun setDefaultPrinter(printerId: String) = Result.success(Unit)
            override suspend fun getPrinterById(printerId: String) = null
            override suspend fun testConnection(printer: PrinterDeviceItem) = Result.success(PrinterStatus.OFFLINE)
        }
        val fakeEngine = object : PrinterPrintRepository {
            override suspend fun dispatchPrintJob(jobId: String, spoolFile: File, printer: PrinterDeviceItem, config: PrintConfig, onProgress: (Int, Int, Float) -> Unit): PrintResult {
                dispatched.add(jobId)
                return PrintResult.Success(jobId, 1, printer.connectionType, spoolFile.length(), physicalCompletionConfirmed = true)
            }
        }

        val journal = LocalJobStateStore(File(tempDir, "bad_journal"))
        val repository = NetworkConnectorRepository(context, storage, spoolStorage, fakeEngine, discovery, repoScope, jobStateStore = journal)
        every { storage.isPaired() } returns true
        repository.syncCloudNow()

        val result = repository.claimAndDownloadJob("job_bad_chk")
        assertTrue(result.isFailure)
        assertTrue("Printer must never receive partial corrupted multi-file job", dispatched.isEmpty())
        assertTrue(spoolStorage.getSpoolFiles("job_bad_chk").isEmpty())
        assertTrue(statuses.any { it.contains("\"FAILED\"") && it.contains("CHECKSUM_MISMATCH") })
        assertNull(journal.get("job_bad_chk")?.verifiedFiles?.firstOrNull())
    }
}
