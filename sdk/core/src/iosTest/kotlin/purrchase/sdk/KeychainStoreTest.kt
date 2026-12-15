package purrchase.sdk

import kotlinx.cinterop.ExperimentalForeignApi
import kotlinx.cinterop.ptr
import platform.CoreFoundation.CFDictionaryAddValue
import platform.CoreFoundation.CFDictionaryCreateMutable
import platform.CoreFoundation.CFRelease
import platform.CoreFoundation.kCFTypeDictionaryKeyCallBacks
import platform.CoreFoundation.kCFTypeDictionaryValueCallBacks
import platform.Foundation.NSUserDefaults
import platform.Security.SecItemCopyMatching
import platform.Security.errSecNotAvailable
import platform.Security.kSecClass
import platform.Security.kSecClassGenericPassword
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/**
 * Runs in the simulator (./gradlew :purrchase-core:iosSimulatorArm64Test). Kotlin/Native launches the test binary without an app,
 * where the Keychain answers errSecNotAvailable (-25291): there the UserDefaults fallback is what is checked. The real
 * Keychain (restart and reinstall) is checked with the sample app (docs/ios-mac/README.md, "Keychain").
 */
@OptIn(ExperimentalForeignApi::class)
class KeychainStoreTest {
    private val service = "subs_sdk_test"
    private val defaults = NSUserDefaults(suiteName = "subs_sdk_test")
    private fun store(fallback: NSUserDefaults? = defaults) = KeychainStore(service, fallback)

    private val keychainAvailable: Boolean by lazy {
        val q = CFDictionaryCreateMutable(null, 1, kCFTypeDictionaryKeyCallBacks.ptr, kCFTypeDictionaryValueCallBacks.ptr)
        CFDictionaryAddValue(q, kSecClass, kSecClassGenericPassword)
        val status = SecItemCopyMatching(q, null)
        CFRelease(q)
        status != errSecNotAvailable
    }

    @Test fun putGetRemoveSurviveANewInstance() {
        store().put("k", "héllo\n1"); store().put("k", "héllo\n2") // add, then update
        assertEquals("héllo\n2", store().get("k"))
        assertEquals(!keychainAvailable, defaults.stringForKey("subs_sdk.k") != null, "in UserDefaults only when the Keychain refuses")
        store().put("empty", ""); assertEquals("", store().get("empty")); store().remove("empty")
        store().remove("k")
        assertNull(store().get("k"))
        assertNull(defaults.stringForKey("subs_sdk.k"))
    }

    @Test fun movesUserDefaultsToTheKeychain() {
        store().remove("old")
        defaults.setObject("v1", "subs_sdk.old") // what an older SDK version left
        assertEquals("v1", store().get("old"))
        if (keychainAvailable) {
            assertNull(defaults.stringForKey("subs_sdk.old"), "moved out of UserDefaults")
            assertEquals("v1", store(fallback = null).get("old"))
        } else assertEquals("v1", defaults.stringForKey("subs_sdk.old"), "kept while the Keychain refuses")
        store().remove("old")
        assertNull(store().get("old"))
    }
}
