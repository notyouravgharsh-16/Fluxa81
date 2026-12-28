package com.fluxa.connector.data.storage

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import com.fluxa.connector.util.DiagnosticLogger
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
        private const val DEFAULT_BACKEND_URL = "https://fluxa8.vercel.app"

        private const val KEY_WORKSPACE_TOKEN = "key_workspace_token"
        private const val KEY_ORG_ID = "key_org_id"
        private const val KEY_ORG_NAME = "key_org_name"
        private const val KEY_BACKEND_URL = "key_backend_url"
        private const val KEY_CONNECTOR_ID = "key_connector_id"
        private const val KEY_LAST_SYNC = "key_last_sync"
        private const val KEY_USE_SYSTEM_PRINT_SERVICE = "key_use_system_print_service"
    }
}
