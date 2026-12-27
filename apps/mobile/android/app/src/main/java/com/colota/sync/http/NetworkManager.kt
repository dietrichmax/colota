package com.Colota.sync.http

import android.content.Context
import com.Colota.util.AppLogger
import com.Colota.sync.http.tls.ClientCertSslContextProvider
import com.Colota.sync.http.tls.TlsFailure
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.security.UnrecoverableKeyException
import javax.net.ssl.SSLHandshakeException
import com.Colota.network.NetworkMonitor
import com.Colota.sync.PayloadBuilder
import com.Colota.sync.ApiFormat

/**
 * Sends requests to the user's endpoint.
 */
class NetworkManager(private val context: Context, private val networkMonitor: NetworkMonitor) {

    companion object {
        private const val TAG = "NetworkManager"
    }

    // Lazy so existing unit tests that mock Context don't trigger EncryptedSharedPreferences init.
    // Singleton so invalidation propagates between every NetworkManager (foreground service +
    // mTLS bridge module both hold their own NetworkManager).
    private val clientCertProvider by lazy { ClientCertSslContextProvider.getInstance(context) }

    private fun tlsFailureMessage(e: SSLHandshakeException) = TlsFailure.describe(e, clientCertProvider.get() != null)

    /** Call after a client cert or trusted CA change so the next request picks it up. */
    fun invalidateClientCertCache() {
        clientCertProvider.invalidate()
    }

    /**
     * Sends a location payload to the configured endpoint.
     * POST sends JSON in the body; GET appends fields as query parameters.
     */
    suspend fun sendToEndpoint(
        payload: JSONObject,
        endpoint: String,
        extraHeaders: Map<String, String> = emptyMap(),
        httpMethod: String = "POST",
        apiFormat: ApiFormat = ApiFormat.FIELD_MAPPED
    ): BatchResult {
        val result = runRequest(payload, endpoint, extraHeaders, httpMethod) {
            bodyFor(payload, apiFormat, PayloadBuilder.extractEnvelopeCustomFields(payload))
        }
        return logVerdict(result, "Location successfully sent")
    }

    suspend fun sendBatchToEndpoint(
        items: List<JSONObject>,
        customFields: Map<String, String>,
        endpoint: String,
        extraHeaders: Map<String, String> = emptyMap(),
        transitions: List<JSONObject> = emptyList(),
    ): BatchResult {
        val first = items.firstOrNull() ?: transitions.firstOrNull() ?: return BatchResult.Success
        val result = runRequest(first, endpoint, extraHeaders, "POST") {
            PayloadBuilder.buildOverlandBatchPayload(items, customFields, transitions)
        }
        return logVerdict(result, "Batch of ${items.size} sent successfully")
    }

    /** Same as [sendToEndpoint] but returns status + error text instead of a verdict. */
    suspend fun testEndpoint(
        payload: JSONObject,
        endpoint: String,
        extraHeaders: Map<String, String> = emptyMap(),
        httpMethod: String = "POST",
        apiFormat: ApiFormat = ApiFormat.FIELD_MAPPED,
        customFields: Map<String, String> = emptyMap(),
    ): RequestResult = runRequest(payload, endpoint, extraHeaders, httpMethod) { bodyFor(payload, apiFormat, customFields) }

    private fun bodyFor(payload: JSONObject, apiFormat: ApiFormat, customFields: Map<String, String>): JSONObject = when (apiFormat) {
        ApiFormat.TRACCAR_JSON -> PayloadBuilder.buildTraccarJsonPayload(payload)
        ApiFormat.OVERLAND_BATCH -> PayloadBuilder.buildOverlandBatchPayload(listOf(payload), customFields)
        ApiFormat.FIELD_MAPPED -> payload
    }

    private fun logVerdict(result: RequestResult, sentMessage: String): BatchResult {
        if (result.ok) {
            AppLogger.d(TAG, sentMessage)
        } else if (result.errorMessage != null) {
            AppLogger.e(TAG, result.errorMessage, result.cause)
        }
        return if (result.httpStatus == 0) BatchResult.NetworkError else verdictFor(result.httpStatus, result.retryAfterSeconds)
    }

    /** The one request path. [urlSource] fills the variables in the endpoint; [buildBody] runs only once a request can go out. */
    private suspend fun runRequest(
        urlSource: JSONObject,
        endpoint: String,
        extraHeaders: Map<String, String>,
        httpMethod: String,
        buildBody: () -> JSONObject,
    ): RequestResult = withContext(Dispatchers.IO) {
        if (endpoint.isBlank()) {
            return@withContext RequestResult(errorMessage = "Endpoint is empty")
        }
        val resolvedEndpoint = EndpointUrl.resolveUrlVariables(endpoint, urlSource)
        val url = try {
            URL(resolvedEndpoint)
        } catch (_: Exception) {
            return@withContext RequestResult(errorMessage = "Invalid URL: ${AppLogger.maskSensitiveUrlValues(resolvedEndpoint)}")
        }
        if (!UrlSafety.isValidProtocol(resolvedEndpoint)) {
            return@withContext RequestResult(
                errorMessage = "HTTPS is required for public endpoints. HTTP is only allowed for private/local addresses."
            )
        }
        if (!networkMonitor.isNetworkAvailable()) {
            return@withContext RequestResult(errorMessage = "No internet connection")
        }

        val body = buildBody()
        val isGet = httpMethod.equals("GET", ignoreCase = true)
        val targetUrl = if (isGet) {
            val query = PayloadBuilder.buildQueryString(body)
            val separator = if (url.query != null) "&" else "?"
            URL("$resolvedEndpoint$separator$query")
        } else url

        var connection: HttpURLConnection? = null
        try {
            connection = RequestBuilder.open(targetUrl, isGet, extraHeaders) { clientCertProvider.get() }
            RequestBuilder.logRequest(connection, isGet, resolvedEndpoint, targetUrl, body)
            if (!isGet) RequestBuilder.writeBody(connection, body)
            ResponseReader.readResponse(connection)
        } catch (e: SSLHandshakeException) {
            RequestResult(errorMessage = tlsFailureMessage(e), cause = e)
        } catch (e: UnrecoverableKeyException) {
            RequestResult(errorMessage = "Client certificate password is incorrect - re-import the .p12", cause = e)
        } catch (e: java.net.SocketException) {
            val msg = if (UrlSafety.isPrivateHost(url.host ?: "") && e.message?.contains("EPERM") == true) {
                "Local network access denied - grant Local Network Access permission"
            } else "Network error: ${e.message}"
            RequestResult(errorMessage = msg, cause = e)
        } catch (e: java.net.SocketTimeoutException) {
            RequestResult(errorMessage = "Connection timed out", cause = e)
        } catch (e: Exception) {
            RequestResult(errorMessage = "Connection failed: ${e.message ?: e.javaClass.simpleName}", cause = e)
        } finally {
            connection?.disconnect()
        }
    }
}
