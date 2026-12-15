import Foundation
import StoreKit
import UIKit
import PurrchaseCore // Kotlin core: identity, customer cache, purchase queue. Not re-exported: the app sees only this file's types.

/// The SDK. Configure it once at launch, then use `Purrchase.shared`:
///
/// ```swift
/// try Purrchase.configure(apiKey: "pk_…", serverURL: URL(string: "https://<your server>")!)
/// let pro = try await Purrchase.shared.customerInfo().isActive("pro")
/// ```
///
/// Main actor: the Kotlin core must be called from the main thread (Kotlin/Native's default for suspend functions).
/// Purchases: either `purchase(_:)`, or the app buys with StoreKit itself (passing `appAccountToken()`) and the SDK observes:
/// it syncs at configure, when the app returns to the foreground and on every `Transaction.updates`.
@MainActor
public final class Purrchase {
    private static var current: Purrchase?

    /// The configured instance. Calling it before `configure` is a programming error.
    public static var shared: Purrchase {
        guard let s = current else { fatalError("Purrchase.configure(apiKey:serverURL:) must be called first") }
        return s
    }

    public static var isConfigured: Bool { current != nil }

    /// - Parameters:
    ///   - apiKey: the app's public key (`pk_…`); it goes inside the app. A secret `sk_` key throws `.configuration`.
    ///   - serverURL: your server.
    ///   - finishTransactions: `true` only if the app never finishes transactions itself (buys only with `purchase(_:)`): the SDK then
    ///     also finishes those that arrive through `Transaction.updates` once reported. Default `false`: observer mode, the app finishes.
    @discardableResult
    public static func configure(apiKey: String, serverURL: URL, finishTransactions: Bool = false) throws -> Purrchase {
        let core: PurrchaseCore.PurrchaseClient
        do { core = try IosKt.purrchaseConfigure(publicKey: apiKey, baseUrl: serverURL.absoluteString) } catch { throw PurrchaseError(error) }
        current?.stop()
        let s = Purrchase(core: core, finishTransactions: finishTransactions)
        current = s
        return s
    }

    private let core: PurrchaseCore.PurrchaseClient
    private let purchaseSync: PurchaseSync
    private let finishTransactions: Bool
    private var tasks: [Task<Void, Never>] = []
    private var foreground: NSObjectProtocol?

