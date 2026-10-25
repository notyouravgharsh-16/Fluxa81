package com.fluxa.connector.pipeline

import com.fluxa.connector.domain.model.JobState
import com.fluxa.connector.domain.model.recoverJobState
import org.junit.Assert.assertEquals
import org.junit.Test

class JobRecoveryTest {
    @Test fun `claimed and processing jobs resume download after process death`() {
        for (status in listOf("RELEASED", "WAITING_FOR_PRINTER", "CLAIMED", "PROCESSING")) {
            assertEquals(JobState.RECEIVED, recoverJobState(status, false, false))
            assertEquals(JobState.RECEIVED, recoverJobState(status, false, true))
            assertEquals(JobState.WAITING_FOR_PRINTER, recoverJobState(status, true, false))
            assertEquals(JobState.READY, recoverJobState(status, true, true))
        }
    }

    @Test fun `submitted jobs cannot be automatically reprinted after restart`() {
        for (status in listOf("PRINT_SUBMITTED", "PRINTING")) {
            assertEquals(JobState.PROCESSING, recoverJobState(status, true, true))
            assertEquals(JobState.PROCESSING, recoverJobState(status, false, false))
        }
        assertEquals(JobState.COMPLETED, recoverJobState("COMPLETED", true, true))
        assertEquals(JobState.FAILED, recoverJobState("FAILED", true, true))
        assertEquals(JobState.FAILED, recoverJobState("STUCK", true, true))
        assertEquals(JobState.CANCELLED, recoverJobState("CANCELLED", true, true))
    }
}
