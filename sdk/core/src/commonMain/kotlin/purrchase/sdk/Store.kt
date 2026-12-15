package purrchase.sdk

/** Where the SDK keeps its small state (anonymous id, token, cache, queue). Back it with Keychain / Keystore in the apps. */
interface KeyValueStore {
    fun get(key: String): String?
    fun put(key: String, value: String)
    fun remove(key: String)
}

// ponytail: in memory only; durable storage (expect/actual: Keychain, Keystore) comes with the platform bridges.
class MemoryStore : KeyValueStore {
    private val m = HashMap<String, String>()
    override fun get(key: String) = m[key]
    override fun put(key: String, value: String) { m[key] = value }
    override fun remove(key: String) { m.remove(key) }
}
