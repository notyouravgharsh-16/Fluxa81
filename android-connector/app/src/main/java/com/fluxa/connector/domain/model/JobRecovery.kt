package com.fluxa.connector.domain.model

/** Cloud state is not proof of a local download after process death. */
fun recoverJobState(status: String, hasVerifiedSpool: Boolean, printerOnline: Boolean): JobState = when (status.uppercase()) {
    "COMPLETED" -> JobState.COMPLETED
    "FAILED", "STUCK" -> JobState.FAILED
    "CANCELLED" -> JobState.CANCELLED
    // Delivery may already have reached hardware. Do not automatically print it again.
    "PRINT_SUBMITTED", "PRINTING" -> JobState.PROCESSING
    else -> if (hasVerifiedSpool) {
        if (printerOnline) JobState.READY else JobState.WAITING_FOR_PRINTER
    } else JobState.RECEIVED
}

/**
 * Recovers job state using both cloud status and local crash-recovery journal state.
 * When [blockedByLocalDispatch] is true, the job already entered hardware submission and must not auto-reprint.
 */
fun recoverJobState(
    status: String,
    hasVerifiedSpool: Boolean,
    printerOnline: Boolean,
    blockedByLocalDispatch: Boolean
): JobState {
    if (blockedByLocalDispatch && status.uppercase() !in setOf("COMPLETED", "FAILED", "STUCK", "CANCELLED")) {
        return JobState.PROCESSING
    }
    return recoverJobState(status, hasVerifiedSpool, printerOnline)
}
