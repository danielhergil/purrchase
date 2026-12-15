package purrchase.sdk

import kotlinx.cinterop.BetaInteropApi
import kotlinx.cinterop.ExperimentalForeignApi
import kotlinx.cinterop.addressOf
import kotlinx.cinterop.alloc
import kotlinx.cinterop.memScoped
import kotlinx.cinterop.ptr
import kotlinx.cinterop.usePinned
import kotlinx.cinterop.value
import platform.CoreFoundation.CFDictionaryAddValue
import platform.CoreFoundation.CFDictionaryCreateMutable
import platform.CoreFoundation.CFMutableDictionaryRef
import platform.CoreFoundation.CFRelease
import platform.CoreFoundation.CFTypeRef
import platform.CoreFoundation.CFTypeRefVar
import platform.CoreFoundation.kCFBooleanTrue
import platform.CoreFoundation.kCFTypeDictionaryKeyCallBacks
import platform.CoreFoundation.kCFTypeDictionaryValueCallBacks
import platform.Foundation.CFBridgingRelease
import platform.Foundation.CFBridgingRetain
import platform.Foundation.NSData
import platform.Foundation.NSString
import platform.Foundation.NSUTF8StringEncoding
import platform.Foundation.NSUserDefaults
import platform.Foundation.create
import platform.Foundation.dataWithBytes
import platform.Security.SecItemAdd
import platform.Security.SecItemCopyMatching
import platform.Security.SecItemDelete
import platform.Security.SecItemUpdate
import platform.Security.errSecItemNotFound
import platform.Security.errSecSuccess
import platform.Security.kSecAttrAccessible
import platform.Security.kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
import platform.Security.kSecAttrAccount
import platform.Security.kSecAttrService
import platform.Security.kSecClass
import platform.Security.kSecClassGenericPassword
import platform.Security.kSecMatchLimit
import platform.Security.kSecMatchLimitOne
import platform.Security.kSecReturnData
import platform.Security.kSecValueData

/**
 * Durable [KeyValueStore] on the Keychain (generic passwords, one item per key, under [service]).
 * Survives restarts and reinstalls (the anonymous id, the logged-in id and the queue come back); readable after the first unlock
 * (background refresh works) and never leaves the device (`ThisDeviceOnly`: not in backups for other devices nor in iCloud Keychain).
 * Falls back to [UserDefaultsStore]'s place (NSUserDefaults, prefix "subs_sdk."): a value the Keychain refuses (an unsigned
 * build, -25291 with no app, locked before the first unlock) is kept there, and what is found there (an older SDK version,
 * or an earlier refusal) moves to the Keychain on first read. A memory copy keeps the session consistent either way.
 * ponytail: failures are not reported; a value that fell back is not in the Keychain, so it does not survive a reinstall.
 */
@OptIn(ExperimentalForeignApi::class, BetaInteropApi::class)
class KeychainStore(
    private val service: String = "subs_sdk",
    private val fallback: NSUserDefaults? = NSUserDefaults.standardUserDefaults,
    private val fallbackPrefix: String = "subs_sdk.",
) : KeyValueStore {
    private val mem = HashMap<String, String?>()

    override fun get(key: String): String? {
        if (mem.containsKey(key)) return mem[key]
        var v = read(key)
        if (v == null) fallback?.stringForKey(fallbackPrefix + key)?.let { old ->
            v = old
            if (write(key, old)) fallback.removeObjectForKey(fallbackPrefix + key)
        }
        mem[key] = v
        return v
    }

    override fun put(key: String, value: String) {
        mem[key] = value
        if (write(key, value)) return
        // Refused: keep it in the fallback, and drop any older Keychain copy so it cannot win at the next read.
        fallback?.setObject(value, fallbackPrefix + key)
        query(key) { SecItemDelete(it) }
    }

    override fun remove(key: String) {
        mem[key] = null
        fallback?.removeObjectForKey(fallbackPrefix + key)
        query(key) { SecItemDelete(it) }
    }

    private fun read(key: String): String? = memScoped {
        val out = alloc<CFTypeRefVar>()
        val status = query(key, kSecReturnData to kCFBooleanTrue, kSecMatchLimit to kSecMatchLimitOne) { SecItemCopyMatching(it, out.ptr) }
        if (status != errSecSuccess) return null
        val data = CFBridgingRelease(out.value) as? NSData ?: return null
        NSString.create(data, NSUTF8StringEncoding)?.toString()
    }

    /** Update, or add when missing. True when the Keychain has the value. */
    private fun write(key: String, value: String): Boolean {
        val bytes = value.encodeToByteArray()
        val data = bytes.usePinned { NSData.dataWithBytes(if (bytes.isEmpty()) null else it.addressOf(0), bytes.size.toULong()) }
        val cfData = CFBridgingRetain(data)
        try {
            val attrs = dict(kSecValueData to cfData, kSecAttrAccessible to kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly)
            try {
                val updated = query(key) { SecItemUpdate(it, attrs) }
                if (updated == errSecSuccess) return true
                if (updated != errSecItemNotFound) return false
                return query(key, kSecValueData to cfData, kSecAttrAccessible to kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly) { SecItemAdd(it, null) } == errSecSuccess
            } finally { CFRelease(attrs) }
        } finally { CFRelease(cfData) }
    }

    /** Runs [op] with the query for [key] (class, service, account) plus [extra], and frees it. */
    private fun query(key: String, vararg extra: Pair<CFTypeRef?, CFTypeRef?>, op: (CFMutableDictionaryRef?) -> Int): Int {
        val svc = CFBridgingRetain(service)
        val acc = CFBridgingRetain(key)
        val d = dict(kSecClass to kSecClassGenericPassword, kSecAttrService to svc, kSecAttrAccount to acc, *extra)
        try { return op(d) } finally { CFRelease(d); CFRelease(svc); CFRelease(acc) }
    }

    private fun dict(vararg pairs: Pair<CFTypeRef?, CFTypeRef?>): CFMutableDictionaryRef? {
        val d = CFDictionaryCreateMutable(null, pairs.size.toLong(), kCFTypeDictionaryKeyCallBacks.ptr, kCFTypeDictionaryValueCallBacks.ptr)
        pairs.forEach { (k, v) -> CFDictionaryAddValue(d, k, v) }
        return d
    }
}