    private init(core: PurrchaseCore.PurrchaseClient, finishTransactions: Bool) {
        self.core = core
        purchaseSync = IosKt.purrchaseSync(subs: core)
        self.finishTransactions = finishTransactions
        tasks.append(Task { [weak self] in _ = try? await self?.syncPurchases() })
        tasks.append(Task { [weak self] in
            for await update in Transaction.updates {
                guard let self else { return }
                await self.observed(update, finish: self.finishTransactions)
            }
        })
        foreground = NotificationCenter.default.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in _ = try? await self?.syncPurchases() }
        }
    }

    private func stop() {
        tasks.forEach { $0.cancel() }
        if let foreground { NotificationCenter.default.removeObserver(foreground) }
    }

    // MARK: Identity

    /// The current customer: the id given to `logIn`, or an anonymous `$anon_…` kept in the Keychain (it survives reinstalls).
    public var appUserID: String { core.appUserId() }
    public var isAnonymous: Bool { PurrchaseCore.PurrchaseClient.companion.isAnonymous(id: appUserID) }

    /// Identifies the customer with your own id. An anonymous customer's purchases move to it.
    public func logIn(_ appUserID: String) async throws -> (customerInfo: CustomerInfo, created: Bool) {
        let r = try await call { try await self.core.logIn(id: appUserID) }
        return (CustomerInfo(r.customerInfo), r.created)
    }

    /// Back to a new anonymous customer.
    @discardableResult
    public func logOut() async throws -> CustomerInfo {
        try await call { try await self.core.logOut() }
        return try await customerInfo()
    }

    /// Pass it to StoreKit when the app buys by itself, so the store's notifications reach this customer:
    /// `product.purchase(options: [.appAccountToken(try await Purrchase.shared.appAccountToken())])`.
    public func appAccountToken() async throws -> UUID {
        let token = try await call { try await self.core.accountToken() }
        guard let uuid = UUID(uuidString: token) else { throw PurrchaseError(.unknown, "The server returned an account token that is not a UUID") }
        return uuid
    }

    // MARK: Customer

    /// Access and subscriptions. Cached for a few minutes; `forceRefresh` asks the server.
    public func customerInfo(forceRefresh: Bool = false) async throws -> CustomerInfo {
        CustomerInfo(try await call { try await self.core.customerInfo(forceRefresh: forceRefresh) })
    }

    /// Custom attributes of the customer (`nil` deletes one).
    public func setAttributes(_ attributes: [String: String?]) async throws {
        let values = attributes.mapValues { $0 as Any? ?? NSNull() }
        try await call { try await self.core.setAttributes(attributes: values) }
    }

    // MARK: Purchases

    /// Buys with StoreKit, reports the purchase to the server and finishes the transaction once the server has it (or it is queued
    /// on a network failure, to be sent later). A purchase the server refuses is left unfinished and thrown.
    /// Unfinished transactions of the same product are reported and finished first: while one exists, StoreKit 2 hands it back
    /// instead of buying (no payment sheet), which would pass an old, maybe expired, transaction for a new purchase.
    public func purchase(_ product: Product, options: Set<Product.PurchaseOption> = []) async throws -> PurchaseResult {
        let token = try await appAccountToken()
        for await pending in Transaction.unfinished {
            guard case .verified(let t) = pending, t.productID == product.id else { continue }
            await observed(pending, finish: true)
        }
        let started = Date()
        let result = try await product.purchase(options: options.union([.appAccountToken(token)]))
        switch result {
        case .success(let verification):
            guard case .verified(let transaction) = verification else {
                throw PurrchaseError(.invalidInput, "StoreKit could not verify the transaction", hint: "The server would refuse it too")
            }
            // An earlier transaction is fine while it still grants access (already subscribed: StoreKit hands back the current one);
            // an expired or revoked one is not a purchase. ponytail: 60 s of slack between StoreKit's purchaseDate and the device clock.
            let stillValid = transaction.revocationDate == nil && (transaction.expirationDate.map { $0 > Date() } ?? true)
            guard transaction.purchaseDate > started.addingTimeInterval(-60) || stillValid else {
                throw PurrchaseError(.storeUnavailable, "StoreKit returned an earlier transaction (\(transaction.id)) instead of a new purchase",
                                hint: "Finish unfinished transactions (or configure with finishTransactions: true) and try again", retryable: true)
            }
            do {
                let info = try await call { try await self.core.reportPurchase(receipt: ReceiptApple(signedTransaction: verification.jwsRepresentation), background: false) }
                await transaction.finish()
                return .purchased(CustomerInfo(info))
            } catch let e as PurrchaseError where e.isRetryable {
                await transaction.finish() // in the core's queue (Keychain), retried by the next call
                throw e
            }
        case .userCancelled: return .userCancelled
        case .pending: return .pending
        @unknown default: return .pending
        }
    }

    /// What the user owns, reported for the current customer. Never takes a purchase from another customer: safe to call any time.
    /// The SDK already calls it at launch and on returning to the foreground.
    @discardableResult
    public func syncPurchases() async throws -> CustomerInfo {
        let owned = await ownedPurchases()
        _ = try await call { try await self.purchaseSync.sync(owned: owned) }
        return try await customerInfo()
    }

    /// The "Restore purchases" button: reports everything the user owns and applies the server's transfer policy, so a purchase
    /// that belongs to another customer may move here (or fail with `.receiptAlreadyInUse`, depending on that policy).
    @discardableResult
    public func restorePurchases() async throws -> CustomerInfo {
        let owned = await ownedPurchases()
        _ = try await call { try await self.purchaseSync.restore(owned: owned) }
        return try await customerInfo(forceRefresh: true)
    }

    private func ownedPurchases() async -> [Owned] {
        await StoreKitReader.ownedTransactions().map { Owned(key: $0.key, receipt: ReceiptApple(signedTransaction: $0.signedTransaction)) }
    }

    /// A transaction that arrived by itself (renewal, Ask to Buy, a purchase on another device, an unfinished one from before).
    private func observed(_ update: VerificationResult<Transaction>, finish: Bool) async {
        guard case .verified(let transaction) = update else { return }
        let owned = Owned(key: String(transaction.originalID), receipt: ReceiptApple(signedTransaction: update.jwsRepresentation))
        do {
            _ = try await call { try await self.purchaseSync.sync(owned: [owned]) }
            if finish { await transaction.finish() }
        } catch {
            // ponytail: not reported to the app; the next sync (foreground, launch) tries again.
        }
    }

    /// Runs a core call and turns its exceptions into `PurrchaseError`.
    private func call<T>(_ body: () async throws -> T) async throws -> T {
        do { return try await body() } catch { throw PurrchaseError(error) }
    }
}

