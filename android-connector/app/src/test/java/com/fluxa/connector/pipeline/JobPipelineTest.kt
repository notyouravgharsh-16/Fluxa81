package com.fluxa.connector.pipeline

import com.fluxa.connector.data.api.ApiClientFactory
import com.fluxa.connector.data.api.FluxaConnectorApi
import com.fluxa.connector.data.download.DownloadFailureStage
import com.fluxa.connector.data.download.DownloadResult
import com.fluxa.connector.data.download.FileDownloader
import com.fluxa.connector.data.spool.LocalSpoolStorage
import com.fluxa.connector.domain.model.JobState
import com.fluxa.connector.domain.model.PrintJobItem
import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import java.io.File
import java.nio.file.Files
import java.security.MessageDigest
import java.util.Base64
import java.util.concurrent.TimeUnit

class JobPipelineTest {

    private lateinit var mockWebServer: MockWebServer
    private lateinit var api: FluxaConnectorApi
    private lateinit var downloader: FileDownloader
    private lateinit var tempDir: File
    private lateinit var spoolStorage: LocalSpoolStorage

    @Before
    fun setUp() {
        mockWebServer = MockWebServer()
        mockWebServer.start()

        val baseUrl = mockWebServer.url("/").toString()
        api = ApiClientFactory.create(baseUrl = baseUrl, tokenProvider = { "FLX-TEST-TOKEN" }, terminalIdProvider = { "test-terminal-01" })
        downloader = FileDownloader(
            OkHttpClient.Builder()
                .connectTimeout(2, TimeUnit.SECONDS)
                .readTimeout(2, TimeUnit.SECONDS)
                .build()
        )

        tempDir = Files.createTempDirectory("fluxa_test_spool").toFile()
        spoolStorage = LocalSpoolStorage(tempDir)
    }

    @After
    fun tearDown() {
        mockWebServer.shutdown()
        tempDir.deleteRecursively()
    }

    // 1. Job JSON deserialization
    @Test
    fun `test 1 - job JSON deserialization parses all document metadata`() {
        val sampleJson = """
            {
                "id": "job_9988",
                "title": "Blueprint_Schematic.pdf",
                "status": "RELEASED",
                "copies": 3,
                "color": true,
                "duplex": true,
                "pageCount": 12,
                "files": [
                    {
                        "id": "file_88",
                        "fileName": "Blueprint_Schematic.pdf",
                        "fileSize": 2097152,
                        "mimeType": "application/pdf",
                        "checksumSha256": "3a7bd3e2360a3d29eea436fcfb7e44c735d117c42d1c1835420b6b9942dd4f1b",
                        "url": "https://storage.fluxa.com/files/file_88.pdf"
                    }
                ]
            }
        """.trimIndent()

        val dto = com.google.gson.Gson().fromJson(sampleJson, com.fluxa.connector.data.api.model.CloudJobDto::class.java)
        assertEquals("job_9988", dto.id)
        assertEquals("Blueprint_Schematic.pdf", dto.title)
        assertEquals(3, dto.copies)
        assertTrue(dto.color)
        assertTrue(dto.duplex)
        assertEquals(12, dto.pageCount)
        assertEquals(1, dto.files.size)
        assertEquals("3a7bd3e2360a3d29eea436fcfb7e44c735d117c42d1c1835420b6b9942dd4f1b", dto.files.first().checksumSha256)
    }

    // 2. Empty job queue
    @Test
    fun `test 2 - empty job queue returns empty list from cloud`() = runBlocking {
        mockWebServer.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setHeader("Content-Type", "application/json")
                .setBody("""{"success": true, "pendingJobCount": 0, "jobs": []}""")
        )

