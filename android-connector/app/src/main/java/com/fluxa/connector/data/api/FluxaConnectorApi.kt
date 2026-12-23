package com.fluxa.connector.data.api

import com.fluxa.connector.data.api.model.*
import retrofit2.Response
import retrofit2.http.*

/**
 * Direct Retrofit interface mapping to FLUXA Cloud Connector endpoints.
 */
interface FluxaConnectorApi {

    @POST("api/v1/connector/verify")
    suspend fun verifyApiKey(): Response<VerifyResponse>

    @POST("api/v1/connector/register")
    suspend fun registerPrinter(
        @Body request: RegisterPrinterRequest
    ): Response<RegisterPrinterResponse>

    @POST("api/v1/connector/heartbeat")
    suspend fun sendHeartbeat(
        @Body request: CompositeHeartbeatRequest
    ): Response<HeartbeatResponse>

    @GET("api/v1/connector/jobs")
    suspend fun getPendingJobs(
        @Query("connectorId") connectorId: String? = null
    ): Response<JobsListResponse>

    @POST("api/v1/connector/jobs/{jobId}/claim")
    suspend fun claimJob(
        @Path("jobId") jobId: String,
        @Body request: ClaimJobRequest
    ): Response<ClaimJobResponse>

    @POST("api/v1/connector/jobs/{jobId}/status")
    suspend fun updateJobStatus(
        @Path("jobId") jobId: String,
        @Body request: UpdateJobStatusRequest
    ): Response<JobStatusResponse>

    @POST("api/v1/connector/jobs/{jobId}/events")
    suspend fun recordJobEvent(
        @Path("jobId") jobId: String,
        @Body request: RecordJobEventRequest
    ): Response<JobEventResponse>
}
