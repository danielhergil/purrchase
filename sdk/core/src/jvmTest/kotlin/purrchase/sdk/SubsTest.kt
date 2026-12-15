package purrchase.sdk

import io.ktor.client.HttpClient
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.patch
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.contentType
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** Drives the SDK API against the real server (test/sdk-test-server.ts). Needs `node`; fixtures come from `npm test` (pretest). */
class SubsTest {
    private lateinit var proc: Process
    private lateinit var url: String
    private lateinit var pk: String
    private lateinit var sk: String
    private val raw = HttpClient()

    @BeforeTest fun start() {
        val root = File("../..").canonicalFile
        check(File(root, "test/fixtures/root.pem").exists()) { "Missing test fixtures: run `npm test` once in the repo root (its pretest generates them)." }
        proc = ProcessBuilder("node", "--experimental-strip-types", "--no-warnings", "test/sdk-test-server.ts").directory(root).redirectErrorStream(true).start()
        val o = Json.parseToJsonElement(proc.inputStream.bufferedReader().readLine()).jsonObject
        url = "http://127.0.0.1:${o["port"]!!.jsonPrimitive.content}"
        pk = o["pk"]!!.jsonPrimitive.content
        sk = o["sk"]!!.jsonPrimitive.content
    }

    @AfterTest fun stop() { raw.close(); proc.destroy() }

    private fun sdk(store: KeyValueStore = MemoryStore(), base: String = url, now: () -> Long = System::currentTimeMillis) = PurrchaseClient.configure(pk, base, store, now = now)
    private fun mint(id: String, token: String? = null) = runBlocking { raw.get("$url/__mint/apple?id=$id" + (token?.let { "&token=$it" } ?: "")).bodyAsText() }

    @Test fun configureRejectsBadKeysWithAHint() {
        for (bad in listOf("sk_x", "nope")) {
            val e = assertFailsWith<PurrchaseException> { PurrchaseClient.configure(bad, url) }
            assertEquals(ErrorCode.ConfigurationError, e.code)
            assertTrue(e.hint != null)
        }
        assertEquals(ErrorCode.ConfigurationError, assertFailsWith<PurrchaseException> { PurrchaseClient.configure(pk, "no-url") }.code)
    }

    @Test fun anonymousIdIsStableAndLogInRejectsReservedIds() = runBlocking {
        val store = MemoryStore()
        val a = sdk(store).appUserId()
        assertTrue(PurrchaseClient.isAnonymous(a))
        assertEquals(a, sdk(store).appUserId())
        assertEquals(ErrorCode.InvalidInput, assertFailsWith<PurrchaseException> { sdk(store).logIn("guest") }.code)
        assertEquals(a, sdk(store).appUserId()) // a rejected logIn changes nothing
    }

    @Test fun anonymousPurchaseFollowsTheCustomerAtLogIn() = runBlocking {
        val s = sdk()
        val token = s.accountToken()
        val info = s.reportPurchase(Receipt.Apple(mint("7001", token)))
        assertTrue(info.isActive("pro"))
        val r = s.logIn("user-1")
        assertTrue(r.created)
        assertEquals("user-1", s.appUserId())
        assertTrue(r.customerInfo.isActive("pro"))
        assertTrue(s.customerInfo().isActive("pro"))
        s.logOut()
        assertTrue(PurrchaseClient.isAnonymous(s.appUserId()))
        assertFalse(s.customerInfo().isActive("pro")) // new anonymous customer has nothing
    }

    @Test fun customerInfoCachesAndFallsBackOffline() = runBlocking {
        val store = MemoryStore()
        var t = 1_000_000L
        val s = sdk(store, now = { t })
        s.reportPurchase(Receipt.Apple(mint("7002")))
        assertTrue(s.customerInfo(forceRefresh = true).isActive("pro"))
        t += 6 * 60_000 // stale: asks the server again (an unchanged customer is a 304) and still answers
        assertTrue(s.customerInfo().isActive("pro"))
        val offline = sdk(store, base = "http://127.0.0.1:1", now = { t + 6 * 60_000 })
        assertTrue(offline.customerInfo().isActive("pro")) // server unreachable: last answer
        val e = assertFailsWith<PurrchaseException> { sdk(base = "http://127.0.0.1:1").customerInfo() }
        assertEquals(ErrorCode.NetworkError, e.code) // nothing cached: the error, not an invented answer
    }

    @Test fun aPurchaseShowsUpInTheNextCustomerInfoWithoutForcing() = runBlocking {
        val s = sdk()
        assertFalse(s.customerInfo().isActive("pro")) // cached as "nothing"
        s.reportPurchase(Receipt.Apple(mint("7005", s.accountToken())))
        assertTrue(s.customerInfo().isActive("pro")) // fresh cache would otherwise say no for 5 minutes
    }