public enum PurchaseResult: Sendable {
    case purchased(CustomerInfo)
    case userCancelled
    /// Waiting for approval (Ask to Buy, SCA). It arrives later through `Transaction.updates`, which the SDK observes.
    case pending
}

// MARK: - Customer

public struct CustomerInfo: Sendable, Equatable {
    public let appUserID: String
    /// By entitlement name (for example "pro").
    public let entitlements: [String: EntitlementInfo]
    /// By product id.
    public let subscriptions: [String: SubscriptionInfo]

    public func isActive(_ entitlement: String) -> Bool { entitlements[entitlement]?.isActive == true }

    init(_ k: PurrchaseCore.CustomerInfo) {
        appUserID = k.appUserId
        entitlements = k.entitlements.mapValues(EntitlementInfo.init)
        subscriptions = k.subscriptions.mapValues(SubscriptionInfo.init)
    }
}

public struct EntitlementInfo: Sendable, Equatable {
    public let isActive: Bool
    /// `nil`: lifetime.
    public let expirationDate: Date?
    public let productIdentifier: String?
    /// "app_store" or "play_store".
    public let store: String?
    /// Active only through the server's optional renewal margin (a store outage), not paid yet.
    public let isInRenewalMargin: Bool

    init(_ k: PurrchaseCore.Entitlement) {
        isActive = k.active
        expirationDate = parseDate(k.expiresAt)
        productIdentifier = k.productId
        store = k.store
        isInRenewalMargin = k.renewalMargin
    }
}

public struct SubscriptionInfo: Sendable, Equatable {
    public let productIdentifier: String
    public let store: String
    /// active, grace_period, billing_retry, cancelled, expired, revoked.
    public let status: String
    public let isActive: Bool
    public let expirationDate: Date?
    public let willRenew: Bool?
    /// "Production" or "Sandbox".
    public let environment: String?

    init(_ k: PurrchaseCore.SubscriptionInfo) {
        productIdentifier = k.productId
        store = k.store
        status = k.status
        isActive = k.active
        expirationDate = parseDate(k.expiresAt)
        willRenew = k.autoRenew?.boolValue
        environment = k.environment
    }
}

private func parseDate(_ s: String?) -> Date? {
    guard let s else { return nil }
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds] // the server writes toISOString(): always milliseconds
    if let d = f.date(from: s) { return d }
    f.formatOptions = [.withInternetDateTime]
    return f.date(from: s)
}

// MARK: - Errors

/// Every failure of the SDK. `hint` says what to do next; `isRetryable`, whether the same call may succeed later.
public struct PurrchaseError: Error, LocalizedError, Sendable {
    public enum Code: String, Sendable {
        case configuration, invalidInput, invalidCredentials, receiptAlreadyInUse, storeUnavailable, network, unknown
    }

    public let code: Code
    public let message: String
    public let hint: String?
    public let isRetryable: Bool

    public var errorDescription: String? { [message, hint].compactMap { $0 }.joined(separator: " — ") }

    init(_ code: Code, _ message: String, hint: String? = nil, retryable: Bool = false) {
        self.code = code; self.message = message; self.hint = hint; self.isRetryable = retryable
    }

    init(_ error: Error) {
        if let e = error as? PurrchaseError { self = e; return }
        guard let k = (error as NSError).userInfo["KotlinException"] as? PurrchaseException else {
            self.init(.unknown, error.localizedDescription); return
        }
        let codes: [String: Code] = ["ConfigurationError": .configuration, "InvalidInput": .invalidInput, "InvalidCredentials": .invalidCredentials,
                                     "ReceiptAlreadyInUse": .receiptAlreadyInUse, "StoreUnavailable": .storeUnavailable, "NetworkError": .network]
        // Kotlin's message already ends with " — hint"; keep the message alone.
        let full = k.message ?? "Unknown error"
        let message = k.hint.map { full.replacingOccurrences(of: " — " + $0, with: "") } ?? full
        self.init(codes[k.code.name] ?? .unknown, message, hint: k.hint, retryable: k.retryable)
    }
}
