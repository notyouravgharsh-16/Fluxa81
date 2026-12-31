package com.fluxa.connector.data.storage

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import com.fluxa.connector.util.DiagnosticLogger
import java.net.URI
import java.util.Locale
import java.util.UUID

class SecureStorage(context: Context) {

    private val prefs: SharedPreferences

    init {
        prefs = try {
            val masterKey = MasterKey.Builder(context)
                .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
                .build()

            EncryptedSharedPreferences.create(
                context,
                PREFS_FILENAME,
                masterKey,
                EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
            )
        } catch (e: Exception) {
            DiagnosticLogger.log(
                level = DiagnosticLogger.Level.ERROR,
                component = "SecureStorage",
                event = "ENCRYPTED_PREFS_UNAVAILABLE",
                details = "Falling back to private unencrypted SharedPreferences: ${e.javaClass.simpleName}: ${e.message}"
            )
            context.getSharedPreferences(PREFS_FALLBACK_FILENAME, Context.MODE_PRIVATE)
        }

        migrateLegacyBackendUrl()
    }

    private fun migrateLegacyBackendUrl() {
        val current = prefs.getString(KEY_BACKEND_URL, null)
        if (!current.isNullOrBlank()) {
            val migrated = migrateLegacyUrlIfNeeded(current)
            if (migrated != current) {
                prefs.edit()
                    .putString(KEY_BACKEND_URL, migrated)
                    .putBoolean(KEY_LEGACY_URL_MIGRATED, true)
                    .apply()
                DiagnosticLogger.log(
                    level = DiagnosticLogger.Level.INFO,
                    component = "SecureStorage",
                    event = "BACKEND_URL_MIGRATED",
                    details = "Migrated persisted backend URL from legacy host $LEGACY_BACKEND_HOST to $migrated"
                )
                return
            }
        }
        if (!prefs.getBoolean(KEY_LEGACY_URL_MIGRATED, false)) {
            prefs.edit().putBoolean(KEY_LEGACY_URL_MIGRATED, true).apply()
        }
    }

    var workspaceToken: String?
        get() = prefs.getString(KEY_WORKSPACE_TOKEN, null)
        set(value) = prefs.edit().putString(KEY_WORKSPACE_TOKEN, value).apply()

    var organizationId: String?
        get() = prefs.getString(KEY_ORG_ID, null)
        set(value) = prefs.edit().putString(KEY_ORG_ID, value).apply()

    var organizationName: String?
        get() = prefs.getString(KEY_ORG_NAME, "FLUXA Workspace")
        set(value) = prefs.edit().putString(KEY_ORG_NAME, value).apply()

    var backendUrl: String
        get() = prefs.getString(KEY_BACKEND_URL, DEFAULT_BACKEND_URL) ?: DEFAULT_BACKEND_URL
        set(value) = prefs.edit().putString(KEY_BACKEND_URL, value).apply()

    var lastSyncTimestamp: Long
        get() = prefs.getLong(KEY_LAST_SYNC, 0L)
        set(value) = prefs.edit().putLong(KEY_LAST_SYNC, value).apply()

    var useSystemPrintService: Boolean
        get() = prefs.getBoolean(KEY_USE_SYSTEM_PRINT_SERVICE, false)
        set(value) = prefs.edit().putBoolean(KEY_USE_SYSTEM_PRINT_SERVICE, value).apply()

    val connectorId: String
        get() {
            var id = prefs.getString(KEY_CONNECTOR_ID, null)
            if (id.isNullOrBlank()) {
                id = UUID.randomUUID().toString()
                prefs.edit().putString(KEY_CONNECTOR_ID, id).apply()
            }
            return id
        }

    fun saveWorkspaceCredentials(
        token: String,
        orgId: String,
        orgName: String,
        url: String
    ) {
        prefs.edit()
            .putString(KEY_WORKSPACE_TOKEN, token)
            .putString(KEY_ORG_ID, orgId)
            .putString(KEY_ORG_NAME, orgName)
            .putString(KEY_BACKEND_URL, url)
            .putLong(KEY_LAST_SYNC, System.currentTimeMillis())
            .apply()
    }

    fun clearCredentials() {
        prefs.edit()
            .remove(KEY_WORKSPACE_TOKEN)
            .remove(KEY_ORG_ID)
            .remove(KEY_ORG_NAME)
            .apply()
    }

    fun isPaired(): Boolean {
        return !workspaceToken.isNullOrBlank() && !organizationId.isNullOrBlank()
    }

    companion object {
        private const val PREFS_FILENAME = "fluxa_encrypted_prefs"
        private const val PREFS_FALLBACK_FILENAME = "fluxa_standard_prefs"
        const val DEFAULT_BACKEND_URL = "https://fluxa16.vercel.app"
        const val LEGACY_BACKEND_HOST = "fluxa8.vercel.app"

        private const val KEY_WORKSPACE_TOKEN = "key_workspace_token"
        private const val KEY_ORG_ID = "key_org_id"
        private const val KEY_ORG_NAME = "key_org_name"
        private const val KEY_BACKEND_URL = "key_backend_url"
        private const val KEY_CONNECTOR_ID = "key_connector_id"
        private const val KEY_LAST_SYNC = "key_last_sync"
        private const val KEY_USE_SYSTEM_PRINT_SERVICE = "key_use_system_print_service"
        private const val KEY_LEGACY_URL_MIGRATED = "key_legacy_url_migrated_fluxa16"

        internal fun migrateLegacyUrlIfNeeded(raw: String): String {
            val trimmed = raw.trim()
            if (trimmed.isEmpty()) return raw
            val parsedHost = try {
                URI(trimmed).host?.lowercase(Locale.ROOT)
            } catch (_: Exception) {
                null
            }
            return if (parsedHost == LEGACY_BACKEND_HOST) {
                DEFAULT_BACKEND_URL
            } else {
                raw
            }
        }
    }
}