    @Test fun aStuckOlderPurchaseKeepsTheNewOneRetryable() = runBlocking {
        val store = MemoryStore()
        val offline = sdk(store, base = "http://127.0.0.1:1")
        assertFailsWith<PurrchaseException> { offline.reportPurchase(Receipt.Apple(mint("7006"))) }
        val e = assertFailsWith<PurrchaseException> { offline.reportPurchase(Receipt.Apple(mint("7007"))) }
        assertTrue(e.retryable) // not "Unknown": the app must keep the transaction unfinished
        val info = sdk(store).flushQueue()
        assertTrue(info != null && info.isActive("pro"))
    }

    @Test fun purchaseQueuedWhileOfflineIsSentLater() = runBlocking {
        val store = MemoryStore()
        val offline = sdk(store, base = "http://127.0.0.1:1")
        val tx = mint("7003")
        val e = assertFailsWith<PurrchaseException> { offline.reportPurchase(Receipt.Apple(tx)) }
        assertEquals(ErrorCode.NetworkError, e.code)
        assertTrue(e.retryable)
        val online = sdk(store)
        val info = online.flushQueue()
        assertTrue(info != null && info.isActive("pro"))
        assertEquals(null, online.flushQueue()) // queue is empty now
        assertTrue(online.customerInfo().isActive("pro"))
    }

    @Test fun keepPolicyAnswersReceiptAlreadyInUse() = runBlocking {
        raw.patch("$url/v1/app") { header("Authorization", "Bearer $sk"); contentType(ContentType.Application.Json); setBody("""{"transfer_policy":"keep"}""") }
        val a = sdk(); a.logIn("user-a")
        val b = sdk(); b.logIn("user-b")
        val tx = mint("7004")
        assertTrue(a.reportPurchase(Receipt.Apple(tx)).isActive("pro"))
        val e = assertFailsWith<PurrchaseException> { b.reportPurchase(Receipt.Apple(tx)) }
        assertEquals(ErrorCode.ReceiptAlreadyInUse, e.code)
        assertFalse(e.retryable)
        assertFalse(b.customerInfo(forceRefresh = true).isActive("pro"))
    }

    @Test fun syncReportsNewPurchasesOnceAndKeepsRefusalsFromRepeating() = runBlocking {
        val store = MemoryStore()
        val s = sdk(store)
        val tx = mint("7008", s.accountToken())
        var owned = listOf(Owned("k1", Receipt.Apple(tx)))
        val sync = PurchaseSync(s, object : StoreSource { override suspend fun owned() = owned }, store)
        val info = sync.sync()
        assertTrue(info != null && info.isActive("pro"))
        owned = listOf(Owned("k1", Receipt.Apple("garbage"))) // same key: must not be sent again, or it would fail with InvalidInput
        assertEquals(null, sync.sync())
        owned = listOf(Owned("k2", Receipt.Apple("garbage")))
        assertEquals(ErrorCode.InvalidInput, assertFailsWith<PurrchaseException> { sync.sync() }.code)
        assertEquals(null, sync.sync()) // the refusal was remembered: no hammering the server every resume
    }

    @Test fun autoSyncLeavesAnotherCustomersPurchaseAloneButRestoreTakesIt() = runBlocking {
        val a = sdk(); a.logIn("user-a")
        val tx = mint("7009")
        assertTrue(a.reportPurchase(Receipt.Apple(tx)).isActive("pro"))
        val storeB = MemoryStore()
        val b = sdk(storeB) // a fresh install on the same store account, nobody logged in
        val sync = PurchaseSync(b, object : StoreSource { override suspend fun owned() = listOf(Owned("k", Receipt.Apple(tx))) }, storeB)
        sync.sync() // quiet: it is someone else's purchase
        assertFalse(b.customerInfo(forceRefresh = true).isActive("pro"))
        assertTrue(a.customerInfo(forceRefresh = true).isActive("pro")) // the logged-in customer keeps access
        b.logIn("user-b")
        sync.sync() // still automatic, still leaves it alone
        assertFalse(b.customerInfo(forceRefresh = true).isActive("pro"))
        assertTrue(sync.restore()!!.isActive("pro")) // the user pressed Restore: policy transfer applies
        assertFalse(a.customerInfo(forceRefresh = true).isActive("pro"))
    }

    @Test fun attributesAreWritable() = runBlocking {
        val s = sdk(); s.logIn("user-c")
        s.setAttributes(mapOf("\$email" to "a@b.c", "plan" to "x"))
        assertEquals(ErrorCode.InvalidInput, assertFailsWith<PurrchaseException> { s.setAttributes(mapOf("\$nope" to "x")) }.code)
    }
}
