/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.util

import android.content.Context
import android.content.SharedPreferences
import android.util.Base64
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import org.json.JSONObject

/**
 * Singleton wrapper around EncryptedSharedPreferences for storing
 * sensitive connection data (credentials, tokens, custom headers).
 */
class SecureStorageHelper private constructor(context: Context) {

    companion object {
        private const val TAG = "SecureStorageHelper"
        private const val PREFS_NAME = "colota_secure_prefs"

        const val KEY_AUTH_TYPE = "auth_type"
        const val KEY_USERNAME = "auth_username"
        const val KEY_PASSWORD = "auth_password"
        const val KEY_BEARER_TOKEN = "auth_bearer_token"
        const val KEY_CUSTOM_HEADERS = "custom_headers"
        const val KEY_MTLS_SERVER_CA_B64 = "mtls_server_ca_b64"
        const val KEY_MTLS_KEYCHAIN_ALIAS = "mtls_keychain_alias"
        const val KEY_COLOTA_SERVER_URL = "colota_server_url"
        const val KEY_COLOTA_DEVICE_TOKEN = "colota_device_token"
        const val KEY_COLOTA_LIVE_LINKS = "colota_live_links"
        const val KEY_COLOTA_MAP_LAYERS = "colota_map_layers"
        const val KEY_COLOTA_MAP_LAYER = "colota_map_layer"

        // KEY_MTLS_KEYCHAIN_ALIAS is intentionally excluded: the private key it points at lives in
        // Android KeyChain and can't leave the source device. Re-import the cert on the destination.
        // The Colota Server address, token and live links stay out too: the token's keys never leave the phone.
        // So do its map layers, which belong to that pairing.
        private val BACKED_UP_KEYS = listOf(
            KEY_AUTH_TYPE, KEY_USERNAME, KEY_PASSWORD,
            KEY_BEARER_TOKEN, KEY_CUSTOM_HEADERS,
            KEY_MTLS_SERVER_CA_B64,
        )

        @Volatile
        private var INSTANCE: SecureStorageHelper? = null

        @JvmStatic
        fun getInstance(context: Context): SecureStorageHelper {
            return INSTANCE ?: synchronized(this) {
                INSTANCE ?: SecureStorageHelper(context.applicationContext).also {
                    INSTANCE = it
                }
            }
        }
    }

    private val prefs: SharedPreferences

    init {
        prefs = try {
            createEncryptedPrefs(context)
        } catch (e: Exception) {
            AppLogger.e(TAG, "EncryptedSharedPreferences corrupted, clearing and retrying", e)
            context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit().clear().commit()
            createEncryptedPrefs(context)
        }
    }

    private fun createEncryptedPrefs(context: Context): SharedPreferences {
        val masterKey = MasterKey.Builder(context.applicationContext)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build()

        return EncryptedSharedPreferences.create(
            context.applicationContext,
            PREFS_NAME,
            masterKey,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
        )
    }

    fun getString(key: String, default: String? = null): String? = prefs.getString(key, default)

    fun putString(key: String, value: String) {
        prefs.edit().putString(key, value).apply()
    }

    /** Writes [values] together and before returning, for values that can't be fetched again. */
    fun commitStrings(values: Map<String, String>) {
        val editor = prefs.edit()
        values.forEach { (key, value) -> editor.putString(key, value) }
        check(editor.commit()) { "EncryptedSharedPreferences.commit() returned false" }
    }

    /** Removes [keys] together and before returning. */
    fun commitRemove(keys: Collection<String>) {
        val editor = prefs.edit()
        keys.forEach { editor.remove(it) }
        check(editor.commit()) { "EncryptedSharedPreferences.commit() returned false" }
    }

    fun remove(key: String) {
        prefs.edit().remove(key).apply()
    }

    fun getServerCaBytes(): ByteArray? =
        getString(KEY_MTLS_SERVER_CA_B64, null)?.takeIf { it.isNotBlank() }?.let {
            try { Base64.decode(it, Base64.NO_WRAP) } catch (_: IllegalArgumentException) { null }
        }

    fun setServerCa(bytes: ByteArray) {
        prefs.edit()
            .putString(KEY_MTLS_SERVER_CA_B64, Base64.encodeToString(bytes, Base64.NO_WRAP))
            .apply()
    }

    fun clearServerCa() {
        prefs.edit().remove(KEY_MTLS_SERVER_CA_B64).apply()
    }

    fun getKeyChainAlias(): String? = getString(KEY_MTLS_KEYCHAIN_ALIAS, null)?.takeIf { it.isNotBlank() }

    fun setKeyChainAlias(alias: String) {
        prefs.edit().putString(KEY_MTLS_KEYCHAIN_ALIAS, alias).apply()
    }

    fun clearKeyChainAlias() {
        prefs.edit().remove(KEY_MTLS_KEYCHAIN_ALIAS).apply()
    }

    /**
     * Builds the full set of auth + custom headers for HTTP requests.
     */
    internal fun exportPlaintextForBackup(): Map<String, String> {
        return BACKED_UP_KEYS.mapNotNull { key -> getString(key)?.let { key to it } }.toMap()
    }

    // Clear-then-set so credentials added after the backup don't survive the restore. Sync commit.
    internal fun importPlaintextFromBackup(secrets: Map<String, String>) {
        val editor = prefs.edit()
        BACKED_UP_KEYS.forEach { editor.remove(it) }
        secrets.forEach { (key, value) ->
            if (key in BACKED_UP_KEYS && value.isNotEmpty()) editor.putString(key, value)
        }
        if (!editor.commit()) {
            throw IllegalStateException("EncryptedSharedPreferences.commit() returned false")
        }
    }

    fun getAuthHeaders(): Map<String, String> {
        val headers = mutableMapOf<String, String>()

        when (getString(KEY_AUTH_TYPE, "none")) {
            "basic" -> {
                val user = getString(KEY_USERNAME, "") ?: ""
                val pass = getString(KEY_PASSWORD, "") ?: ""
                if (user.isNotBlank()) {
                    val encoded = Base64.encodeToString(
                        "$user:$pass".toByteArray(),
                        Base64.NO_WRAP
                    )
                    headers["Authorization"] = "Basic $encoded"
                }
            }
            "bearer" -> {
                val token = getString(KEY_BEARER_TOKEN, "") ?: ""
                if (token.isNotBlank()) {
                    headers["Authorization"] = "Bearer $token"
                }
            }
        }

        val customJson = getString(KEY_CUSTOM_HEADERS, null)
        if (!customJson.isNullOrBlank()) {
            try {
                val jsonObj = JSONObject(customJson)
                val keys = jsonObj.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    val v = jsonObj.getString(k)
                    if (k.isNotBlank() && v.isNotBlank()) {
                        headers[k] = v
                    }
                }
            } catch (e: Exception) {
                AppLogger.w(TAG, "Failed to parse custom headers")
            }
        }

        return headers
    }
}
