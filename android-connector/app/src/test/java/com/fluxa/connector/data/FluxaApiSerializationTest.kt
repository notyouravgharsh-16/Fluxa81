package com.fluxa.connector.data

import com.fluxa.connector.data.api.model.*
import com.fluxa.connector.data.printer.BluetoothPrinterFilter
import com.google.gson.Gson
import org.junit.Assert.*
import org.junit.Test

class FluxaApiSerializationTest {

    private val gson = Gson()

    @Test
    fun `serialize CompositeHeartbeatRequest matches cloud schema`() {
        val request = CompositeHeartbeatRequest(
            connectorId = "conn_12345",
            hostname = "POS-Terminal-01",
            ipAddress = "192.168.1.50",
            version = "1.0.0",
            status = "ONLINE",
            printers = listOf(
                PrinterHeartbeatDto(
                    name = "Epson TM-T20",
                    macAddress = "00:11:22:33:44:55",
                    connectionType = "BLUETOOTH",
                    brand = "Epson",
                    model = "TM-T20",
                    discoveryId = "bt_00:11:22:33:44:55",
                    status = "ONLINE",
                    health = "GOOD",
                    inkLevel = 85,
                    capabilities = PrinterCapabilitiesDto(
                        protocol = "ESC_POS",
                        bluetoothClassMajor = BluetoothPrinterFilter.MAJOR_IMAGING,
                        bluetoothHasRenderService = true,
                        serviceUuids = listOf(BluetoothPrinterFilter.SPP_UUID_STRING)
                    )
                )
            )
        )

        val json = gson.toJson(request)
        assertTrue(json.contains("\"connectorId\":\"conn_12345\""))
        assertTrue(json.contains("\"hostname\":\"POS-Terminal-01\""))
        assertTrue(json.contains("\"status\":\"ONLINE\""))
        assertTrue(json.contains("\"macAddress\":\"00:11:22:33:44:55\""))
        assertTrue(json.contains("\"connectionType\":\"BLUETOOTH\""))
        assertTrue(json.contains("\"discoveryId\":\"bt_00:11:22:33:44:55\""))
        assertTrue(json.contains("\"capabilities\""))
    }

    @Test
    fun `deserialize VerifyResponse parses organizationId correctly`() {
        val json = """
            {
                "success": true,
                "organizationId": "org_fluxa_central_99",
                "organizationName": "Downtown Print Hub"
            }
        """.trimIndent()

        val response = gson.fromJson(json, VerifyResponse::class.java)
        assertTrue(response.success)
        assertEquals("org_fluxa_central_99", response.organizationId)
        assertEquals("Downtown Print Hub", response.organizationName)
    }

    @Test
    fun `deserialize HeartbeatResponse with pending jobs and files`() {
        val json = """
            {
                "success": true,
                "connectorStatus": "ONLINE",
                "pendingJobCount": 1,
                "jobs": [
                    {
                        "id": "job_abc123",
                        "title": "Document_Receipt.pdf",
                        "status": "RELEASED",
                        "copies": 2,
                        "color": true,
                        "duplex": false,
                        "pageCount": 4,
                        "files": [
                            {
                                "id": "file_1",
                                "fileName": "Document_Receipt.pdf",
                                "fileSize": 1048576,
                                "mimeType": "application/pdf",
                                "checksumSha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
                                "url": "https://storage.fluxa.com/blobs/file_1"
                            }
                        ]
                    }
                ]
            }
        """.trimIndent()

        val response = gson.fromJson(json, HeartbeatResponse::class.java)
        assertTrue(response.success)
        assertEquals(1, response.pendingJobCount)
        assertEquals(1, response.jobs.size)
        val job = response.jobs.first()
        assertEquals("job_abc123", job.id)
        assertEquals(2, job.copies)
        assertEquals(1, job.files.size)
        assertEquals("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", job.files.first().checksumSha256)
    }

    @Test
    fun `serialize UpdateJobStatusRequest contains expected fields`() {
        val req = UpdateJobStatusRequest(
            connectorId = "conn_123",
            status = "PRINTING",
            notes = "Spooling 4 pages",
            spoolerJobId = "spool_88",
            errorCode = null
        )

        val json = gson.toJson(req)
        assertTrue(json.contains("\"connectorId\":\"conn_123\""))
        assertTrue(json.contains("\"status\":\"PRINTING\""))
        assertTrue(json.contains("\"spoolerJobId\":\"spool_88\""))
    }
}
