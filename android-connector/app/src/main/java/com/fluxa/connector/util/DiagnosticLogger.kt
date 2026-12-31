package com.fluxa.connector.util

import android.util.Log
import java.time.Instant

/**
 * Structured diagnostic logger with deterministic secret/token/document redaction.
 * Safe to call in Android runtime as well as local JVM unit tests.
 */
object DiagnosticLogger {

    private const val TAG = "FLUXA_CONNECTOR"

    private val QUERY_SECRET_REGEX = Regex("([?&](?:signature|token|secret|key|x-amz-signature)=)[^&\\s]+", RegexOption.IGNORE_CASE)
    private val FLUXA_TOKEN_REGEX = Regex("(?:fluxa_[a-fA-F0-9]{12,}|FLX-TOK-[A-Za-z0-9_-]+)")
    private val AUTH_HEADER_REGEX = Regex(
        "((?:x-api-key|authorization|cookie|set-cookie)\\s*[:=]\\s*)(?:(Bearer|Basic)\\s+)?[^\\s,;]+",
        RegexOption.IGNORE_CASE
    )

    enum class Level { INFO, WARN, ERROR }

    data class Event(
        val timestamp: String,
        val level: Level,
        val component: String,
        val event: String,
        val jobId: String? = null,
        val connectorId: String? = null,
        val printerId: String? = null,
        val transport: String? = null,
        val currentState: String? = null,
        val previousState: String? = null,
        val errorCategory: String? = null,
        val failureReason: String? = null,
        val details: String? = null
    ) {
        fun toSanitizedLine(): String = buildString {
            append("[")
            append(timestamp)
            append("] ")
            append(level.name)
            append(" ")
            append(component)
            append("/")
            append(event)
            if (!jobId.isNullOrBlank()) append(" jobId=").append(jobId)
            if (!connectorId.isNullOrBlank()) append(" connectorId=").append(connectorId)
            if (!printerId.isNullOrBlank()) append(" printerId=").append(printerId)
            if (!transport.isNullOrBlank()) append(" transport=").append(transport)
            if (!previousState.isNullOrBlank() || !currentState.isNullOrBlank()) {
                append(" state=").append(previousState ?: "?").append("->").append(currentState ?: "?")
            }
            if (!errorCategory.isNullOrBlank()) append(" errorCategory=").append(errorCategory)
            if (!failureReason.isNullOrBlank()) append(" failureReason=\"").append(redact(failureReason)).append("\"")
            if (!details.isNullOrBlank()) append(" details=\"").append(redact(details)).append("\"")
        }
    }

    fun redact(raw: String?): String {
        if (raw.isNullOrEmpty()) return ""
        var cleaned = QUERY_SECRET_REGEX.replace(raw) { "${it.groupValues[1]}[REDACTED]" }
        cleaned = FLUXA_TOKEN_REGEX.replace(cleaned, "[REDACTED_KEY]")
        cleaned = AUTH_HEADER_REGEX.replace(cleaned) {
            val scheme = it.groupValues[2].let { value -> if (value.isEmpty()) "" else "$value " }
            "${it.groupValues[1]}$scheme[REDACTED]"
        }
        return cleaned
    }

    fun log(
        level: Level,
        component: String,
        event: String,
        jobId: String? = null,
        connectorId: String? = null,
        printerId: String? = null,
        transport: String? = null,
        currentState: String? = null,
        previousState: String? = null,
        errorCategory: String? = null,
        failureReason: String? = null,
        details: String? = null
    ): Event {
        val structured = Event(
            timestamp = Instant.now().toString(),
            level = level,
            component = component,
            event = event,
            jobId = jobId,
            connectorId = connectorId,
            printerId = printerId,
            transport = transport,
            currentState = currentState,
            previousState = previousState,
            errorCategory = errorCategory,
            failureReason = failureReason?.let(::redact),
            details = details?.let(::redact)
        )
        val line = structured.toSanitizedLine()
        try {
            when (level) {
                Level.INFO -> Log.i(TAG, line)
                Level.WARN -> Log.w(TAG, line)
                Level.ERROR -> Log.e(TAG, line)
            }
        } catch (_: Throwable) {
            // Ignored under unmocked JVM unit test runtime
        }
        return structured
    }
}
