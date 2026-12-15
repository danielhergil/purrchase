package purrchase.sdk

import platform.Foundation.NSUserDefaults

/**
 * Durable [KeyValueStore] on NSUserDefaults: survives restarts.
 * Not encrypted and wiped with the app. The default is [KeychainStore], which falls back to the same keys here.
 */
class UserDefaultsStore(private val defaults: NSUserDefaults = NSUserDefaults.standardUserDefaults, private val prefix: String = "subs_sdk.") : KeyValueStore {
    override fun get(key: String): String? = defaults.stringForKey(prefix + key)
    override fun put(key: String, value: String) = defaults.setObject(value, prefix + key)
    override fun remove(key: String) = defaults.removeObjectForKey(prefix + key)
}
