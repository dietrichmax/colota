/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver

import com.Colota.colotaserver.ColotaApi
import com.Colota.util.SecureStorageHelper
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_DEVICE_TOKEN
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_SERVER_URL

/** A client for the paired server with this phone's device token from [api], or null while the phone isn't paired. */
internal fun SecureStorageHelper.pairedClient(api: (baseUrl: String, token: String?) -> ColotaApi): ColotaApi? {
    val url = getString(KEY_COLOTA_SERVER_URL) ?: return null
    val token = getString(KEY_COLOTA_DEVICE_TOKEN) ?: return null
    return api(url, token)
}
