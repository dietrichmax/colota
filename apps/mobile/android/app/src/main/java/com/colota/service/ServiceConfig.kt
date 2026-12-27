/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.service

import android.content.Intent
import android.os.Bundle
import com.Colota.data.DatabaseHelper
import com.Colota.location.LocationAccuracy
import com.Colota.sync.ApiFormat
import com.Colota.sync.PayloadBuilder
import com.facebook.react.bridge.ReadableMap
import org.json.JSONObject

/**
 * Centralized service configuration shared across all native components.
 */
data class ServiceConfig(
    val endpoint: String = "",
    val interval: Long = 5000L,
    val minUpdateDistance: Float = 0f,
    val syncIntervalSeconds: Int = 0,
    val accuracyThreshold: Float = 50.0f,
    val filterInaccurateLocations: Boolean = false,
    val accuracyMode: LocationAccuracy = LocationAccuracy.HIGH,
    val retryIntervalSeconds: Int = 30,
    val isOfflineMode: Boolean = false,
    val syncCondition: String = "any",
    val syncSsid: String = "",
    val fieldMap: String? = null,
    val customFields: String? = null,
    val httpMethod: String = "POST",
    val apiFormat: ApiFormat = ApiFormat.FIELD_MAPPED,
    val overlandBatchSize: Int = 50,
    val sendInRegions: Boolean = false,
    val sendTransitions: Boolean = false
) {
    val payloadFieldMap: Map<String, String> by lazy { PayloadBuilder.parseFieldMap(fieldMap).orEmpty() }
    val payloadCustomFields: Map<String, String> by lazy { PayloadBuilder.parseCustomFields(customFields).orEmpty() }

    /** Geofence data has a shape only in a field-mapped POST body or an Overland batch. */
    private val carriesGeofences: Boolean
        get() = when (apiFormat) {
            ApiFormat.OVERLAND_BATCH -> true
            ApiFormat.FIELD_MAPPED -> httpMethod.equals("POST", ignoreCase = true)
            ApiFormat.TRACCAR_JSON -> false
        }

    val reportsGeofences: Boolean
        get() = sendInRegions && carriesGeofences

    val reportsTransitions: Boolean
        get() = sendTransitions && carriesGeofences

    val followsGeofences: Boolean
        get() = reportsGeofences || reportsTransitions

    companion object {
        internal fun deriveApiFormat(apiTemplate: String, httpMethod: String, dawarichMode: String): ApiFormat = when {
            apiTemplate == "traccar" && httpMethod == "POST" -> ApiFormat.TRACCAR_JSON
            apiTemplate == "overland" -> ApiFormat.OVERLAND_BATCH
            apiTemplate == "dawarich" && dawarichMode == "batch" -> ApiFormat.OVERLAND_BATCH
            else -> ApiFormat.FIELD_MAPPED
        }

        fun fromDatabase(dbHelper: DatabaseHelper): ServiceConfig {
            val saved = dbHelper.getAllSettings()
            val httpMethod = saved["httpMethod"] ?: "POST"
            val apiTemplate = saved["apiTemplate"] ?: ""
            val dawarichMode = saved["dawarichMode"] ?: "single"
            val apiFormat = deriveApiFormat(apiTemplate, httpMethod, dawarichMode)

            return ServiceConfig(
                endpoint = saved["endpoint"] ?: "",
                interval = saved["interval"]?.toLongOrNull() ?: 5000L,
                minUpdateDistance = saved["minUpdateDistance"]?.toFloatOrNull() ?: 0f,
                syncIntervalSeconds = saved["syncInterval"]?.toIntOrNull() ?: 0,
                accuracyThreshold = saved["accuracyThreshold"]?.toFloatOrNull() ?: 50.0f,
                filterInaccurateLocations = saved["filterInaccurateLocations"]?.toBoolean() ?: false,
                accuracyMode = LocationAccuracy.fromWire(saved["accuracyMode"]),
                retryIntervalSeconds = saved["retryInterval"]?.toIntOrNull() ?: 30,
                isOfflineMode = saved["isOfflineMode"]?.toBoolean() ?: false,
                syncCondition = saved["syncCondition"] ?: if (saved["isWifiOnlySync"]?.toBoolean() == true) "wifi_any" else "any",
                syncSsid = saved["syncSsid"] ?: "",
                fieldMap = saved["fieldMap"],
                customFields = saved["customFields"],
                httpMethod = httpMethod,
                apiFormat = apiFormat,
                overlandBatchSize = saved["overlandBatchSize"]?.toIntOrNull()?.coerceIn(1, 500) ?: 50,
                sendInRegions = saved["sendInRegions"]?.toBoolean() ?: false,
                sendTransitions = saved["sendTransitions"]?.toBoolean() ?: false
            )
        }

        fun fromReadableMap(config: ReadableMap, dbHelper: DatabaseHelper): ServiceConfig {
            val dbConfig = fromDatabase(dbHelper)

            val fieldMapJson = config.getMap("fieldMap")?.let { map ->
                val json = JSONObject()
                val iterator = map.keySetIterator()
                while (iterator.hasNextKey()) {
                    val key = iterator.nextKey()
                    map.getString(key)?.let { json.put(key, it) }
                }
                json.toString()
            }

            val customFieldsJson = config.getMap("customFields")?.let { map ->
                val json = JSONObject()
                val iterator = map.keySetIterator()
                while (iterator.hasNextKey()) {
                    val key = iterator.nextKey()
                    map.getString(key)?.let { json.put(key, it) }
                }
                json.toString()
            }

            val httpMethod = config.getStringOrNull("httpMethod") ?: dbConfig.httpMethod
            val apiTemplate = config.getStringOrNull("apiTemplate") ?: ""
            val dawarichMode = config.getStringOrNull("dawarichMode") ?: "single"
            val apiFormat = deriveApiFormat(apiTemplate, httpMethod, dawarichMode)

            return ServiceConfig(
                endpoint = config.getStringOrNull("endpoint") ?: dbConfig.endpoint,
                interval = config.getDoubleOrNull("interval")?.toLong() ?: dbConfig.interval,
                minUpdateDistance = config.getDoubleOrNull("minUpdateDistance")?.toFloat() ?: dbConfig.minUpdateDistance,
                syncIntervalSeconds = config.getIntOrNull("syncInterval") ?: dbConfig.syncIntervalSeconds,
                accuracyThreshold = config.getDoubleOrNull("accuracyThreshold")?.toFloat() ?: dbConfig.accuracyThreshold,
                filterInaccurateLocations = config.getBooleanOrNull("filterInaccurateLocations") ?: dbConfig.filterInaccurateLocations,
                accuracyMode = config.getStringOrNull("accuracyMode")?.let { LocationAccuracy.fromWire(it) } ?: dbConfig.accuracyMode,
                retryIntervalSeconds = config.getIntOrNull("retryInterval") ?: dbConfig.retryIntervalSeconds,
                isOfflineMode = config.getBooleanOrNull("isOfflineMode") ?: dbConfig.isOfflineMode,
                syncCondition = config.getStringOrNull("syncCondition") ?: dbConfig.syncCondition,
                syncSsid = config.getStringOrNull("syncSsid") ?: dbConfig.syncSsid,
                fieldMap = fieldMapJson ?: dbConfig.fieldMap,
                customFields = customFieldsJson ?: dbConfig.customFields,
                httpMethod = httpMethod,
                apiFormat = apiFormat,
                overlandBatchSize = (config.getIntOrNull("overlandBatchSize") ?: dbConfig.overlandBatchSize).coerceIn(1, 500),
                sendInRegions = config.getBooleanOrNull("sendInRegions") ?: dbConfig.sendInRegions,
                sendTransitions = config.getBooleanOrNull("sendTransitions") ?: dbConfig.sendTransitions
            )
        }

        fun fromIntent(intent: Intent, dbHelper: DatabaseHelper): ServiceConfig {
            val extras = intent.extras ?: return fromDatabase(dbHelper)
            val dbConfig = fromDatabase(dbHelper)

            return ServiceConfig(
                endpoint = extras.getString("endpoint") ?: dbConfig.endpoint,
                interval = extras.getLongOrDefault("interval", dbConfig.interval),
                minUpdateDistance = extras.getFloatOrDefault("minUpdateDistance", dbConfig.minUpdateDistance),
                syncIntervalSeconds = extras.getIntOrDefault("syncInterval", dbConfig.syncIntervalSeconds),
                accuracyThreshold = extras.getFloatOrDefault("accuracyThreshold", dbConfig.accuracyThreshold),
                filterInaccurateLocations = extras.getBooleanOrDefault("filterInaccurateLocations", dbConfig.filterInaccurateLocations),
                accuracyMode = if (extras.containsKey("accuracyMode"))
                    LocationAccuracy.fromWire(extras.getString("accuracyMode"))
                else dbConfig.accuracyMode,
                retryIntervalSeconds = extras.getIntOrDefault("retryInterval", dbConfig.retryIntervalSeconds),
                isOfflineMode = extras.getBooleanOrDefault("isOfflineMode", dbConfig.isOfflineMode),
                syncCondition = extras.getStringOrDefault("syncCondition", dbConfig.syncCondition) ?: "any",
                syncSsid = extras.getStringOrDefault("syncSsid", dbConfig.syncSsid) ?: "",
                fieldMap = extras.getStringOrDefault("fieldMap", dbConfig.fieldMap),
                customFields = extras.getStringOrDefault("customFields", dbConfig.customFields),
                httpMethod = extras.getStringOrDefault("httpMethod", dbConfig.httpMethod) ?: "POST",
                apiFormat = if (extras.containsKey("apiFormat"))
                    ApiFormat.fromWire(extras.getString("apiFormat"))
                else dbConfig.apiFormat,
                overlandBatchSize = extras.getIntOrDefault("overlandBatchSize", dbConfig.overlandBatchSize).coerceIn(1, 500),
                sendInRegions = extras.getBooleanOrDefault("sendInRegions", dbConfig.sendInRegions),
                sendTransitions = extras.getBooleanOrDefault("sendTransitions", dbConfig.sendTransitions)
            )
        }
    }

    fun toIntent(intent: Intent): Intent {
        return intent.apply {
            putExtra("interval", interval)
            putExtra("minUpdateDistance", minUpdateDistance)
            putExtra("endpoint", endpoint)
            putExtra("syncInterval", syncIntervalSeconds)
            putExtra("accuracyThreshold", accuracyThreshold)
            putExtra("filterInaccurateLocations", filterInaccurateLocations)
            putExtra("accuracyMode", accuracyMode.wireName)
            putExtra("retryInterval", retryIntervalSeconds)
            putExtra("isOfflineMode", isOfflineMode)
            putExtra("syncCondition", syncCondition)
            putExtra("syncSsid", syncSsid)
            fieldMap?.let { putExtra("fieldMap", it) }
            customFields?.let { putExtra("customFields", it) }
            putExtra("httpMethod", httpMethod)
            putExtra("apiFormat", apiFormat.wireName)
            putExtra("overlandBatchSize", overlandBatchSize)
            putExtra("sendInRegions", sendInRegions)
            putExtra("sendTransitions", sendTransitions)
        }
    }
}

private fun Bundle.getStringOrDefault(key: String, default: String?): String? =
    if (containsKey(key)) getString(key) else default

private fun Bundle.getLongOrDefault(key: String, default: Long): Long =
    if (containsKey(key)) getLong(key) else default

private fun Bundle.getFloatOrDefault(key: String, default: Float): Float =
    if (containsKey(key)) getFloat(key) else default

private fun Bundle.getIntOrDefault(key: String, default: Int): Int =
    if (containsKey(key)) getInt(key) else default

private fun Bundle.getBooleanOrDefault(key: String, default: Boolean): Boolean =
    if (containsKey(key)) getBoolean(key) else default

internal fun ReadableMap.getDoubleOrNull(key: String): Double? =
    if (hasKey(key)) getDouble(key) else null

internal fun ReadableMap.getIntOrNull(key: String): Int? =
    if (hasKey(key)) getInt(key) else null

internal fun ReadableMap.getStringOrNull(key: String): String? =
    if (hasKey(key)) getString(key) else null

internal fun ReadableMap.getBooleanOrNull(key: String): Boolean? =
    if (hasKey(key)) getBoolean(key) else null