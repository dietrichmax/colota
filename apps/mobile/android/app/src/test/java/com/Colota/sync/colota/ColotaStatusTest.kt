package com.Colota.sync.colota

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.Colota.data.ColotaTables
import com.Colota.data.DatabaseHelper
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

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
    private val phone = TestAccount().Phone(1, 10)
    private val keys = ColotaKeys(context.getSharedPreferences("colota_status_test", Context.MODE_PRIVATE), FakeKeystore())
    private val server = RuleServer(phone.card, phone.keys.kem)
    private lateinit var db: DatabaseHelper
    private lateinit var sync: ColotaSync

    @Before
    fun setUp() {
        resetSingleton()
        context.deleteDatabase(DatabaseHelper.DATABASE_NAME)
        db = DatabaseHelper.getInstance(context)
        keys.savePhone(phone.keys)
        sync = ColotaSync(db, keys)
        sync.start(phone.card, phone.bytes)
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
        restarted.recordOutcome(Answer.Ok(Unit))
        assertEquals(null to null, restarted.status()!!.let { it.failure to it.httpStatus })
    }

    @Test
    fun `a pass that went through on another phone's sync state sent nothing and says so`() {
        keys.savePhone(TestAccount().Phone(1, 20).keys)

        sync.recordOutcome(Answer.Ok(Unit))

        assertEquals(ColotaStatus.OTHER_KEYS, sync.status()!!.failure)
    }

    @Test
    fun `reading in the browser shows as on only for the account it was turned on for`() {
        assertNull(sync.status()!!.wrappedAt)
        assertNull("Before the server took the card", sync.registeredCard())
        assertEquals(false, sync.status()!!.registered)

        sync.registered(phone.bytes)
        assertEquals(phone.card.account, sync.registeredCard()!!.account)
        assertEquals(true, sync.status()!!.registered)
        sync.markWrapped(phone.card.account, 1_800_000_000L)
        assertEquals(1_800_000_000L, ColotaSync(db, keys).status()!!.wrappedAt)

        sync.forget()
        assertNull("Unpairing forgets it", sync.status())
        val next = TestAccount().Phone(1, 40, account = "QW5vdGhlciBhY2NvdW50IQ==")
        sync.start(next.card, next.bytes)
        // An answer for the old account that lands after the phone created a new one.
        sync.markWrapped(phone.card.account, 1_800_000_100L)
        assertNull(sync.status()!!.wrappedAt)
    }

    @Test
    fun `a takeover waiting for its switch has no status, since its passes send nothing`() {
        sync.forget()
        val next = TestAccount().Phone(2, 30)
        keys.savePhone(next.keys)
        sync.startSwitch(next.card, next.bytes, sync.floor())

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
