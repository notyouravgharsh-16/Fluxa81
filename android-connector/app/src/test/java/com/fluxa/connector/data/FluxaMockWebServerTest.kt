package com.fluxa.connector.data

import com.fluxa.connector.data.api.ApiClientFactory
import com.fluxa.connector.data.api.FluxaConnectorApi
import com.fluxa.connector.data.api.model.ClaimJobRequest
import com.fluxa.connector.data.api.model.CompositeHeartbeatRequest
import com.fluxa.connector.data.api.model.PrinterCapabilitiesDto
import com.fluxa.connector.data.api.model.PrinterHeartbeatDto
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test

class FluxaMockWebServerTest {

    private lateinit var mockWebServer: MockWebServer
    private lateinit var api: FluxaConnectorApi
    private var testToken: String? = "FLX-TOK-VERIFY-1234"

    @Before
    fun setUp() {
        mockWebServer = MockWebServer()
        mockWebServer.start()

        val baseUrl = mockWebServer.url("/").toString()
        api = ApiClientFactory.create(
            baseUrl = baseUrl,
            tokenProvider = { testToken }
        )
    }

    @After
    fun tearDown() {
        mockWebServer.shutdown()
    }

    @Test
    fun `verifyApiKey sends x-api-key header and parses organization identity on 200 OK`() = runBlocking {
        val jsonResponse = """
            {
                "success": true,
                "organizationId": "org_central_889",
                "organizationName": "Central Apex Print Shop"
            }
        """.trimIndent()

        mockWebServer.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setHeader("Content-Type", "application/json")
                .setBody(jsonResponse)
        )

        val response = api.verifyApiKey()
        assertTrue(response.isSuccessful)
        assertEquals(200, response.code())

        val body = response.body()
        assertNotNull(body)
        assertTrue(body!!.success)
        assertEquals("org_central_889", body.organizationId)
        assertEquals("Central Apex Print Shop", body.organizationName)

        val recordedRequest = mockWebServer.takeRequest()
        assertEquals("/api/v1/connector/verify", recordedRequest.path)
        assertEquals("POST", recordedRequest.method)
        assertEquals("FLX-TOK-VERIFY-1234", recordedRequest.getHeader("x-api-key"))
        assertEquals("application/json", recordedRequest.getHeader("Accept"))
        assertTrue(recordedRequest.getHeader("User-Agent")!!.contains("FLUXA-Android-Connector"))
    }

    @Test
    fun `verifyApiKey handles 401 Unauthorized response`() = runBlocking {
        val jsonResponse = """
            {
                "error": "Invalid API Key"
            }
        """.trimIndent()

        mockWebServer.enqueue(
            MockResponse()
                .setResponseCode(401)
                .setHeader("Content-Type", "application/json")
                .setBody(jsonResponse)
        )

        val response = api.verifyApiKey()
        assertFalse(response.isSuccessful)
        assertEquals(401, response.code())
    }

    @Test
    fun `sendHeartbeat sends composite payload and receives pending jobs`() = runBlocking {
        val jsonResponse = """
            {
                "success": true,
                "connectorStatus": "ONLINE",
                "pendingJobCount": 1,
                "jobs": [
                    {
                        "id": "job_101",
                        "title": "Customer_Order_Slip.pdf",
                        "status": "RELEASED",
                        "copies": 1,
                        "color": false,
                        "duplex": true,
                        "pageCount": 2,
                        "files": [
                            {
                                "id": "f_1",
                                "fileName": "Customer_Order_Slip.pdf",
                                "fileSize": 524288,
                                "mimeType": "application/pdf",
                                "checksumSha256": "abcdef1234567890",
                                "url": "https://fluxa.com/files/download?fileId=f_1"
                            }
                        ]
                    }
                ]
            }
        """.trimIndent()

        mockWebServer.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setHeader("Content-Type", "application/json")
                .setBody(jsonResponse)
        )

        val request = CompositeHeartbeatRequest(
            connectorId = "conn_uuid_999",
            hostname = "Terminal-POS-01",
            ipAddress = "192.168.1.88",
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
                    inkLevel = 90,
                    capabilities = PrinterCapabilitiesDto(
                        protocol = "ESC_POS",
                        bluetoothClassMajor = 1536,
                        bluetoothHasRenderService = true,
                        serviceUuids = listOf("00001101-0000-1000-8000-00805F9B34FB")
                    )
                )
            )
        )

        val response = api.sendHeartbeat(request)
        assertTrue(response.isSuccessful)
        val body = response.body()
        assertNotNull(body)
        assertEquals("ONLINE", body!!.connectorStatus)
        assertEquals(1, body.pendingJobCount)
        assertEquals("job_101", body.jobs.first().id)

        val recordedRequest = mockWebServer.takeRequest()
        assertEquals("/api/v1/connector/heartbeat", recordedRequest.path)
        val requestBody = recordedRequest.body.readUtf8()
        assertTrue(requestBody.contains("\"connectorId\":\"conn_uuid_999\""))
        assertTrue(requestBody.contains("\"macAddress\":\"00:11:22:33:44:55\""))
        assertTrue(requestBody.contains("\"connectionType\":\"BLUETOOTH\""))
        assertTrue(requestBody.contains("\"discoveryId\":\"bt_00:11:22:33:44:55\""))
    }

    @Test
    fun `claimJob handles 409 Conflict when job is claimed by another connector`() = runBlocking {
        val conflictJson = """
            {
                "error": "Job already claimed by another connector",
                "code": "CLAIMED"
            }
        """.trimIndent()

        mockWebServer.enqueue(
            MockResponse()
                .setResponseCode(409)
                .setHeader("Content-Type", "application/json")
                .setBody(conflictJson)
        )

        val response = api.claimJob("job_101", ClaimJobRequest(connectorId = "conn_uuid_999"))
        assertFalse(response.isSuccessful)
        assertEquals(409, response.code())
    }
}
