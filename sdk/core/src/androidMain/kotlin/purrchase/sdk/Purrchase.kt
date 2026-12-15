package purrchase.sdk

import android.app.Activity
import android.app.Application
import android.content.Context
import android.os.Bundle
import com.android.billingclient.api.AcknowledgePurchaseParams
import com.android.billingclient.api.BillingClient
import com.android.billingclient.api.BillingClient.BillingResponseCode
import com.android.billingclient.api.BillingFlowParams
import com.android.billingclient.api.BillingResult
import com.android.billingclient.api.ProductDetails
import com.android.billingclient.api.Purchase
import com.android.billingclient.api.QueryProductDetailsParams
import com.android.billingclient.api.acknowledgePurchase
import com.android.billingclient.api.queryProductDetails
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import java.util.concurrent.atomic.AtomicReference
import kotlin.coroutines.resume

/**
 * The SDK for Android, same shape as the iOS one (PurrchaseKit). Configure it once, then use [shared]:
 *
 * ```kotlin
 * Purrchase.configure(context, apiKey = "pk_…", serverUrl = "https://<your server>")
 * val pro = Purrchase.shared.customerInfo().isActive("pro")
 * ```
 *
 * Purchases: either [purchase], or the app buys with its own BillingClient (passing [appAccountToken] as `setObfuscatedAccountId`)
 * and the SDK observes: it syncs at configure and whenever the app returns to the foreground.
 * Every call is `suspend` and safe from any thread; failures are [PurrchaseException] (`code`, `hint`, `retryable`).
 */
