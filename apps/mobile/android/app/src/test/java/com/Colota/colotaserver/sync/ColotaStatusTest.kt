package com.Colota.colotaserver.sync

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.Colota.colotaserver.Answer
import com.Colota.colotaserver.RuleServer
import com.Colota.colotaserver.TestAccount
import com.Colota.colotaserver.keys.ColotaKeys
import com.Colota.colotaserver.keys.SeedKeys
import com.Colota.data.ColotaTables
import com.Colota.data.DatabaseHelper
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import kotlin.random.Random

@RunWith(RobolectricTestRunner::class)
class ColotaStatusTest {

    private class FakeKeystore : ColotaKeys.Keystore {
        val keys = mutableMapOf<String, SecretKey>()

        override fun key(alias: String): SecretKey? = keys[alias]

        override fun create(alias: String, needsUnlock: Boolean): SecretKey =
            KeyGenerator.getInstance("AES").apply { init(256) }.generateKey().also { keys[alias] = it }

        override fun delete(alias: String) {
            keys.remove(alias)
        }
    }

    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val day = 20787
    private val account = TestAccount()
    private val phone = account.Phone()
    private val keys = ColotaKeys(context.getSharedPreferences("colota_status_test", Context.MODE_PRIVATE), FakeKeystore())
    private val server = RuleServer(account.id, phone.device, account.keyCheck, account.blockKey)
    private lateinit var db: DatabaseHelper
    private lateinit var sync: ColotaSync

    @Before
    fun setUp() {
        resetSingleton()
        context.deleteDatabase(DatabaseHelper.DATABASE_NAME)
        db = DatabaseHelper.getInstance(context)
        keys.saveSeed(account.seed)
        sync = ColotaSync(db, keys)
        sync.start(account.id, phone.device, account.keyCheck)
    }

    @After
    fun tearDown() {
        server.close()
        db.close()
        resetSingleton()
    }

    @Test
    fun `a stop is kept across restarts until a pass goes through`() {
        sync.recordOutcome(Answer.Refused(409))
        val restarted = ColotaSync(db, keys)
        assertEquals(ColotaStatus.REFUSED to 409, restarted.status()!!.let { it.failure to it.httpStatus })

        restarted.recordOutcome(Answer.Retry(503))
        assertEquals(ColotaStatus.RETRY to 503, restarted.status()!!.let { it.failure to it.httpStatus })
        restarted.recordOutcome(Answer.RateLimited(60))
        assertEquals(ColotaStatus.RATE_LIMITED to null, restarted.status()!!.let { it.failure to it.httpStatus })
        restarted.recordOutcome(Answer.Retry(0), historyMismatch = true)
        assertEquals(ColotaStatus.HISTORY to null, restarted.status()!!.let { it.failure to it.httpStatus })
        restarted.recordOutcome(Answer.Ok(Unit))
        assertEquals(null to null, restarted.status()!!.let { it.failure to it.httpStatus })
    }

    @Test
    fun `a pass that went through on a sync state of another seed sent nothing and says so`() {
        keys.saveSeed(Random(9).nextBytes(SeedKeys.SEED_BYTES))

        sync.recordOutcome(Answer.Ok(Unit))

        assertEquals(ColotaStatus.OTHER_KEYS, sync.status()!!.failure)
    }

    @Test
    fun `the phone ID counts as registered only once the server took it, since before that it refuses a wrapped key`() {
        assertFalse(sync.account()!!.registered)
        assertThrows(IllegalStateException::class.java) { sync.registered(account.Phone("other").device) }

        sync.registered(phone.device)
        assertTrue(ColotaSync(db, keys).account()!!.registered)
    }

    @Test
    fun `a takeover waiting for its switch has no status, since its passes send nothing`() {
        sync.forget()
        sync.startTakeover(account.id, account.Phone("next").device, account.keyCheck, sync.floor())

        assertNull(sync.status())
    }

    @Test
    fun `an outcome that lands after unpairing writes nothing, so no stop comes back`() {
        sync.forget()

        sync.recordOutcome(Answer.Refused(401))

        assertNull(sync.status())
    }

    @Test
    fun `held days are counted by the result that holds them`() = runBlocking {
        for (offset in listOf(3_600L, 86_400 + 3_600L, 2 * 86_400 + 3_600L)) {
            db.saveLocation(latitude = 48.0, longitude = 11.5, timestamp = at(offset))
            server.now = at(offset + 1)
            sync.sync(server.api) { at(offset + 1) }
        }
        // As refused uploads leave them: two days on a full server, one with a block the server can't read.
        db.writableDatabase.execSQL("UPDATE ${ColotaTables.DAYS} SET refused = 'over_quota' WHERE day < ${day + 2}")
        db.writableDatabase.execSQL("UPDATE ${ColotaTables.DAYS} SET refused = 'invalid' WHERE day = ${day + 2}")

        assertEquals(mapOf("over_quota" to 2, "invalid" to 1), sync.status()!!.held)
    }

    private fun at(offset: Long) = day * 86_400L + offset

    private fun resetSingleton() =
        DatabaseHelper::class.java.getDeclaredField("INSTANCE").apply { isAccessible = true }.set(null, null)
}
