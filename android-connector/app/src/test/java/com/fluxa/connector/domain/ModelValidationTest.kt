package com.fluxa.connector.domain

import com.fluxa.connector.data.mock.MockDataProvider
import com.fluxa.connector.domain.model.JobStatus
import com.fluxa.connector.domain.model.PrinterConnectionType
import com.fluxa.connector.domain.model.PrinterStatus
import org.junit.Assert.*
import org.junit.Test

class ModelValidationTest {

    @Test
    fun `mock connector info is populated with valid fields`() {
        val info = MockDataProvider.getSampleConnectorInfo()
        assertTrue(info.connectorId.isNotBlank())
        assertTrue(info.organizationName.isNotBlank())
        assertTrue(info.backendUrl.startsWith("https://"))
    }

    @Test
    fun `mock printers contain valid connection types and non-empty addresses`() {
        val printers = MockDataProvider.getSamplePrinters()
        assertTrue(printers.isNotEmpty())
        for (printer in printers) {
            assertTrue(printer.name.isNotBlank())
            assertTrue(printer.macAddress.isNotBlank())
            assertNotNull(printer.connectionType)
            assertTrue(printer.healthPercent in 0..100)
        }
    }

    @Test
    fun `mock jobs have valid status and page counts`() {
        val jobs = MockDataProvider.getSampleJobs()
        assertTrue(jobs.isNotEmpty())
        for (job in jobs) {
            assertTrue(job.id.startsWith("FLX-"))
            assertTrue(job.copies >= 1)
            assertTrue(job.pages >= 1)
            assertNotNull(job.status)
        }
    }

    @Test
    fun `mock logs contain cloud and spooler components`() {
        val logs = MockDataProvider.getSampleLogs()
        assertTrue(logs.isNotEmpty())
        val components = logs.map { it.component }
        assertTrue(components.contains("HeartbeatSync"))
        assertTrue(components.contains("AndroidSpooler"))
    }
}
