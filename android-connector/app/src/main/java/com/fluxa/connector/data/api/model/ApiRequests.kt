package com.fluxa.connector.data.api.model

import com.google.gson.annotations.SerializedName

/**
 * Payload sent to POST /api/v1/connector/register to discover/register a printer
 */
data class RegisterPrinterRequest(
    @SerializedName("name") val name: String,
    @SerializedName("macAddress") val macAddress: String,
    @SerializedName("ipAddress") val ipAddress: String? = null,
    @SerializedName("brand") val brand: String? = null,
    @SerializedName("model") val model: String? = null,
    @SerializedName("connectorId") val connectorId: String? = null
)

/**
 * Single printer telemetry snapshot within a composite heartbeat
 */
data class PrinterHeartbeatDto(
    @SerializedName("name") val name: String? = null,
    @SerializedName("macAddress") val macAddress: String,
    @SerializedName("connectionType") val connectionType: String? = null,
    @SerializedName("brand") val brand: String? = null,
    @SerializedName("model") val model: String? = null,
    @SerializedName("ipAddress") val ipAddress: String? = null,
    @SerializedName("discoveryId") val discoveryId: String? = null,
    @SerializedName("status") val status: String, // "ONLINE", "OFFLINE", "BUSY", "ERROR", "MAINTENANCE", "PAUSED"
    @SerializedName("health") val health: String? = "GOOD", // "GOOD", "WARNING", "CRITICAL", "UNKNOWN"
    @SerializedName("inkLevel") val inkLevel: Any? = null,
    @SerializedName("capabilities") val capabilities: PrinterCapabilitiesDto? = null
)

data class PrinterCapabilitiesDto(
    @SerializedName("protocol") val protocol: String? = null,
    @SerializedName("port") val port: Int? = null,
    @SerializedName("resourcePath") val resourcePath: String? = null,
    @SerializedName("secure") val secure: Boolean? = null,
    @SerializedName("documentFormats") val documentFormats: List<String> = emptyList(),
    @SerializedName("bluetoothClassMajor") val bluetoothClassMajor: Int? = null,
    @SerializedName("bluetoothHasRenderService") val bluetoothHasRenderService: Boolean? = null,
    @SerializedName("serviceUuids") val serviceUuids: List<String> = emptyList()
)

/**
 * Payload sent to POST /api/v1/connector/heartbeat for composite connector + printer telemetry
 */
data class CompositeHeartbeatRequest(
    @SerializedName("connectorId") val connectorId: String,
    @SerializedName("hostname") val hostname: String? = null,
    @SerializedName("ipAddress") val ipAddress: String? = null,
    @SerializedName("version") val version: String? = "1.0.0",
    @SerializedName("status") val status: String, // "ONLINE", "OFFLINE", "STARTING", "ERROR", "DEGRADED"
    @SerializedName("printers") val printers: List<PrinterHeartbeatDto> = emptyList()
)

/**
 * Payload sent to POST /api/v1/connector/jobs/{jobId}/claim
 */
data class ClaimJobRequest(
    @SerializedName("connectorId") val connectorId: String,
    @SerializedName("printerId") val printerId: String? = null
)

/**
 * Payload sent to POST /api/v1/connector/jobs/{jobId}/status
 */
data class UpdateJobStatusRequest(
    @SerializedName("connectorId") val connectorId: String,
    @SerializedName("status") val status: String, // "CLAIMED", "PROCESSING", "PRINT_SUBMITTED", "PRINTING", "COMPLETED", "FAILED"
    @SerializedName("notes") val notes: String? = null,
    @SerializedName("printAttemptId") val printAttemptId: String? = null,
    @SerializedName("spoolerJobId") val spoolerJobId: String? = null,
    @SerializedName("errorStage") val errorStage: String? = null, // CLAIM, DOWNLOAD, VERIFY, NORMALIZE, DISCOVERY, SUBMIT, MONITOR, REPORT
    @SerializedName("errorCode") val errorCode: String? = null,
    @SerializedName("completionConfidence") val completionConfidence: String? = null, // VERIFIED_HARDWARE, UNCONFIRMED_TRANSPORT, AMBIGUOUS_AFTER_SUBMIT
    @SerializedName("idempotencyKey") val idempotencyKey: String? = null
)

/**
 * Payload sent to POST /api/v1/connector/jobs/{jobId}/events
 */
data class RecordJobEventRequest(
    @SerializedName("connectorId") val connectorId: String,
    @SerializedName("event") val event: String,
    @SerializedName("metadata") val metadata: Map<String, Any?>? = null,
    @SerializedName("note") val note: String? = null
)
