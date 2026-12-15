package purrchase.sdk

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
data class Entitlement(
    val active: Boolean,
    @SerialName("expires_at") val expiresAt: String? = null, // null = lifetime
    @SerialName("product_id") val productId: String? = null,
    val store: String? = null,
    @SerialName("renewal_margin") val renewalMargin: Boolean = false,
)

@Serializable
data class SubscriptionInfo(
    @SerialName("product_id") val productId: String,
    val store: String,
    val status: String,
    val active: Boolean,
    @SerialName("expires_at") val expiresAt: String? = null,
    @SerialName("auto_renew") val autoRenew: Boolean? = null,
    val environment: String? = null,
)

@Serializable
data class CustomerInfo(
    @SerialName("app_user_id") val appUserId: String,
    val entitlements: Map<String, Entitlement> = emptyMap(),
    val subscriptions: Map<String, SubscriptionInfo> = emptyMap(),
) {
    fun isActive(entitlement: String) = entitlements[entitlement]?.active == true
}

data class LogInResult(val customerInfo: CustomerInfo, val created: Boolean)

/** What the store gave the app after a purchase; the bridge for each store builds one. */
sealed interface Receipt {
    /** `verificationResult.jwsRepresentation` of a StoreKit 2 transaction. */
    data class Apple(val signedTransaction: String) : Receipt
    /** Play Billing purchase token. [productId] is required when [isSubscription] is false. */
    data class Google(val purchaseToken: String, val isSubscription: Boolean = true, val productId: String? = null) : Receipt
}
