/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.pairing

import com.Colota.colotaserver.Answer
import com.Colota.colotaserver.ColotaApi
import com.Colota.colotaserver.format.ColotaObjects
import com.Colota.colotaserver.keys.ColotaKeys
import com.Colota.colotaserver.keys.RecoveryWords
import com.Colota.colotaserver.keys.SeedKeys
import com.Colota.colotaserver.pairedClient
import com.Colota.colotaserver.sync.ColotaSync
import com.Colota.sync.http.UrlSafety
import com.Colota.util.SecureStorageHelper
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_DEVICE_TOKEN
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_SERVER_URL

/**
 * Pairs this phone with a Colota Server and creates a new account there. The server's address and the device token
 * stay out of backups, like the keys they belong to. [api] builds a client for an address and token.
 */
class ColotaPairing(
    private val storage: SecureStorageHelper,
    private val keys: ColotaKeys,
    private val sync: ColotaSync,
    private val api: (baseUrl: String, token: String?) -> ColotaApi
) {

    companion object {
        // Two accounts created at once would leave the seed of one beside the sync state of the other.
        internal val CREATING = Any()
    }

    /**
     * Trades a pairing code for this phone's device token. Throws when the phone is paired already, since a second
     * pairing would drop the token the account's phone ID belongs to, and when [serverUrl] is not one [UrlSafety]
     * allows.
     */
    suspend fun pair(serverUrl: String, code: String, name: String): Answer<Unit> {
        check(storage.getString(KEY_COLOTA_DEVICE_TOKEN) == null) { "Already paired" }
        require(UrlSafety.isHttpsOrLoopback(serverUrl)) { "Not a server address this app may send to" }
        return when (val answer = api(serverUrl, null).pair(code, name)) {
            is Answer.Ok -> {
                storage.commitStrings(
                    mapOf(KEY_COLOTA_SERVER_URL to serverUrl, KEY_COLOTA_DEVICE_TOKEN to answer.value.token)
                )
                Answer.Ok(Unit)
            }
            is Answer.Refused -> answer
            is Answer.RateLimited -> answer
            is Answer.Retry -> answer
        }
    }

    /**
     * Null when the paired account has no keys yet, so this phone creates them; else whether the server holds the seed
     * wrapped with the password: false until the recording phone stores it and again after a password reset, so the
     * phone asks for the password, and true when a new phone takes over with the password alone.
     */
    suspend fun accountKeys(): Answer<Boolean?> {
        val client = checkNotNull(storage.pairedClient(api)) { "Not paired" }
        return when (val answer = client.account()) {
            is Answer.Ok -> Answer.Ok(answer.value.wrappedKey)
            is Answer.Refused -> if (answer.status == 404) Answer.Ok(null) else answer
            is Answer.RateLimited -> answer
            is Answer.Retry -> answer
        }
    }

    /**
     * Creates the account's seed, its account and phone ID and returns the recovery words; the next sync registers
     * them. Call it right after the owner unlocked: it throws `UserNotAuthenticatedException` otherwise, before
     * anything is saved. Throws when the phone isn't paired or has an account already, whose seed it would replace.
     */
    fun createAccount(): List<String> = synchronized(CREATING) {
        checkNotNull(storage.getString(KEY_COLOTA_DEVICE_TOKEN)) { "Not paired" }
        check(!sync.started()) { "This phone has an account" }
        val seed = ColotaObjects.randomBytes(SeedKeys.SEED_BYTES)
        try {
            keys.saveSeed(seed)
            sync.start(ColotaObjects.newId(), ColotaObjects.newId(), SeedKeys.keyCheck(seed))
            RecoveryWords.encode(seed)
        } finally {
            seed.fill(0)
        }
    }

    /** Whether this phone created or took over an account; a takeover that stopped before the switch is retried. */
    fun hasAccount(): Boolean = sync.account()?.switchPending == false

    /**
     * The recovery words, or null when this phone has none, as after removing the screen lock. Call it right after the
     * owner unlocked: it throws `UserNotAuthenticatedException` otherwise.
     */
    fun words(): List<String>? = keys.seed()?.let { seed -> RecoveryWords.encode(seed).also { seed.fill(0) } }
}
