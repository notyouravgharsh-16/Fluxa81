package com.fluxa.connector.data.api

import com.fluxa.connector.data.download.FileDownloader
import com.fluxa.connector.util.DiagnosticLogger
import okhttp3.OkHttpClient
import okhttp3.logging.HttpLoggingInterceptor
import retrofit2.Retrofit
import retrofit2.converter.gson.GsonConverterFactory
import java.util.concurrent.TimeUnit

object ApiClientFactory {

    private fun createRedactedLoggingInterceptor(): HttpLoggingInterceptor {
        val logger = HttpLoggingInterceptor.Logger { message ->
            DiagnosticLogger.log(
                level = DiagnosticLogger.Level.INFO,
                component = "HttpClient",
                event = "HTTP_TRACE",
                details = message
            )
        }
        return HttpLoggingInterceptor(logger).apply {
            level = HttpLoggingInterceptor.Level.BASIC
            redactHeader("x-api-key")
            redactHeader("authorization")
            redactHeader("cookie")
            redactHeader("set-cookie")
        }
    }

    fun createOkHttpClient(
        tokenProvider: () -> String?,
        terminalIdProvider: () -> String? = { null },
        allowedOriginProvider: () -> String? = { null }
    ): OkHttpClient {
        return OkHttpClient.Builder()
            .addInterceptor(AuthInterceptor(tokenProvider, terminalIdProvider, allowedOriginProvider))
            .addInterceptor(createRedactedLoggingInterceptor())
            .connectTimeout(30, TimeUnit.SECONDS)
            .readTimeout(60, TimeUnit.SECONDS)
            .writeTimeout(60, TimeUnit.SECONDS)
            .retryOnConnectionFailure(true)
            .build()
    }

    fun create(
        baseUrl: String,
        tokenProvider: () -> String?,
        terminalIdProvider: () -> String? = { null }
    ): FluxaConnectorApi {
        val cleanBaseUrl = if (baseUrl.endsWith("/")) baseUrl else "$baseUrl/"
        val okHttpClient = createOkHttpClient(tokenProvider, terminalIdProvider) { cleanBaseUrl }

        val retrofit = Retrofit.Builder()
            .baseUrl(cleanBaseUrl)
            .client(okHttpClient)
            .addConverterFactory(GsonConverterFactory.create())
            .build()

        return retrofit.create(FluxaConnectorApi::class.java)
    }

    fun createDownloader(
        tokenProvider: () -> String?,
        terminalIdProvider: () -> String? = { null },
        allowedOriginProvider: () -> String? = { null }
    ): FileDownloader {
        val okHttpClient = OkHttpClient.Builder()
            .addNetworkInterceptor(AuthInterceptor(tokenProvider, terminalIdProvider, allowedOriginProvider))
            .addInterceptor(createRedactedLoggingInterceptor())
            .connectTimeout(30, TimeUnit.SECONDS)
            .readTimeout(120, TimeUnit.SECONDS)
            .writeTimeout(60, TimeUnit.SECONDS)
            .retryOnConnectionFailure(true)
            .build()
        return FileDownloader(okHttpClient, allowedOriginProvider)
    }
}
