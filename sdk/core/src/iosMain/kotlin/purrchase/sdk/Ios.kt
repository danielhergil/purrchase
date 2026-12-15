package purrchase.sdk

/**
 * Swift entry points. Kotlin default arguments are not visible from Swift, so these two functions hide them.
 * Built into the PurrchaseCore framework on a Mac and used from Swift by the PurrchaseKit facade (sdk/ios/Sources/PurrchaseKit).
 */
@Throws(Exception::class) // an invalid key must reach Swift's `try`, not abort the app
fun purrchaseConfigure(publicKey: String, baseUrl: String): PurrchaseClient = PurrchaseClient.configure(publicKey, baseUrl, KeychainStore())

/** Observer mode: Swift reads what StoreKit 2 owns and hands it over (`sync(owned)` / `restore(owned)`), so the source has nothing to read. */
fun purrchaseSync(subs: PurrchaseClient): PurchaseSync =
    PurchaseSync(subs, object : StoreSource { override suspend fun owned(): List<Owned> = emptyList() }, KeychainStore())
