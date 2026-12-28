package com.fluxa.connector.data.api

import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Interceptor
import okhttp3.Response

/**
 * OkHttp Interceptor that attaches the FLUXA Workspace API Key (x-api-key header)
 * and custom User-Agent only to requests targeting the configured backend origin.
 */
class AuthInterceptor(
    private val tokenProvider: () -> String?,
    private val terminalIdProvider: () -> String? = { null },
    private val allowedOriginProvider: () -> String? = { null }
) : Interceptor {

    private fun isSameOriginAsBackend(request: okhttp3.Request): Boolean {
        val allowedRaw = allowedOriginProvider()?.trim().orEmpty()
        if (allowedRaw.isEmpty()) return true
        val allowed = allowedRaw.toHttpUrlOrNull() ?: return false
        val target = request.url
        return allowed.scheme.equals(target.scheme, ignoreCase = true) &&
            allowed.host.equals(target.host, ignoreCase = true) &&
            allowed.port == target.port
    }

    override fun intercept(chain: Interceptor.Chain): Response {
        val originalRequest = chain.request()
        val builder = originalRequest.newBuilder()
        if (originalRequest.header("Accept") == null) {
            builder.header("Accept", "application/json")
        }
        builder.header("User-Agent", "FLUXA-Android-Connector/1.0.0 (Android; ARM64)")

        if (isSameOriginAsBackend(originalRequest)) {
            val token = tokenProvider()
            if (!token.isNullOrBlank()) {
                builder.header("x-api-key", token)
            }

            val terminalId = terminalIdProvider()
            if (!terminalId.isNullOrBlank()) {
                builder.header("x-terminal-id", terminalId)
                builder.header("x-connector-id", terminalId)
            }
        } else {
            // Strip any credentials when hitting external/presigned storage hosts or redirects.
            builder.removeHeader("x-api-key")
            builder.removeHeader("x-terminal-id")
            builder.removeHeader("x-connector-id")
        }

        return chain.proceed(builder.build())
    }
}