class Purrchase private constructor(
    private val app: Application,
    private val core: PurrchaseClient,
    store: KeyValueStore,
    private val finishTransactions: Boolean,
) {
    companion object {
        private val lock = Any()
        @Volatile private var current: Purrchase? = null

        /** The configured instance. Using it before [configure] is a programming error. */
        @JvmStatic val shared: Purrchase
            get() = current ?: error("Purrchase.configure(context, apiKey, serverUrl) must be called first")

        @JvmStatic val isConfigured: Boolean get() = current != null

        /**
         * @param apiKey the app's public key (`pk_…`); it goes inside the app. A secret `sk_` key throws [PurrchaseException]
         *   with [ErrorCode.ConfigurationError].
         * @param finishTransactions `true` only if the app never acknowledges purchases itself (buys only with [purchase]): the SDK
         *   then also acknowledges those Play delivers on its own once reported. Default `false`: observer mode, the app acknowledges.
         *   (The server acknowledges every purchase it processes anyway; this is the client-side backup.)
         */
        @JvmStatic @JvmOverloads
        fun configure(context: Context, apiKey: String, serverUrl: String, finishTransactions: Boolean = false): Purrchase {
            val app = context.applicationContext as Application
            val store = SharedPreferencesStore(app)
            val core = PurrchaseClient.configure(apiKey, serverUrl, store)
            return synchronized(lock) {
                current?.stop()
                Purrchase(app, core, store, finishTransactions).also { current = it; it.start() }
            }
        }
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val waiting = AtomicReference<CompletableDeferred<Pair<BillingResult, List<Purchase>>>?>(null)
    private val billing = PlayBillingSource(app) { result, purchases -> onPurchasesUpdated(result, purchases.orEmpty()) }
    private val purchaseSync = PurchaseSync(core, billing, store)

    private val foreground = object : Application.ActivityLifecycleCallbacks {
        private var started = 0
        private var wasInBackground = false
        override fun onActivityStarted(activity: Activity) {
            if (started++ == 0 && wasInBackground) scope.launch { runCatching { syncPurchases() } }
        }
        override fun onActivityStopped(activity: Activity) { if (--started == 0) wasInBackground = true }
        override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {}
        override fun onActivityResumed(activity: Activity) {}
        override fun onActivityPaused(activity: Activity) {}
        override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
        override fun onActivityDestroyed(activity: Activity) {}
    }

    private fun start() {
        app.registerActivityLifecycleCallbacks(foreground)
        scope.launch { runCatching { syncPurchases() } }
    }

    private fun stop() {
        app.unregisterActivityLifecycleCallbacks(foreground)
        scope.cancel()
        billing.client.endConnection()
    }

    // Identity

    /** The current customer: the id given to [logIn], or an anonymous `$anon_…` kept on the device. */
    val appUserId: String get() = core.appUserId()
    val isAnonymous: Boolean get() = PurrchaseClient.isAnonymous(appUserId)

    /** Identifies the customer with your own id; an anonymous customer's purchases move to it. `val (info, created) = logIn(id)`. */
    suspend fun logIn(appUserId: String): LogInResult = core.logIn(appUserId)

    /** Back to a new anonymous customer. */
    suspend fun logOut(): CustomerInfo {
        core.logOut()
        return customerInfo()
    }

    /** Pass it as `BillingFlowParams.Builder.setObfuscatedAccountId(...)` when the app buys by itself, so Google's notifications reach this customer. */
    suspend fun appAccountToken(): String = core.accountToken()

    // Customer

    /** Access and subscriptions. Cached for a few minutes; [forceRefresh] asks the server. */
    suspend fun customerInfo(forceRefresh: Boolean = false): CustomerInfo = core.customerInfo(forceRefresh)

    /** Custom attributes of the customer (`null` deletes one). */
    suspend fun setAttributes(attributes: Map<String, String?>) = core.setAttributes(attributes)

    // Purchases

    /** The products to show and pass to [purchase] (StoreKit's `Product.products(for:)` on iOS). Ids Play does not know are left out. */
    suspend fun products(productIds: List<String>, productType: String = BillingClient.ProductType.SUBS): List<ProductDetails> {
        billing.connect()
        val list = productIds.map { QueryProductDetailsParams.Product.newBuilder().setProductId(it).setProductType(productType).build() }
        val r = billing.client.queryProductDetails(QueryProductDetailsParams.newBuilder().setProductList(list).build())
        if (r.billingResult.responseCode != BillingResponseCode.OK) throw billingFailure("product query", r.billingResult)
        return r.productDetailsList.orEmpty()
    }

    /**
     * Buys with Play Billing, reports the purchase to the server and acknowledges it once the server has it (or it is queued on a
     * network failure, to be sent later). A purchase the server refuses is left unacknowledged and thrown.
     * @param offerToken the subscription offer; default, the product's first offer. Ignored for one-time products.
     */
    suspend fun purchase(activity: Activity, product: ProductDetails, offerToken: String? = null): PurchaseResult {
        val token = appAccountToken()
        billing.connect()
        val isSubscription = product.productType == BillingClient.ProductType.SUBS
        val productParams = BillingFlowParams.ProductDetailsParams.newBuilder().setProductDetails(product)
        if (isSubscription) {
            val offer = offerToken ?: product.subscriptionOfferDetails?.firstOrNull()?.offerToken
                ?: throw PurrchaseException(ErrorCode.InvalidInput, "${product.productId} has no subscription offer", "Activate a base plan in Play Console.")
            productParams.setOfferToken(offer)
        }
        val params = BillingFlowParams.newBuilder().setProductDetailsParamsList(listOf(productParams.build())).setObfuscatedAccountId(token).build()

        val waiter = CompletableDeferred<Pair<BillingResult, List<Purchase>>>()
        if (!waiting.compareAndSet(null, waiter)) throw PurrchaseException(ErrorCode.InvalidInput, "A purchase is already in progress")
        try {
            val launched = suspendCancellableCoroutine { c -> activity.runOnUiThread { c.resume(billing.client.launchBillingFlow(activity, params)) } }
            val (result, purchases) = if (launched.responseCode == BillingResponseCode.OK) waiter.await() else launched to emptyList()
            return when (result.responseCode) {
                BillingResponseCode.OK -> {
                    val p = purchases.firstOrNull { product.productId in it.products }
                        ?: throw PurrchaseException(ErrorCode.Unknown, "Play reported success without the purchase of ${product.productId}")
                    if (p.purchaseState == Purchase.PurchaseState.PENDING) return PurchaseResult.Pending
                    try {
                        val info = core.reportPurchase(Receipt.Google(p.purchaseToken, isSubscription, product.productId))
                        acknowledge(p)
                        PurchaseResult.Purchased(info)
                    } catch (e: PurrchaseException) {
                        if (e.retryable) acknowledge(p) // in the core's queue, retried by the next call
                        throw e
                    }
                }
                BillingResponseCode.USER_CANCELED -> PurchaseResult.UserCancelled
                BillingResponseCode.ITEM_ALREADY_OWNED -> PurchaseResult.Purchased(syncPurchases()) // already has it: make sure the server does
                else -> throw billingFailure("purchase", result)
            }
        } finally {
            waiting.compareAndSet(waiter, null)
        }
    }

    /** What the user owns, reported for the current customer. Never takes a purchase from another customer: safe to call any time. */
    suspend fun syncPurchases(): CustomerInfo {
        purchaseSync.sync()
        return customerInfo()
    }

    /**
     * The "Restore purchases" button: reports everything the user owns and applies the server's transfer policy, so a purchase that
     * belongs to another customer may move here (or fail with [ErrorCode.ReceiptAlreadyInUse], depending on that policy).
     */
    suspend fun restorePurchases(): CustomerInfo {
        purchaseSync.restore()
        return customerInfo(forceRefresh = true)
    }

    private fun onPurchasesUpdated(result: BillingResult, purchases: List<Purchase>) {
        waiting.get()?.let { if (it.complete(result to purchases)) return }
        // Not from purchase(): a pending purchase that completed, or one made elsewhere while the app runs.
        if (result.responseCode != BillingResponseCode.OK) return
        scope.launch {
            runCatching { purchaseSync.sync() } // ponytail: failures are not reported; the next sync (foreground, launch) tries again
            if (finishTransactions) purchases.filter { it.purchaseState == Purchase.PurchaseState.PURCHASED }.forEach { acknowledge(it) }
        }
    }

    private suspend fun acknowledge(p: Purchase) {
        if (p.isAcknowledged) return
        // ponytail: a failure is ignored; the server acknowledges every purchase it processes, well within Google's 3 days.
        runCatching { billing.client.acknowledgePurchase(AcknowledgePurchaseParams.newBuilder().setPurchaseToken(p.purchaseToken).build()) }
    }

    private fun billingFailure(what: String, r: BillingResult): PurrchaseException {
        val retryable = r.responseCode in setOf(BillingResponseCode.SERVICE_UNAVAILABLE, BillingResponseCode.SERVICE_DISCONNECTED,
            BillingResponseCode.NETWORK_ERROR, BillingResponseCode.ERROR)
        return PurrchaseException(ErrorCode.StoreUnavailable, "Play Billing $what failed (${r.responseCode}: ${r.debugMessage})",
            if (retryable) "Retry later." else "Check the product in Play Console and that the app is installed from a testing track.", retryable)
    }
}

sealed interface PurchaseResult {
    data class Purchased(val customerInfo: CustomerInfo) : PurchaseResult
    data object UserCancelled : PurchaseResult
    /** Waiting for payment or approval. When it completes, the SDK reports it (the listener, or the next sync). */
    data object Pending : PurchaseResult
}