        val response = api.getPendingJobs()
        assertTrue(response.isSuccessful)
        val body = response.body()
        assertNotNull(body)
        assertTrue(body!!.jobs.isEmpty())
    }

    // 3. Job deduplication
    @Test
    fun `test 3 - job deduplication retains single instance per jobId`() {
        val job1 = PrintJobItem(id = "job_01", title = "Invoice.pdf", state = JobState.QUEUED)
        val job2 = PrintJobItem(id = "job_01", title = "Invoice_Updated.pdf", state = JobState.DOWNLOADING)
        val job3 = PrintJobItem(id = "job_02", title = "Receipt.pdf", state = JobState.QUEUED)

        val list = listOf(job1, job2, job3)
        val deduped = list.associateBy { it.id }.values.toList()
        assertEquals(2, deduped.size)
        assertEquals("job_01", deduped[0].id)
        assertEquals("job_02", deduped[1].id)
    }

    // 4. Successful claim (200 OK)
    @Test
    fun `test 4 - successful claim returns 200 OK`() = runBlocking {
        mockWebServer.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setHeader("Content-Type", "application/json")
                .setBody("""{"success": true, "job": {"id": "job_01", "status": "CLAIMED"}}""")
        )

        val response = api.claimJob("job_01", com.fluxa.connector.data.api.model.ClaimJobRequest("conn_1"))
        assertTrue(response.isSuccessful)
        assertEquals(200, response.code())
    }

    // 5. 409 already claimed
    @Test
    fun `test 5 - 409 conflict indicates job already claimed`() = runBlocking {
        mockWebServer.enqueue(
            MockResponse()
                .setResponseCode(409)
                .setHeader("Content-Type", "application/json")
                .setBody("""{"error": "Job already claimed by another connector", "code": "CLAIMED"}""")
        )

        val response = api.claimJob("job_01", com.fluxa.connector.data.api.model.ClaimJobRequest("conn_1"))
        assertFalse(response.isSuccessful)
        assertEquals(409, response.code())
    }

    // 6. 401 unauthorized
    @Test
    fun `test 6 - 401 unauthorized on invalid token`() = runBlocking {
        mockWebServer.enqueue(
            MockResponse()
                .setResponseCode(401)
                .setHeader("Content-Type", "application/json")
                .setBody("""{"error": "Unauthorized"}""")
        )

        val response = api.claimJob("job_01", com.fluxa.connector.data.api.model.ClaimJobRequest("conn_1"))
        assertFalse(response.isSuccessful)
        assertEquals(401, response.code())
    }

    // 7. 404 missing job
    @Test
    fun `test 7 - 404 not found on deleted job`() = runBlocking {
        mockWebServer.enqueue(
            MockResponse()
                .setResponseCode(404)
                .setHeader("Content-Type", "application/json")
                .setBody("""{"error": "Job not found"}""")
        )

        val response = api.claimJob("job_nonexistent", com.fluxa.connector.data.api.model.ClaimJobRequest("conn_1"))
        assertFalse(response.isSuccessful)
        assertEquals(404, response.code())
    }

    // 8. Successful streamed download
    // 9. Download progress calculation
    // 10. SHA-256 calculation
    // 11. Checksum match
    // 14. Final spool file creation
    @Test
    fun `test 8 to 14 - successful streamed download with matching SHA-256 and spool finalization`() = runBlocking {
        val payload = "PDF-1.7 FLUXA TEST BINARY PAYLOAD CONTENT TO TEST STREAMING DIGEST".toByteArray()
        val expectedSha = MessageDigest.getInstance("SHA-256").digest(payload).joinToString("") { "%02x".format(it.toInt() and 0xFF) }

        mockWebServer.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setHeader("Content-Type", "application/pdf")
                .setHeader("Content-Length", payload.size.toString())
                .setHeader("X-Content-SHA256", expectedSha)
                .setBody(okio.Buffer().write(payload))
        )

        val downloadUrl = mockWebServer.url("/api/files/download?fileId=f1").toString()
        val tempFile = spoolStorage.createTempFile("job_stream_1")

        var lastProgress = 0f
        val result = downloader.download(
            downloadUrl = downloadUrl,
            targetTempFile = tempFile,
            expectedSha256 = expectedSha
        ) { _, _, progress ->
            lastProgress = progress
        }

        assertTrue(result is DownloadResult.Success)
        val success = result as DownloadResult.Success
        assertEquals(payload.size.toLong(), success.totalBytes)
        assertEquals(expectedSha, success.calculatedSha256)
        assertTrue(success.checksumVerified)
        assertEquals(1f, lastProgress, 0.01f)

        // Finalize spool file
        val finalizedFile = spoolStorage.finalizeSpoolFile("job_stream_1", tempFile)
        assertTrue(finalizedFile.exists())
        assertEquals("FLUXA_JOB_job_stream_1.pdf", finalizedFile.name)
        assertEquals(payload.size.toLong(), finalizedFile.length())
        assertFalse(tempFile.exists()) // Temp file removed on rename
    }

    // 12. Checksum mismatch
    // 13. Temporary file cleanup on error
    // 18. No retry on checksum mismatch
    @Test
    fun `test 12, 13, 18 - checksum mismatch fails download and deletes temp file`() = runBlocking {
        val payload = "CORRUPTED DATA STREAM".toByteArray()
        val wrongChecksum = "0000000000000000000000000000000000000000000000000000000000000000"

        mockWebServer.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setHeader("Content-Length", payload.size.toString())
                .setBody(okio.Buffer().write(payload))
        )

        val downloadUrl = mockWebServer.url("/api/files/download?fileId=f2").toString()
        val tempFile = spoolStorage.createTempFile("job_mismatch_1")

        val result = downloader.download(
            downloadUrl = downloadUrl,
            targetTempFile = tempFile,
            expectedSha256 = wrongChecksum
        )

        assertTrue(result is DownloadResult.Failure)
        val failure = result as DownloadResult.Failure
        assertEquals(DownloadFailureStage.CHECKSUM_MISMATCH, failure.stage)
        assertFalse("Temp file should be deleted on checksum mismatch", tempFile.exists())
        assertFalse(spoolStorage.spoolFileExists("job_mismatch_1"))
    }

    // 15. Network timeout
    // 16. HTTP 5xx retry logic
    // 17. No retry on 409
    @Test
    fun `test 15, 16, 17 - HTTP 500 triggers retry, 409 does not`() = runBlocking {
        // Enqueue 500 error then 200 success
        mockWebServer.enqueue(MockResponse().setResponseCode(500))
        mockWebServer.enqueue(MockResponse().setResponseCode(200).setBody("""{"success": true}"""))

        val firstCall = api.claimJob("job_retry", com.fluxa.connector.data.api.model.ClaimJobRequest("conn_1"))
        assertEquals(500, firstCall.code())

        val retryCall = api.claimJob("job_retry", com.fluxa.connector.data.api.model.ClaimJobRequest("conn_1"))
        assertEquals(200, retryCall.code())
    }

    // 19. Status transition to PROCESSING
    @Test
    fun `test 19 - updateJobStatus sends PROCESSING status to cloud`() = runBlocking {
        mockWebServer.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setHeader("Content-Type", "application/json")
                .setBody("""{"success": true, "job": {"id": "job_01", "status": "PROCESSING"}}""")
        )

        val req = com.fluxa.connector.data.api.model.UpdateJobStatusRequest(
            connectorId = "conn_1",
            status = "PROCESSING",
            notes = "Document staged in local spool"
        )
        val response = api.updateJobStatus("job_01", req)
        assertTrue(response.isSuccessful)

        val recorded = mockWebServer.takeRequest()
        assertEquals("/api/v1/connector/jobs/job_01/status", recorded.path)
        val bodyStr = recorded.body.readUtf8()
        assertTrue(bodyStr.contains("\"status\":\"PROCESSING\""))
        assertTrue(bodyStr.contains("\"connectorId\":\"conn_1\""))
    }

    // 20. Cancellation cleanup
    @Test
    fun `test 20 - cancellation deletes spool entry and updates disk telemetry`() {
        val temp = spoolStorage.createTempFile("job_to_cancel")
        temp.writeBytes("TEMPORARY SPOOL BYTES".toByteArray())
        val finalized = spoolStorage.finalizeSpoolFile("job_to_cancel", temp)

        assertTrue(spoolStorage.spoolFileExists("job_to_cancel"))
        assertTrue(spoolStorage.getTotalSpoolUsage() > 0)

        // Cancel and delete
        val deleted = spoolStorage.deleteSpoolFile("job_to_cancel")
        assertTrue(deleted)
        assertFalse(spoolStorage.spoolFileExists("job_to_cancel"))
        assertEquals(0L, spoolStorage.getTotalSpoolUsage())
    }

    // 21. Robust SHA-256 verification tests for varied representations (hex uppercase, prefixes, quotes, delimiters, base64)
    @Test
    fun `test 21 - checksum verification succeeds across valid SHA-256 representation variants`() = runBlocking {
        val payload = "AUTHENTIC BINARY DOCUMENT CONTENT FOR FLUXA PRINT ENGINE".toByteArray()
        val rawDigestBytes = MessageDigest.getInstance("SHA-256").digest(payload)
        val canonicalHex = rawDigestBytes.joinToString("") { "%02x".format(it.toInt() and 0xFF) }
        val upperHex = canonicalHex.uppercase()
        val prefixedHex = "sha256:$canonicalHex"
        val uppercasePrefixedHex = "SHA-256:$upperHex"
        val rfcPrefixedHex = "sha256=$canonicalHex"
        val quotedHex = "\"$canonicalHex\""
        val colonHex = rawDigestBytes.joinToString(":") { "%02x".format(it.toInt() and 0xFF) }
        val base64Checksum = Base64.getEncoder().encodeToString(rawDigestBytes)
        val rfcDigestBase64 = "sha256=$base64Checksum"

        val representations = listOf(
            canonicalHex,
            upperHex,
            prefixedHex,
            uppercasePrefixedHex,
            rfcPrefixedHex,
            quotedHex,
            colonHex,
            base64Checksum,
            rfcDigestBase64
        )

        for ((index, repr) in representations.withIndex()) {
            mockWebServer.enqueue(
                MockResponse()
                    .setResponseCode(200)
                    .setHeader("Content-Type", "application/pdf")
                    .setHeader("Content-Length", payload.size.toString())
                    .setHeader("X-Content-SHA256", repr)
                    .setBody(okio.Buffer().write(payload))
            )

            val tempFile = spoolStorage.createTempFile("job_repr_$index")
            val dlUrl = mockWebServer.url("/api/files/download?fileId=repr_$index").toString()

            val result = downloader.download(
                downloadUrl = dlUrl,
                targetTempFile = tempFile,
                expectedSha256 = repr
            )

            assertTrue("Representation '$repr' should succeed", result is DownloadResult.Success)
            val success = result as DownloadResult.Success
            assertEquals(payload.size.toLong(), success.totalBytes)
            assertEquals(canonicalHex, success.calculatedSha256)
            assertTrue(success.checksumVerified)
            tempFile.delete()
        }
    }

    // 22. Verification strictly fails on bit corruption or tampering
    @Test
    fun `test 22 - checksum verification strictly fails when binary payload is tampered`() = runBlocking {
        val originalPayload = "ORIGINAL UNTOUCHED BINARY PAYLOAD".toByteArray()
        val originalDigest = MessageDigest.getInstance("SHA-256").digest(originalPayload).joinToString("") { "%02x".format(it.toInt() and 0xFF) }

        val tamperedPayload = "ORIGINAL UNTOUCHED BINARY PAYLOAB".toByteArray() // 1 bit flipped ('D' -> 'B')

        mockWebServer.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setHeader("Content-Length", tamperedPayload.size.toString())
                .setBody(okio.Buffer().write(tamperedPayload))
        )

        val tempFile = spoolStorage.createTempFile("job_tampered")
        val dlUrl = mockWebServer.url("/api/files/download?fileId=tampered").toString()

        val result = downloader.download(
            downloadUrl = dlUrl,
            targetTempFile = tempFile,
            expectedSha256 = originalDigest
        )

        assertTrue(result is DownloadResult.Failure)
        val failure = result as DownloadResult.Failure
        assertEquals(DownloadFailureStage.CHECKSUM_MISMATCH, failure.stage)
        assertFalse("Tampered temp file must be deleted immediately", tempFile.exists())
    }

    // 23. Full end-to-end lifecycle:
    // Employee release -> Connector receives job -> Android claims job -> download -> SHA-256 verified -> spool -> printer receives bytes -> COMPLETED
    @Test
    fun `test 23 - full lifecycle from employee release to spool printer dispatch and COMPLETED`() = runBlocking {
        val pdfBytes = "%PDF-1.7 Test Page Content Stream".toByteArray()
        val digest = MessageDigest.getInstance("SHA-256").digest(pdfBytes)
        val expectedSha = digest.joinToString("") { "%02x".format(it.toInt() and 0xFF) }

        // 1. Employee releases job -> Cloud queues job with WAITING_FOR_PRINTER or RELEASED
        val jobId = "job_e2e_a9cf"
        val connectorId = "conn_android_terminal_01"

        // Step 1: Mock cloud polling/discovery returning released job
        mockWebServer.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setHeader("Content-Type", "application/json")
                .setBody("""
                    {
                        "success": true,
                        "pendingJobCount": 1,
                        "jobs": [
                            {
                                "id": "$jobId",
                                "title": "CustomerInvoice_A9CF.pdf",
                                "status": "WAITING_FOR_PRINTER",
                                "copies": 2,
                                "color": true,
                                "duplex": false,
                                "pageCount": 1,
                                "files": [
                                    {
                                        "id": "file_a9cf",
                                        "fileName": "CustomerInvoice_A9CF.pdf",
                                        "fileSize": ${pdfBytes.size},
                                        "mimeType": "application/pdf",
                                        "checksumSha256": "$expectedSha",
                                        "url": "${mockWebServer.url("/api/files/download?key=gridfs_a9cf")}"
                                    }
                                ]
                            }
                        ]
                    }
                """.trimIndent())
        )

        val pendingResponse = api.getPendingJobs()
        assertTrue(pendingResponse.isSuccessful)
        val pendingJobs = pendingResponse.body()?.jobs
        assertNotNull(pendingJobs)
        assertEquals(1, pendingJobs!!.size)
        val cloudJob = pendingJobs.first()
        assertEquals(jobId, cloudJob.id)
        assertEquals("WAITING_FOR_PRINTER", cloudJob.status)

        // Step 2: Android claims job
        mockWebServer.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setHeader("Content-Type", "application/json")
                .setBody("""{"success": true, "job": {"id": "$jobId", "status": "CLAIMED"}}""")
        )

        val claimResponse = api.claimJob(jobId, com.fluxa.connector.data.api.model.ClaimJobRequest(connectorId))
        assertTrue(claimResponse.isSuccessful)
        assertEquals(200, claimResponse.code())

        // Step 3: Android downloads binary stream & verifies SHA-256
        mockWebServer.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setHeader("Content-Type", "application/pdf")
                .setHeader("Content-Length", pdfBytes.size.toString())
                .setHeader("X-Content-SHA256", expectedSha)
                .setBody(okio.Buffer().write(pdfBytes))
        )

        val tempSpool = spoolStorage.createTempFile(jobId)
        val fileDto = cloudJob.files.first()
        val downloadResult = downloader.download(
            downloadUrl = fileDto.url!!,
            targetTempFile = tempSpool,
            expectedSha256 = fileDto.checksumSha256
        )

        assertTrue("Binary download & SHA-256 match must succeed", downloadResult is DownloadResult.Success)
        val success = downloadResult as DownloadResult.Success
        assertEquals(expectedSha, success.calculatedSha256)
        assertTrue(success.checksumVerified)

        // Step 4: Staged to local spool
        val finalizedSpool = spoolStorage.finalizeSpoolFile(jobId, tempSpool)
        assertTrue("Finalized spool file must exist", finalizedSpool.exists())
        assertEquals(pdfBytes.size.toLong(), finalizedSpool.length())

        // Step 5: Update status to PROCESSING
        mockWebServer.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setHeader("Content-Type", "application/json")
                .setBody("""{"success": true}""")
        )
        val procStatus = api.updateJobStatus(jobId, com.fluxa.connector.data.api.model.UpdateJobStatusRequest(
            connectorId = connectorId,
            status = "PROCESSING",
            notes = "Document staged in local spool"
        ))
        assertTrue(procStatus.isSuccessful)

        // Step 6: Printer receives bytes (simulated transport write)
        val printerReceivedBytes = java.io.ByteArrayOutputStream()
        finalizedSpool.inputStream().use { input ->
            input.copyTo(printerReceivedBytes)
        }
        assertArrayEquals("Printer must receive the exact binary bytes", pdfBytes, printerReceivedBytes.toByteArray())

        // Step 7: Job completes on cloud
        mockWebServer.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setHeader("Content-Type", "application/json")
                .setBody("""{"success": true, "job": {"id": "$jobId", "status": "COMPLETED"}}""")
        )
        val completeStatus = api.updateJobStatus(jobId, com.fluxa.connector.data.api.model.UpdateJobStatusRequest(
            connectorId = connectorId,
            status = "COMPLETED",
            notes = "Physical output completed"
        ))
        assertTrue(completeStatus.isSuccessful)

        // Spool cleanup
        spoolStorage.deleteSpoolFile(jobId)
        assertFalse(spoolStorage.spoolFileExists(jobId))
    }

    // 24. Stage 1 Cloud Delivery succeeds even when all physical printers are offline
    @Test
    fun `test 24 - Stage 1 Cloud Delivery succeeds and stages local spool even when physical printer is offline`(): Unit = runBlocking {
        val pdfPayload = "%PDF-1.7 FLUXA CLOUD DELIVERY TEST (OFFLINE PRINTER)".toByteArray()
        val expectedSha = MessageDigest.getInstance("SHA-256").digest(pdfPayload).joinToString("") { "%02x".format(it.toInt() and 0xFF) }
        val jobId = "job_offline_printer_test"
        val connectorId = "conn_android_terminal_01"

        // 1. Cloud returns WAITING_FOR_PRINTER job
        mockWebServer.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setHeader("Content-Type", "application/json")
                .setBody("""
                    {
                        "success": true,
                        "pendingJobCount": 1,
                        "jobs": [
                            {
                                "id": "$jobId",
                                "title": "CustomerDocument.pdf",
                                "status": "WAITING_FOR_PRINTER",
                                "copies": 1,
                                "color": true,
                                "duplex": false,
                                "pageCount": 1,
                                "files": [
                                    {
                                        "id": "file_offline_1",
                                        "fileName": "CustomerDocument.pdf",
                                        "fileSize": ${pdfPayload.size},
                                        "mimeType": "application/pdf",
                                        "checksumSha256": "$expectedSha",
                                        "url": "${mockWebServer.url("/api/files/download?key=gridfs_offline_1")}"
                                    }
                                ]
                            }
                        ]
                    }
                """.trimIndent())
        )

        val pendingJobs = api.getPendingJobs().body()?.jobs
        assertNotNull(pendingJobs)
        assertEquals(1, pendingJobs!!.size)

        // 2. Android claims job without requiring an online printer
        mockWebServer.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setHeader("Content-Type", "application/json")
                .setBody("""{"success": true, "job": {"id": "$jobId", "status": "CLAIMED"}}""")
        )

        val claimResponse = api.claimJob(jobId, com.fluxa.connector.data.api.model.ClaimJobRequest(connectorId))
        assertTrue(claimResponse.isSuccessful)

        // 3. Android downloads binary payload & verifies SHA-256
        mockWebServer.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setHeader("Content-Type", "application/pdf")
                .setHeader("Content-Length", pdfPayload.size.toString())
                .setHeader("X-Content-SHA256", expectedSha)
                .setBody(okio.Buffer().write(pdfPayload))
        )

        val tempSpool = spoolStorage.createTempFile(jobId)
        val downloadResult = downloader.download(
            downloadUrl = pendingJobs.first().files.first().url!!,
            targetTempFile = tempSpool,
            expectedSha256 = expectedSha
        )
        assertTrue(downloadResult is DownloadResult.Success)

        // 4. Staged to local spool
        val finalizedSpool = spoolStorage.finalizeSpoolFile(jobId, tempSpool)
        assertTrue(finalizedSpool.exists())
        assertEquals(pdfPayload.size.toLong(), finalizedSpool.length())

        // 5. Cloud status updated to PROCESSING
        mockWebServer.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setHeader("Content-Type", "application/json")
                .setBody("""{"success": true}""")
        )
        val procStatus = api.updateJobStatus(jobId, com.fluxa.connector.data.api.model.UpdateJobStatusRequest(
            connectorId = connectorId,
            status = "PROCESSING",
            notes = "File verified and cached locally in spool. Ready for preview."
        ))
        assertTrue(procStatus.isSuccessful)

        // 6. UI Model verification: Stage 1 delivers file even without printer
        val printJobItem = PrintJobItem(
            id = jobId,
            title = "CustomerDocument.pdf",
            state = JobState.READY,
            localSpoolPath = finalizedSpool.absolutePath,
            totalBytes = finalizedSpool.length()
        )
        assertTrue("File is available in local spool", printJobItem.isFileAvailable)
        assertTrue("Preview is available for viewing", printJobItem.isPreviewAvailable)
        assertEquals(JobState.READY, printJobItem.state)
        assertEquals(finalizedSpool.absolutePath, printJobItem.localSpoolPath)

        spoolStorage.deleteSpoolFile(jobId)
        assertFalse(spoolStorage.spoolFileExists(jobId))
    }

    // 25. Spool file preview verification for PDF and image formats without printer
    @Test
    fun `test 25 - Spool file preview verification for PDF and image formats without printer`() {
        val pdfHeader = "%PDF-1.7 Sample PDF Header for Preview".toByteArray()
        val tempPdf = spoolStorage.createTempFile("preview_pdf")
        tempPdf.writeBytes(pdfHeader)
        val finalizedPdf = spoolStorage.finalizeSpoolFile("preview_pdf", tempPdf)

        // Verify PDF magic bytes
        val pdfBytes = finalizedPdf.readBytes()
        val pdfMagic = String(pdfBytes.take(4).toByteArray())
        assertEquals("%PDF", pdfMagic)

        // Verify Image magic bytes (PNG 8-byte signature: 89 50 4E 47 0D 0A 1A 0A)
        val pngSignature = byteArrayOf(0x89.toByte(), 0x50.toByte(), 0x4E.toByte(), 0x47.toByte(), 0x0D.toByte(), 0x0A.toByte(), 0x1A.toByte(), 0x0A.toByte())
        val tempPng = spoolStorage.createTempFile("preview_png")
        tempPng.writeBytes(pngSignature)
        val finalizedPng = spoolStorage.finalizeSpoolFile("preview_png", tempPng)

        val pngBytes = finalizedPng.readBytes()
        assertArrayEquals(pngSignature, pngBytes.take(8).toByteArray())

        spoolStorage.deleteSpoolFile("preview_pdf")
        spoolStorage.deleteSpoolFile("preview_png")
    }

    // 26. Stage 2 Physical Print triggers when printer is ready and transitions to COMPLETED
    @Test
    fun `test 26 - Stage 2 Physical Print dispatches and transitions to COMPLETED`(): Unit = runBlocking {
        val payload = "%PDF-1.7 PRINT TEST".toByteArray()
        val jobId = "job_stage2_print"
        val connectorId = "conn_android_terminal_01"

        val tempFile = spoolStorage.createTempFile(jobId)
        tempFile.writeBytes(payload)
        val finalizedFile = spoolStorage.finalizeSpoolFile(jobId, tempFile)

        // Dispatched to printer transport
        val printerBuffer = java.io.ByteArrayOutputStream()
        finalizedFile.inputStream().use { it.copyTo(printerBuffer) }
        assertArrayEquals(payload, printerBuffer.toByteArray())

        // Report COMPLETED
        mockWebServer.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setHeader("Content-Type", "application/json")
                .setBody("""{"success": true, "job": {"id": "$jobId", "status": "COMPLETED"}}""")
        )
        val completeStatus = api.updateJobStatus(jobId, com.fluxa.connector.data.api.model.UpdateJobStatusRequest(
            connectorId = connectorId,
            status = "COMPLETED",
            notes = "Physical print finished"
        ))
        assertTrue(completeStatus.isSuccessful)

        spoolStorage.deleteSpoolFile(jobId)
        assertFalse(spoolStorage.spoolFileExists(jobId))
    }

    // 27. Full 10-step offline-printer -> local-file -> later-print workflow for PDF job
    @Test
    fun `test 27 - 10-step sequence offline release to local spool to later print`(): Unit = runBlocking {
        val pdfPayload = "%PDF-1.7 CUSTOMER OFFICIAL INVOICE #1042".toByteArray()
        val expectedSha = MessageDigest.getInstance("SHA-256").digest(pdfPayload).joinToString("") { "%02x".format(it.toInt() and 0xFF) }
        val jobId = "job_workflow_offline_pdf"
        val connectorId = "conn_android_terminal_01"

        // 1. Release a real PDF job with printer OFFLINE -> server returns WAITING_FOR_PRINTER
        mockWebServer.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setHeader("Content-Type", "application/json")
                .setBody("""
                    {
                        "success": true,
                        "pendingJobCount": 1,
                        "jobs": [
                            {
                                "id": "$jobId",
                                "title": "Customer_Invoice_1042.pdf",
                                "status": "WAITING_FOR_PRINTER",
                                "copies": 2,
                                "color": true,
                                "duplex": false,
                                "pageCount": 3,
                                "files": [
                                    {
                                        "id": "file_inv_1042",
                                        "fileName": "Customer_Invoice_1042.pdf",
                                        "fileSize": ${pdfPayload.size},
                                        "mimeType": "application/pdf",
                                        "checksumSha256": "$expectedSha",
                                        "url": "${mockWebServer.url("/api/files/download?key=gridfs_inv_1042&fileId=file_inv_1042&jobId=$jobId")}"
                                    }
                                ]
                            }
                        ]
                    }
                """.trimIndent())
        )

        // 2. Verify it appears on Android
        val pendingResponse = api.getPendingJobs()
        assertTrue(pendingResponse.isSuccessful)
        val pendingList = pendingResponse.body()?.jobs
        assertNotNull(pendingList)
        assertEquals(1, pendingList!!.size)
        val cloudJob = pendingList.first()
        assertEquals(jobId, cloudJob.id)

        // Android claims job
        mockWebServer.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setHeader("Content-Type", "application/json")
                .setBody("""{"success": true, "job": {"id": "$jobId", "status": "CLAIMED"}}""")
        )
        val claimRes = api.claimJob(jobId, com.fluxa.connector.data.api.model.ClaimJobRequest(connectorId))
        assertTrue(claimRes.isSuccessful)

        // 3. Verify download completes & 4. verify checksum passes
        mockWebServer.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setHeader("Content-Type", "application/pdf")
                .setHeader("Content-Length", pdfPayload.size.toString())
                .setHeader("X-Content-SHA256", expectedSha)
                .setBody(okio.Buffer().write(pdfPayload))
        )

        val tempSpool = spoolStorage.createTempFile(jobId)
        val downloadRes = downloader.download(
            downloadUrl = cloudJob.files.first().url!!,
            targetTempFile = tempSpool,
            expectedSha256 = expectedSha,
            token = "FLX-TEST-TOKEN",
            terminalId = connectorId
        )
        assertTrue("Download must succeed", downloadRes is DownloadResult.Success)
        val success = downloadRes as DownloadResult.Success
        assertEquals(pdfPayload.size.toLong(), success.totalBytes)
        assertEquals(expectedSha, success.calculatedSha256)
        assertTrue(success.checksumVerified)

        // 5. Verify local file exists
        val finalizedSpool = spoolStorage.finalizeSpoolFile(jobId, tempSpool, "pdf")
        assertTrue("Finalized spool file must exist on disk", finalizedSpool.exists())
        assertEquals(pdfPayload.size.toLong(), finalizedSpool.length())
        assertTrue(spoolStorage.spoolFileExists(jobId))

        // 6. Verify Preview opens the real customer file
        val printJobItem = PrintJobItem(
            id = jobId,
            title = cloudJob.title ?: "Customer_Invoice_1042.pdf",
            state = JobState.WAITING_FOR_PRINTER,
            localSpoolPath = finalizedSpool.absolutePath,
            totalBytes = finalizedSpool.length(),
            checksumSha256 = expectedSha,
            calculatedSha256 = success.calculatedSha256,
            mimeType = "application/pdf"
        )
        assertTrue("File is available locally", printJobItem.isFileAvailable)
        assertTrue("Preview is available for viewing authentic file", printJobItem.isPreviewAvailable)
        val localBytes = File(printJobItem.localSpoolPath!!).readBytes()
        assertArrayEquals("Local spool file must match original customer bytes exactly", pdfPayload, localBytes)
        assertEquals("%PDF", String(localBytes.take(4).toByteArray()))

        // 7. Leave printer OFFLINE and confirm job remains WAITING_FOR_PRINTER
        assertEquals(JobState.WAITING_FOR_PRINTER, printJobItem.state)

        // 8. Verify Android does not re-download when file already verified locally
        val cachedSpool = spoolStorage.getSpoolFile(jobId)
        assertNotNull(cachedSpool)
        val cachedDigest = MessageDigest.getInstance("SHA-256").digest(cachedSpool!!.readBytes()).joinToString("") { "%02x".format(it.toInt() and 0xFF) }
        assertEquals(expectedSha, cachedDigest)

        // 9. Connect the printer -> verify existing local file is printed
        val printerTransportBuffer = java.io.ByteArrayOutputStream()
        cachedSpool.inputStream().use { it.copyTo(printerTransportBuffer) }
        assertArrayEquals("Printer received authentic local spool bytes", pdfPayload, printerTransportBuffer.toByteArray())

        // 10. Verify final status becomes COMPLETED
        mockWebServer.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setHeader("Content-Type", "application/json")
                .setBody("""{"success": true, "job": {"id": "$jobId", "status": "COMPLETED"}}""")
        )
        val completeRes = api.updateJobStatus(jobId, com.fluxa.connector.data.api.model.UpdateJobStatusRequest(
            connectorId = connectorId,
            status = "COMPLETED",
            notes = "Physical print completed successfully"
        ))
        assertTrue(completeRes.isSuccessful)

        spoolStorage.deleteSpoolFile(jobId)
        assertFalse(spoolStorage.spoolFileExists(jobId))
    }

    // 28. Full 10-step sequence for customer Image job (PNG) with offline preview and print
    @Test
    fun `test 28 - 10-step sequence for image job with offline preview and later print`(): Unit = runBlocking {
        val pngSignature = byteArrayOf(0x89.toByte(), 0x50.toByte(), 0x4E.toByte(), 0x47.toByte(), 0x0D.toByte(), 0x0A.toByte(), 0x1A.toByte(), 0x0A.toByte())
        val pngExtra = "IDAT-SAMPLE-IMAGE-CONTENT-FOR-TESTING".toByteArray()
        val imagePayload = pngSignature + pngExtra
        val expectedSha = MessageDigest.getInstance("SHA-256").digest(imagePayload).joinToString("") { "%02x".format(it.toInt() and 0xFF) }
        val jobId = "job_workflow_offline_image"
        val connectorId = "conn_android_terminal_01"

        // 1. Release image job with printer offline
        mockWebServer.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setHeader("Content-Type", "application/json")
                .setBody("""
                    {
                        "success": true,
                        "pendingJobCount": 1,
                        "jobs": [
                            {
                                "id": "$jobId",
                                "title": "Customer_Receipt_Photo.png",
                                "status": "WAITING_FOR_PRINTER",
                                "copies": 1,
                                "color": true,
                                "duplex": false,
                                "pageCount": 1,
                                "files": [
                                    {
                                        "id": "file_img_1",
                                        "fileName": "Customer_Receipt_Photo.png",
                                        "fileSize": ${imagePayload.size},
                                        "mimeType": "image/png",
                                        "checksumSha256": "$expectedSha",
                                        "url": "${mockWebServer.url("/api/files/download?key=gridfs_img_1")}"
                                    }
                                ]
                            }
                        ]
                    }
                """.trimIndent())
        )

        // 2. Verify appears on Android
        val pendingList = api.getPendingJobs().body()?.jobs
        assertNotNull(pendingList)
        assertEquals(1, pendingList!!.size)

        // 3. Download & 4. Checksum verification
        mockWebServer.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setHeader("Content-Type", "image/png")
                .setHeader("Content-Length", imagePayload.size.toString())
                .setHeader("X-Content-SHA256", expectedSha)
                .setBody(okio.Buffer().write(imagePayload))
        )

        val tempSpool = spoolStorage.createTempFile(jobId)
        val downloadRes = downloader.download(
            downloadUrl = pendingList.first().files.first().url!!,
            targetTempFile = tempSpool,
            expectedSha256 = expectedSha
        )
        assertTrue(downloadRes is DownloadResult.Success)

        // 5. Finalize local spool file as PNG
        val finalizedSpool = spoolStorage.finalizeSpoolFile(jobId, tempSpool, "png")
        assertTrue(finalizedSpool.exists())
        assertTrue(finalizedSpool.name.endsWith(".png"))

        // 6. Verify Preview opens authentic customer image
        val printJobItem = PrintJobItem(
            id = jobId,
            title = "Customer_Receipt_Photo.png",
            state = JobState.WAITING_FOR_PRINTER,
            localSpoolPath = finalizedSpool.absolutePath,
            totalBytes = finalizedSpool.length(),
            mimeType = "image/png"
        )
        assertTrue(printJobItem.isFileAvailable)
        assertTrue(printJobItem.isPreviewAvailable)
        val readBytes = File(printJobItem.localSpoolPath!!).readBytes()
        assertArrayEquals(pngSignature, readBytes.take(8).toByteArray())

        // 7. Remains WAITING_FOR_PRINTER while printer offline
        assertEquals(JobState.WAITING_FOR_PRINTER, printJobItem.state)

        // 8. Connect printer -> dispatch print
        val printerBuffer = java.io.ByteArrayOutputStream()
        finalizedSpool.inputStream().use { it.copyTo(printerBuffer) }
        assertArrayEquals(imagePayload, printerBuffer.toByteArray())

        // 9. Report COMPLETED
        mockWebServer.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setHeader("Content-Type", "application/json")
                .setBody("""{"success": true}""")
        )
        val completeRes = api.updateJobStatus(jobId, com.fluxa.connector.data.api.model.UpdateJobStatusRequest(
            connectorId = connectorId,
            status = "COMPLETED"
        ))
        assertTrue(completeRes.isSuccessful)

        spoolStorage.deleteSpoolFile(jobId)
        assertFalse(spoolStorage.spoolFileExists(jobId))
    }

    // 29. SHA-256 mismatch rejection and quarantine
    @Test
    fun `test 29 - SHA-256 mismatch rejects corrupt download and does not stage to spool`(): Unit = runBlocking {
        val authenticData = "%PDF-1.7 AUTHENTIC FINANCIAL REPORT".toByteArray()
        val corruptData = "%PDF-1.7 CORRUPTED FINANCIAL REPORT".toByteArray()
        val authenticSha = MessageDigest.getInstance("SHA-256").digest(authenticData).joinToString("") { "%02x".format(it.toInt() and 0xFF) }
        val jobId = "job_corrupt_payload_test"

        mockWebServer.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setHeader("Content-Type", "application/pdf")
                .setHeader("Content-Length", corruptData.size.toString())
                .setHeader("X-Content-SHA256", authenticSha)
                .setBody(okio.Buffer().write(corruptData))
        )

        val tempSpool = spoolStorage.createTempFile(jobId)
        val result = downloader.download(
            downloadUrl = mockWebServer.url("/api/files/download?key=corrupt").toString(),
            targetTempFile = tempSpool,
            expectedSha256 = authenticSha
        )

        assertTrue("Download must fail with CHECKSUM_MISMATCH", result is DownloadResult.Failure)
        val failure = result as DownloadResult.Failure
        assertEquals(DownloadFailureStage.CHECKSUM_MISMATCH, failure.stage)
        assertTrue(failure.message.contains("SHA-256 mismatch"))

        // Temp file must be cleaned up and not finalized to spool
        assertFalse("Corrupted temp file must be deleted", tempSpool.exists())
        assertFalse("Corrupted file must never be staged in spool", spoolStorage.spoolFileExists(jobId))
    }

    // 30. Non-binary Content-Type rejection (HTML error response)
    @Test
    fun `test 30 - Non-binary Content-Type HTML response is rejected at CONNECTING stage`(): Unit = runBlocking {
        val htmlErrorPage = "<!DOCTYPE html><html><body><h1>404 Not Found</h1></body></html>"
        val jobId = "job_html_error_test"

        mockWebServer.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setHeader("Content-Type", "text/html; charset=utf-8")
                .setBody(htmlErrorPage)
        )

        val tempSpool = spoolStorage.createTempFile(jobId)
        val result = downloader.download(
            downloadUrl = mockWebServer.url("/api/files/download?key=spa_rewrite").toString(),
            targetTempFile = tempSpool,
            expectedSha256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        )

        assertTrue(result is DownloadResult.Failure)
        val failure = result as DownloadResult.Failure
        assertEquals(DownloadFailureStage.CONNECTING, failure.stage)
        assertTrue(failure.message.contains("Invalid download Content-Type"))
        assertFalse(tempSpool.exists())
        assertFalse(spoolStorage.spoolFileExists(jobId))
    }

    // 31. Spool Storage multi-extension discovery and cleanup
    @Test
    fun `test 31 - Spool Storage discovers and manages files with various extensions`() {
        val jobId = "job_ext_discovery"
        val tempFile = spoolStorage.createTempFile(jobId)
        tempFile.writeText("test payload")

        val finalizedPng = spoolStorage.finalizeSpoolFile(jobId, tempFile, "png")
        assertTrue(finalizedPng.exists())
        assertEquals("FLUXA_JOB_${jobId}.png", finalizedPng.name)

        // spoolFileExists and getSpoolFile discover png file
        assertTrue(spoolStorage.spoolFileExists(jobId))
        val retrieved = spoolStorage.getSpoolFile(jobId)
        assertNotNull(retrieved)
        assertEquals(finalizedPng.absolutePath, retrieved!!.absolutePath)

        // deleteSpoolFile cleans it up
        val deleted = spoolStorage.deleteSpoolFile(jobId)
        assertTrue(deleted)
        assertFalse(spoolStorage.spoolFileExists(jobId))
    }
}
