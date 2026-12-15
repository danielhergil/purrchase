import Foundation
import StoreKit

/// A purchase the user owns right now. `key` is stable across renewals; `signedTransaction` is what the server verifies.
struct OwnedTransaction: Sendable, Hashable {
    /// `originalID`, not `id`: a renewal gets a new `id`, and a changing key would make every renewal look like a new purchase.
    let key: String
    /// `jwsRepresentation` of the StoreKit 2 transaction, for `POST /v1/purchases` (Kotlin: `Receipt.Apple`).
    let signedTransaction: String
}

/// Reads what StoreKit 2 says the user owns; never finishes anything. Used by `Purrchase` (sync and restore).
enum StoreKitReader {
    /// What the user owns now (active subscriptions and non-consumables). Transactions StoreKit cannot verify locally are skipped:
    /// the server would refuse them anyway. Call it on launch, on foreground and after the app's own purchase flow, then hand the
    /// result to the core (Kotlin `PurchaseSync.sync(owned)`).
    static func ownedTransactions() async -> [OwnedTransaction] {
        var byKey: [String: OwnedTransaction] = [:]
        for await result in Transaction.currentEntitlements {
            guard case .verified(let t) = result else { continue }
            let key = String(t.originalID)
            byKey[key] = OwnedTransaction(key: key, signedTransaction: result.jwsRepresentation)
        }
        return Array(byKey.values)
    }
}
