package purrchase.sdk

import android.content.Context

/**
 * Durable [KeyValueStore] on the app's private SharedPreferences: survives restarts, so the anonymous id and the purchase queue do too.
 * ponytail: not encrypted and not restored after a reinstall; Keystore encryption and Block Store come later. Nothing here is a secret
 * (the public key ships in the app anyway), but the anonymous id is what links purchases made before logIn.
 */
class SharedPreferencesStore(context: Context, name: String = "subs_sdk") : KeyValueStore {
    private val prefs = context.applicationContext.getSharedPreferences(name, Context.MODE_PRIVATE)
    override fun get(key: String): String? = prefs.getString(key, null)
    override fun put(key: String, value: String) = prefs.edit().putString(key, value).apply()
    override fun remove(key: String) = prefs.edit().remove(key).apply()
}
