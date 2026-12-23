package com.fluxa.connector.data.api.model

import com.google.gson.annotations.SerializedName

/**
 * Response from POST /api/v1/connector/verify
 */
data class VerifyResponse(
    @SerializedName("success") val success: Boolean = false,
    @SerializedName("organizationId") val organizationId: String? = null,
    @SerializedName("organizationName") val organizationName: String? = null,
    @SerializedName("error") val error: String? = null
)

/**
 * File metadata item returned inside a cloud print job
 */
data class CloudFileDto(
    @SerializedName("id") val id: String,
    @SerializedName("fileName") val fileName: String,
    @SerializedName("fileSize") val fileSize: Long,
    @SerializedName("mimeType") val mimeType: String,
    @SerializedName("checksumSha256") val checksumSha256: String? = null,
    @SerializedName("storageKey") val storageKey: String? = null,
    @SerializedName("url") val url: String? = null
)

/**
 * Attached printer metadata returned inside a cloud print job
 */
data class CloudPrinterDto(
    @SerializedName("id") val id: String,
    @SerializedName("name") val name: String,
    @SerializedName("status") val status: String,
    @SerializedName("macAddress") val macAddress: String? = null,
    @SerializedName("ipAddress") val ipAddress: String? = null,
    @SerializedName("connectorId") val connectorId: String? = null,
    @SerializedName("driver") val driver: String? = null,
    @SerializedName("connectionType") val connectionType: String? = null
)

/**
 * Full print job object returned from cloud polling/heartbeat/claim
 */
data class CloudJobDto(
    @SerializedName("id") val id: String,
    @SerializedName("title") val title: String? = null,
    @SerializedName("status") val status: String,
    @SerializedName("copies") val copies: Int = 1,
    @SerializedName("color") val color: Boolean = false,
    @SerializedName("duplex") val duplex: Boolean = false,
    @SerializedName("pageCount") val pageCount: Int? = 1,
    @SerializedName("estimatedCost") val estimatedCost: Double? = null,
    @SerializedName("printerId") val printerId: String? = null,
    @SerializedName("claimedByConnectorId") val claimedByConnectorId: String? = null,
    @SerializedName("claimExpiresAt") val claimExpiresAt: String? = null,
    @SerializedName("currentPrintAttemptId") val currentPrintAttemptId: String? = null,
    @SerializedName("lastSpoolerJobId") val lastSpoolerJobId: String? = null,
    @SerializedName("fileCount") val fileCount: Int? = null,
    @SerializedName("files") val files: List<CloudFileDto> = emptyList(),
    @SerializedName("printer") val printer: CloudPrinterDto? = null,
    @SerializedName("documentUrl") val documentUrl: String? = null
)

/**
 * Response from POST /api/v1/connector/heartbeat
 */
data class HeartbeatResponse(
    @SerializedName("success") val success: Boolean = false,
    @SerializedName("connectorStatus") val connectorStatus: String? = "ONLINE",
    @SerializedName("pendingJobCount") val pendingJobCount: Int = 0,
    @SerializedName("jobs") val jobs: List<CloudJobDto> = emptyList(),
    @SerializedName("error") val error: String? = null
)

/**
 * Response from GET /api/v1/connector/jobs
 */
data class JobsListResponse(
    @SerializedName("success") val success: Boolean = false,
    @SerializedName("jobs") val jobs: List<CloudJobDto> = emptyList(),
    @SerializedName("error") val error: String? = null
)

/**
 * Response from POST /api/v1/connector/register
 */
data class RegisterPrinterResponse(
    @SerializedName("success") val success: Boolean = false,
    @SerializedName("printer") val printer: CloudPrinterDto? = null,
    @SerializedName("error") val error: String? = null
)

/**
 * Response from POST /api/v1/connector/jobs/{jobId}/claim
 */
data class ClaimJobResponse(
    @SerializedName("success") val success: Boolean = false,
    @SerializedName("job") val job: CloudJobDto? = null,
    @SerializedName("error") val error: String? = null,
    @SerializedName("code") val code: String? = null // e.g. "CLAIMED" on 409 conflict
)

/**
 * Response from POST /api/v1/connector/jobs/{jobId}/status
 */
data class JobStatusResponse(
    @SerializedName("success") val success: Boolean = false,
    @SerializedName("job") val job: CloudJobDto? = null,
    @SerializedName("error") val error: String? = null
)

/**
 * Response from POST /api/v1/connector/jobs/{jobId}/events
 */
data class JobEventResponse(
    @SerializedName("success") val success: Boolean = false,
    @SerializedName("event") val event: Any? = null,
    @SerializedName("error") val error: String? = null
)
