package purrchase.sdk

import io.ktor.client.HttpClient
import io.ktor.client.engine.HttpClientEngine
import io.ktor.client.request.header
import io.ktor.client.request.request
import io.ktor.client.request.setBody
import io.ktor.client.statement.HttpResponse
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpMethod
import io.ktor.http.contentType
import io.ktor.http.encodeURLPathPart
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlin.time.Clock
import kotlin.uuid.Uuid

/**
 * The SDK's core: identity, customer info with cache, purchase reporting through a queue, attributes.
 * Build it with [configure]; contract in docs/sdk/contrato.md. Apps use the platform facade instead, `Purrchase` (Android:
 * androidMain/Purrchase.kt; iOS: the PurrchaseKit Swift package), which wires this to the store and to durable storage.
 */
class PurrchaseClient private constructor(
    private val publicKey: String,
    private val baseUrl: String,
    private val store: KeyValueStore,
    private val now: () -> Long,
    private val http: HttpClient,
) {
    companion object {
        private const val STALE_MS = 5 * 60_000L
        private const val K_USER = "subs.user"
        private const val K_TOKEN = "subs.token"
        private const val K_CACHE = "subs.customer"
        private const val K_QUEUE = "subs.queue"
        private val ANON = Regex("""^(\${'$'}anon_[0-9a-fA-F-]{36}|\${'$'}RCAnonymousID:[0-9a-f]{32})$""")
        private val BLOCKED = setOf("null", "none", "nil", "guest", "undefined", "unknown", "anonymous", "-1", "0", "[]", "{}", "[object object]", "no_user", "unidentified", "(null)", "nan")
        private val json = Json { ignoreUnknownKeys = true }

        /** The one setup call. [publicKey] is the app's `pk_…` key; never ship a secret key. */
        @Throws(Exception::class) fun configure(publicKey: String, baseUrl: String, store: KeyValueStore = MemoryStore(), engine: HttpClientEngine? = null, now: () -> Long = { Clock.System.now().toEpochMilliseconds() }): PurrchaseClient {
            if (publicKey.startsWith("sk_")) throw PurrchaseException(ErrorCode.ConfigurationError, "A secret key (sk_…) was given", "Use the public key (pk_…). Secret keys must never ship inside an app.")
            if (!publicKey.startsWith("pk_")) throw PurrchaseException(ErrorCode.ConfigurationError, "Invalid public key", "Pass the app's public key (pk_…); create one with POST /v1/keys {\"kind\":\"pk\"}.")
            if (!Regex("^https?://[^/]+").containsMatchIn(baseUrl)) throw PurrchaseException(ErrorCode.ConfigurationError, "Invalid baseUrl '$baseUrl'", "Use the server's address, e.g. https://subs.example.com")
            val http = if (engine != null) HttpClient(engine) else HttpClient()
            return PurrchaseClient(publicKey, baseUrl.trimEnd('/'), store, now, http)
        }

        fun isAnonymous(id: String) = ANON.matches(id)

        /** Same rules as the server (and RevenueCat): checking here saves a round trip. */
        fun validateUserId(id: String) {
            val ok = id.length in 1..100 && '/' !in id && id.none { it.isISOControl() } && id.lowercase() !in BLOCKED && (!id.startsWith("$") || isAnonymous(id))
            if (!ok) throw PurrchaseException(ErrorCode.InvalidInput, "Invalid app_user_id", "Use 1-100 characters, no '/', not a reserved word like 'null' or 'guest'. Anonymous ids look like \$anon_<uuid>.")
        }
    }

    private val lock = Mutex()

    /** The current customer id: the one given to [logIn], or an anonymous `$anon_<uuid>` created on first use and kept in the store. */
    fun appUserId(): String = store.get(K_USER) ?: "\$anon_${Uuid.random()}".also { store.put(K_USER, it) }

    /** Pass this as `appAccountToken` (Apple) / `obfuscatedAccountId` (Google) when buying, so store notifications reach the right customer. */
    @Throws(Exception::class) suspend fun accountToken(): String = lock.withLock {
        store.get(K_TOKEN) ?: identify(appUserId(), null).token.also { store.put(K_TOKEN, it) }
    }

    @Throws(Exception::class) suspend fun logIn(id: String): LogInResult = lock.withLock {
        validateUserId(id)
        val cur = appUserId()
        val r = identify(id, if (isAnonymous(cur) && cur != id) cur else null)
        store.put(K_USER, id); store.put(K_TOKEN, r.token); store.remove(K_CACHE)
        r.result
    }

    @Throws(Exception::class) suspend fun logOut() = lock.withLock {
        if (isAnonymous(appUserId())) return@withLock // ponytail: RevenueCat errors here; a no-op keeps the anonymous purchases linked
        store.put(K_USER, "\$anon_${Uuid.random()}"); store.remove(K_TOKEN); store.remove(K_CACHE)
    }

    /** Fresh for 5 minutes, then asks the server (ETag, so an unchanged customer costs a 304). Offline, the last answer. */
    @Throws(Exception::class) suspend fun customerInfo(forceRefresh: Boolean = false): CustomerInfo = lock.withLock {
        val u = appUserId()
        val c = loadCache(u)
        if (!forceRefresh && c != null && now() - c.at < STALE_MS) return@withLock json.decodeFromString(c.body)
        try {
            val r = call(HttpMethod.Get, "/v1/customers/${u.encodeURLPathPart()}", etag = c?.etag)
            when {
                r.status.value == 304 && c != null -> { saveCache(u, c.etag, c.body); json.decodeFromString<CustomerInfo>(c.body) }
                r.status.value == 200 -> { val body = r.bodyAsText(); saveCache(u, r.headers[HttpHeaders.ETag], body); json.decodeFromString<CustomerInfo>(body) }
                else -> fail(r)
            }
        } catch (e: PurrchaseException) {
            if (e.retryable && c != null) json.decodeFromString<CustomerInfo>(c.body) else throw e
        }
    }

    /**
     * Tell the server about a purchase the store just completed. Call it BEFORE finishing/acknowledging the transaction.
     * It is queued first: if this throws a [PurrchaseException] with `retryable`, keep the transaction unfinished and call [flushQueue] later.
     * [background] = reported without the user asking (automatic sync): the server then never takes the purchase from another real customer.
     */
    @Throws(Exception::class) suspend fun reportPurchase(receipt: Receipt, background: Boolean = false): CustomerInfo = lock.withLock {
        val item = Queued(Uuid.random().toString(), appUserId(), receipt.toBody(background))
        saveQueue(loadQueue() + item)
        flush(item.id)!!
    }

    /** Retry what is still queued (after a network or store failure). Returns the last customer answer, or null if the queue was empty. */
    @Throws(Exception::class) suspend fun flushQueue(): CustomerInfo? = lock.withLock { flush(null) }

    /**
     * Customer attributes ($email, custom keys…); null deletes. Write-only from the app by design (the key is public).
     * ponytail: not queued offline; a failure is thrown and the app may retry.
     */
    @Throws(Exception::class) suspend fun setAttributes(attributes: Map<String, String?>) = lock.withLock {
        val body = buildJsonObject { put("attributes", buildJsonObject { attributes.forEach { (k, v) -> if (v == null) put(k, JsonNull) else put(k, v) } }) }
        val r = call(HttpMethod.Put, "/v1/customers/${appUserId().encodeURLPathPart()}/attributes", body)
        if (r.status.value != 200) fail(r)
    }

    // ---- internals ----

    private class Identified(val token: String, val result: LogInResult)

    private suspend fun identify(user: String, anonymousId: String?): Identified {
        val r = call(HttpMethod.Post, "/v1/identify", buildJsonObject { put("app_user_id", user); if (anonymousId != null) put("anonymous_id", anonymousId) })
        if (r.status.value != 200) fail(r)
        val text = r.bodyAsText()
        val o = json.parseToJsonElement(text).jsonObject
        return Identified(o["account_token"]!!.jsonPrimitive.content, LogInResult(json.decodeFromString(text), o["created"]?.jsonPrimitive?.booleanOrNull == true))
    }

    /**
     * Sends queued purchases in order. A retryable failure stops there and leaves the rest queued (rethrown if [target] was not reached);
     * any other failure drops that purchase. [target] is the one whose outcome the caller wants.
     * ponytail: head-of-line blocking: one item that keeps failing retryably holds back everything behind it.
     */
    private suspend fun flush(target: String?): CustomerInfo? {
        var last: CustomerInfo? = null
        var targetResult: CustomerInfo? = null
        var targetError: PurrchaseException? = null
        var stuck: PurrchaseException? = null
        for (item in loadQueue()) {
            try {
                val r = call(HttpMethod.Post, "/v1/purchases", JsonObject(item.body.toMutableMap().apply { put("app_user_id", JsonPrimitive(item.user)) }))
                if (r.status.value != 200) fail(r)
                val text = r.bodyAsText()
                last = try { json.decodeFromString<CustomerInfo>(text) } catch (e: SerializationException) {
                    throw PurrchaseException(ErrorCode.Unknown, "Unreadable answer from the server", "Update the SDK or check that baseUrl points at the server.", cause = e)
                }
                if (item.user == appUserId()) saveCache(item.user, null, text) // a purchase must show up in the next customerInfo(), not 5 minutes later
                if (item.id == target) targetResult = last
            } catch (e: PurrchaseException) {
                if (e.retryable) { stuck = e; break }
                if (item.id == target) targetError = e
            }
            saveQueue(loadQueue().filter { it.id != item.id })
        }
        targetError?.let { throw it }
        if (target != null) return targetResult ?: throw (stuck ?: PurrchaseException(ErrorCode.Unknown, "Purchase not registered"))
        return last
    }

    private fun Receipt.toBody(background: Boolean): JsonObject = when (this) {
        is Receipt.Apple -> buildJsonObject { put("store", "app_store"); put("signed_transaction", signedTransaction); if (background) put("background", true) }
        is Receipt.Google -> buildJsonObject {
            put("store", "google_play"); put("purchase_token", purchaseToken); put("kind", if (isSubscription) "subscription" else "product")
            if (productId != null) put("product_id", productId)
            if (background) put("background", true)
        }
    }

    @Serializable private class Queued(val id: String, val user: String, val body: JsonObject)
    @Serializable private class Cached(val user: String, val etag: String?, val body: String, val at: Long)

    private fun loadQueue(): List<Queued> = store.get(K_QUEUE)?.let { json.decodeFromString(ListSerializer(Queued.serializer()), it) } ?: emptyList()
    private fun saveQueue(q: List<Queued>) = if (q.isEmpty()) store.remove(K_QUEUE) else store.put(K_QUEUE, json.encodeToString(ListSerializer(Queued.serializer()), q))
    private fun loadCache(user: String): Cached? = store.get(K_CACHE)?.let { json.decodeFromString<Cached>(it) }?.takeIf { it.user == user }
    private fun saveCache(user: String, etag: String?, body: String) = store.put(K_CACHE, json.encodeToString(Cached.serializer(), Cached(user, etag, body, now())))

    private suspend fun call(method: HttpMethod, path: String, body: JsonObject? = null, etag: String? = null): HttpResponse =
        try {
            http.request(baseUrl + path) {
                this.method = method
                header(HttpHeaders.Authorization, "Bearer $publicKey")
                if (etag != null) header(HttpHeaders.IfNoneMatch, etag)
                if (body != null) { contentType(ContentType.Application.Json); setBody(body.toString()) }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Throwable) {
            throw PurrchaseException(ErrorCode.NetworkError, "Could not reach $baseUrl: ${e.message}", "Check the connection and baseUrl; the call is safe to retry.", true, e)
        }

    private suspend fun fail(r: HttpResponse): Nothing {
        val o = runCatching { json.parseToJsonElement(r.bodyAsText()).jsonObject }.getOrNull()
        val error = o?.get("error")?.jsonPrimitive?.contentOrNull ?: "HTTP ${r.status.value}"
        val hint = o?.get("hint")?.jsonPrimitive?.contentOrNull
        val s = r.status.value
        throw when {
            s == 409 -> PurrchaseException(ErrorCode.ReceiptAlreadyInUse, error, hint)
            s == 503 -> PurrchaseException(ErrorCode.StoreUnavailable, error, hint, retryable = true)
            s == 401 || s == 403 -> PurrchaseException(ErrorCode.InvalidCredentials, error, hint)
            s in 400..499 -> PurrchaseException(ErrorCode.InvalidInput, error, hint)
            s >= 500 -> PurrchaseException(ErrorCode.NetworkError, error, hint, retryable = true)
            else -> PurrchaseException(ErrorCode.Unknown, error, hint)
        }
    }
}
