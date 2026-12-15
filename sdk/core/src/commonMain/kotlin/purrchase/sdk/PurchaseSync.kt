package purrchase.sdk

/** A purchase the store says the user owns right now. [key] identifies it (Play: the purchase token; iOS: the original transaction id). */
class Owned(val key: String, val receipt: Receipt)

/** What a store bridge provides: the purchases the user currently owns. Android: Play Billing. iOS: StoreKit 2 (Swift). */
interface StoreSource {
    suspend fun owned(): List<Owned>
}

/**
 * Observer mode: the app keeps buying exactly as it does today.
 *  - [sync]: automatic (launch, resume, after the app's own purchase flow). Reports what is new for the current customer and
 *    **never takes a purchase from another real customer**: a fresh install with nobody logged in cannot strip access from the
 *    customer who is. Purchases that belong to someone else are left alone, quietly.
 *  - [restore]: the user pressed "Restore purchases". Reports everything and applies the app's transfer policy.
 * ponytail: the reported-keys list is per customer and only an optimisation (the server is idempotent), so it is never pruned.
 */
class PurchaseSync(private val subs: PurrchaseClient, private val source: StoreSource, private val store: KeyValueStore) {
    @Throws(Exception::class) suspend fun sync(): CustomerInfo? = sync(source.owned())

    /** Same, with the purchases already read: the iOS bridge (Swift, StoreKit 2) reads them and calls this, as Kotlin/Native cannot call StoreKit 2. */
    @Throws(Exception::class) suspend fun sync(owned: List<Owned>): CustomerInfo? {
        val prefix = subs.appUserId() + "\t"
        val done = (store.get(KEY)?.split('\n') ?: emptyList()).filter { it.isNotEmpty() }.toMutableSet()
        var last: CustomerInfo? = subs.flushQueue()
        var failure: PurrchaseException? = null
        for (o in owned) {
            if (prefix + o.key in done) continue
            try { last = subs.reportPurchase(o.receipt, background = true) } catch (e: PurrchaseException) {
                // retryable: queued, the next call flushes it. Someone else's purchase: expected, stay quiet. Anything else: tell the app.
                if (e.code != ErrorCode.ReceiptAlreadyInUse) failure = failure ?: e
            }
            done += prefix + o.key
            store.put(KEY, done.joinToString("\n"))
        }
        failure?.let { throw it }
        return last
    }

    @Throws(Exception::class) suspend fun restore(): CustomerInfo? = restore(source.owned())

    /** Explicit restore with the purchases already read (iOS). Throws [ErrorCode.ReceiptAlreadyInUse] if the policy is `keep` and one belongs to someone else. */
    @Throws(Exception::class) suspend fun restore(owned: List<Owned>): CustomerInfo? {
        var last: CustomerInfo? = subs.flushQueue()
        for (o in owned) last = subs.reportPurchase(o.receipt)
        return last
    }

    private companion object { const val KEY = "subs.synced" }
}
