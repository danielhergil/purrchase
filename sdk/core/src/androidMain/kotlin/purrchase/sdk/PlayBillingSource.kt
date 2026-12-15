package purrchase.sdk

import android.content.Context
import com.android.billingclient.api.BillingClient
import com.android.billingclient.api.BillingClientStateListener
import com.android.billingclient.api.BillingResult
import com.android.billingclient.api.PendingPurchasesParams
import com.android.billingclient.api.Purchase
import com.android.billingclient.api.PurchasesUpdatedListener
import com.android.billingclient.api.QueryPurchasesParams
import com.android.billingclient.api.queryPurchasesAsync
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/**
 * Reads what the user owns from Play Billing (subscriptions and one-time products). [Purrchase] also buys through [client]
 * and receives the results in [listener]; an app that buys with its own BillingClient (observer mode) only needs the reading.
 * ponytail: not covered by automated tests (needs a device with Play); the logic around it is, in PurchaseSync.
 */
class PlayBillingSource(context: Context, listener: PurchasesUpdatedListener = PurchasesUpdatedListener { _, _ -> }) : StoreSource {
    internal val client: BillingClient = BillingClient.newBuilder(context.applicationContext)
        .setListener(listener)
        .enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())
        .build()

    private val connecting = Mutex()

    /** Concurrent callers wait for the same connection: a second startConnection while one is pending fails (code 5). */
    internal suspend fun connect() = connecting.withLock {
        if (client.isReady) return@withLock
        suspendCancellableCoroutine { cont ->
            client.startConnection(object : BillingClientStateListener {
                override fun onBillingSetupFinished(r: BillingResult) {
                    if (!cont.isActive) return
                    if (r.responseCode == BillingClient.BillingResponseCode.OK) cont.resume(Unit)
                    else cont.resumeWithException(PurrchaseException(ErrorCode.StoreUnavailable, "Play Billing unavailable (${r.responseCode}: ${r.debugMessage})", "Retry later; check that Google Play is installed and signed in.", retryable = true))
                }
                override fun onBillingServiceDisconnected() {}
            })
        }
    }

    override suspend fun owned(): List<Owned> {
        connect()
        return listOf(BillingClient.ProductType.SUBS, BillingClient.ProductType.INAPP).flatMap { type ->
            val r = client.queryPurchasesAsync(QueryPurchasesParams.newBuilder().setProductType(type).build())
            if (r.billingResult.responseCode != BillingClient.BillingResponseCode.OK)
                throw PurrchaseException(ErrorCode.StoreUnavailable, "Play Billing query failed (${r.billingResult.responseCode})", "Retry later.", retryable = true)
            r.purchasesList.filter { it.purchaseState == Purchase.PurchaseState.PURCHASED } // pending ones grant nothing yet
                .map { Owned(it.purchaseToken, Receipt.Google(it.purchaseToken, type == BillingClient.ProductType.SUBS, it.products.firstOrNull())) }
        }
    }
}
