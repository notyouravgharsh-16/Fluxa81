package com.fluxa.connector.data.api

import okhttp3.Interceptor
import okhttp3.Response

/**
 * OkHttp Interceptor that attaches the FLUXA Workspace API Key (x-api-key header)
 * and custom User-Agent to all outgoing connector requests.
 */
class AuthInterceptor(
    private val tokenProvider: () -> String?,
    private val terminalIdProvider: () -> String? = { null }
) : Interceptor {

    override fun intercept(chain: Interceptor.Chain): Response {
        val originalRequest = chain.request()
        val builder = originalRequest.newBuilder()
        if (originalRequest.header("Accept") == null) {
            builder.header("Accept", "application/json")
        }
        builder.header("User-Agent", "FLUXA-Android-Connector/1.0.0 (Android; ARM64)")

        val token = tokenProvider()
        if (!token.isNullOrBlank()) {
            builder.header("x-api-key", token)
        }
        
        val terminalId = terminalIdProvider()
        if (!terminalId.isNullOrBlank()) {
            builder.header("x-terminal-id", terminalId)
            builder.header("x-connector-id", terminalId)
        }

        return chain.proceed(builder.build())
    }
}
