import SwiftUI
import StoreKit
import PurrchaseKit  // the Swift package at the repository root; the Kotlin core stays inside it

// Test app, mirrors the Android sample (sdk/sample): six buttons, one log. Verified on an iPhone (sandbox purchase, renewal, restore)
// on 14/12/2026 with the Kotlin API; it now uses only the Swift facade, as a third-party app would.

@main
struct SubsTestApp: App {
    var body: some Scene { WindowGroup { ContentView() } }
}

@MainActor
final class Model: ObservableObject {
    @Published var log = ""
    private let productId = "pro_monthly"

    func say(_ s: String) { log += s + "\n"; print(s) } // print: readable with `xcrun simctl launch --console`

    private func ready() -> Purrchase? {
        guard Purrchase.isConfigured else { say("Pulsa primero 1. Start"); return nil }
        return Purrchase.shared
    }

    private func attempt(_ body: () async throws -> Void) async {
        do { try await body() } catch let e as PurrchaseError { say("ERROR \(e.code): \(e.localizedDescription)") } catch { say("ERROR \(error)") }
    }

    /// 1. Start: configure, anonymous id, customer.
    func start() async {
        let env = ProcessInfo.processInfo.environment
        guard let url = env["SUBS_URL"].flatMap(URL.init(string:)), let pk = env["SUBS_PK"], !pk.isEmpty else {
            say("Falta SUBS_URL / SUBS_PK: variables de entorno del esquema (se rellenan al generar el proyecto con xcodegen)"); return
        }
        let s: Purrchase
        do { s = try Purrchase.configure(apiKey: pk, serverURL: url, finishTransactions: true) } // buys only with purchase(_:): the SDK finishes renewals too
        catch { say("ERROR \(error.localizedDescription)"); return }
        say("appUserId=\(s.appUserID) anonymous=\(s.isAnonymous)")
        await show(force: true)
    }

    /// 2. Log in as test-user-1 (merges the anonymous id).
    func logIn() async {
        guard let s = ready() else { return }
        await attempt {
            let r = try await s.logIn("test-user-1")
            say("logIn created=\(r.created) as \(s.appUserID): pro=\(r.customerInfo.isActive("pro"))")
        }
    }

    /// 3. Buy pro_monthly: the SDK buys with the account token, reports it and finishes the transaction.
    func buy() async {
        guard let s = ready() else { return }
        await attempt {
            guard let product = try await Product.products(for: [productId]).first else {
                say("Producto \(productId) no encontrado: ¿está 'Ready to Submit' en App Store Connect y es la cuenta sandbox?"); return
            }
            await describe("antes", product)
            defer { Task { await describe("después", product) } }
            switch try await s.purchase(product) {
            case .purchased(let info): say("buy ok: pro=\(info.isActive("pro"))")
            case .userCancelled: say("cancelada por el usuario")
            case .pending: say("pendiente (Ask to Buy / SCA)")
            }
        }
    }

    /// What StoreKit says about the product: its latest transaction and the subscription state (diagnostics for Buy).
    private func describe(_ when: String, _ product: Product) async {
        let f = ISO8601DateFormatter()
        if let latest = await Transaction.latest(for: product.id), case .verified(let t) = latest {
            say("[\(when)] tx id=\(t.id) original=\(t.originalID) compra=\(f.string(from: t.purchaseDate)) caduca=\(t.expirationDate.map(f.string(from:)) ?? "-") revocada=\(t.revocationDate != nil)")
        } else { say("[\(when)] sin transacción") }
        let states = (try? await product.subscription?.status.map { "\($0.state.rawValue)" }) ?? []
        say("[\(when)] estado suscripción=\(states) (1 suscrito, 2 caducada, 3 reintento, 4 gracia, 5 revocada)")
    }

    /// 4. Sync (automatic): never takes a purchase from another real customer.
    func syncNow() async {
        guard let s = ready() else { return }
        await attempt { say("sync: \(Array(try await s.syncPurchases().entitlements.keys))") }
    }

    /// 5. Restore (explicit): applies the app's transfer policy.
    func restore() async {
        guard let s = ready() else { return }
        await attempt { say("restore: \(Array(try await s.restorePurchases().entitlements.keys))") }
    }

    func all() async {
        await start(); await logIn(); await syncNow(); await restore(); await customer()
        guard let s = ready() else { return }
        await attempt { _ = try await s.logIn("null"); say("ERROR: logIn(\"null\") should have failed") }
        await attempt { let info = try await s.logOut(); say("logOut: \(info.appUserID) anonymous=\(s.isAnonymous) pro=\(info.isActive("pro"))") }
        say("done")
    }

    /// 6. Customer (force refresh).
    func customer() async { await show(force: true) }

    private func show(force: Bool) async {
        guard let s = ready() else { return }
        await attempt {
            let info = try await s.customerInfo(forceRefresh: force)
            let pro = info.entitlements["pro"]
            say("customer: pro=\(info.isActive("pro")) \(Array(info.entitlements.keys)) expires=\(pro?.expirationDate.map { "\($0)" } ?? "-")")
        }
    }
}

struct ContentView: View {
    @StateObject private var m = Model()
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button("1. Start: anonymous id, token, customer") { Task { await m.start() } }
            Button("2. Log in as test user") { Task { await m.logIn() } }
            Button("3. Buy pro_monthly (sandbox purchase)") { Task { await m.buy() } }
            Button("4. Sync (automatic)") { Task { await m.syncNow() } }
            Button("5. Restore") { Task { await m.restore() } }
            Button("6. Customer (force refresh)") { Task { await m.customer() } }
            ScrollView { Text(m.log).font(.system(.footnote, design: .monospaced)).frame(maxWidth: .infinity, alignment: .leading) }
        }
        .buttonStyle(.bordered)
        .padding()
        // From the command line (docs/ios-mac/README.md, "Keychain"): SUBS_AUTOSTART=1 runs button 1 at launch; =all runs every
        // button but Buy, an invalid log in (must fail with invalidInput) and a log out.
        .task {
            switch ProcessInfo.processInfo.environment["SUBS_AUTOSTART"] {
            case "1": await m.start()
            case "all": await m.all()
            default: break
            }
        }
    }
}
