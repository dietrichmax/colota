/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.sync.colota

import com.Colota.sync.http.UrlSafety
import com.Colota.util.SecureStorageHelper
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_DEVICE_TOKEN
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_SERVER_URL
import org.bouncycastle.crypto.params.Ed25519PrivateKeyParameters
import java.security.SecureRandom
import java.util.Base64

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
        // Two accounts created at once would leave the words of one beside the card of the other.
        internal val CREATING = Any()
    }

    private val random = SecureRandom()

    /**
     * Trades a pairing code for this phone's device token. Throws when the phone is paired already, since a second
     * pairing would drop the token the account's card belongs to, and when [serverUrl] is not one [UrlSafety] allows.
     */
    suspend fun pair(serverUrl: String, code: String, name: String): Answer<Unit> {
        check(storage.getString(KEY_COLOTA_DEVICE_TOKEN) == null) { "Already paired" }
        require(UrlSafety.isValidProtocol(serverUrl)) { "Not a server address this app may send to" }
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

    /** Whether the paired account has keys already; then this phone takes over from the old one instead. */
    suspend fun accountHasKeys(): Answer<Boolean> {
        val url = checkNotNull(storage.getString(KEY_COLOTA_SERVER_URL)) { "Not paired" }
        return when (val answer = api(url, storage.getString(KEY_COLOTA_DEVICE_TOKEN)).account()) {
            is Answer.Ok -> Answer.Ok(true)
            is Answer.Refused -> when (answer.status) {
                403 -> Answer.Ok(true)
                404 -> Answer.Ok(false)
                else -> answer
            }
            is Answer.RateLimited -> answer
            is Answer.Retry -> answer
        }
    }

    /**
     * Creates the account's keys and this phone's first card and returns the recovery words; the next sync registers
     * the card. Call it right after the owner unlocked: it throws `UserNotAuthenticatedException` otherwise, before
     * anything is saved. Throws when the phone isn't paired or has an account already, whose words it would replace.
     */
    fun createAccount(): List<String> = synchronized(CREATING) {
        checkNotNull(storage.getString(KEY_COLOTA_DEVICE_TOKEN)) { "Not paired" }
        check(!sync.started()) { "This phone has an account" }
        val entropy = randomBytes(32)
        keys.saveWords(entropy)
        val phone = PhoneKeys(randomBytes(32), randomBytes(32))
        keys.savePhone(phone)
        val rootSeed = RecoveryWords.rootSeed(entropy)
        val card = Card(
            account = base64(randomBytes(16)),
            device = base64(randomBytes(16)),
            generation = 1,
            root = base64(Ed25519PrivateKeyParameters(rootSeed, 0).generatePublicKey().encoded),
            recovery = base64(ColotaObjects.readerPublic(RecoveryWords.recoverySeed(entropy))),
            kem = phone.kemPublic(),
            sign = phone.signPublic()
        )
        sync.start(card, card.signed(rootSeed))
        RecoveryWords.encode(entropy)
    }

    /** Whether this phone created or took over an account; a takeover that stopped before the switch is retried. */
    fun hasAccount(): Boolean = sync.started() && sync.pendingSwitch() == null

    /**
     * The recovery words, or null when this phone has none, as after removing the screen lock. Call it right after the
     * owner unlocked: it throws `UserNotAuthenticatedException` otherwise.
     */
    fun words(): List<String>? = keys.words()?.let(RecoveryWords::encode)

    private fun randomBytes(size: Int) = ByteArray(size).also(random::nextBytes)

    private fun base64(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)
}
