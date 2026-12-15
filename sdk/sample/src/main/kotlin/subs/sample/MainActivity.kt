package subs.sample

import android.app.Activity
import android.os.Bundle
import android.util.Log
import android.view.ViewGroup
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import purrchase.sdk.PurchaseResult
import purrchase.sdk.Purrchase
import purrchase.sdk.PurrchaseException

/**
 * Test app, mirrors the iOS one (sdk/ios-sample): six buttons, one log, only the `Purrchase` facade (as a third-party app would).
 * Server and key come from the build (-PsubsUrl, -PsubsPk) or from intent extras. From the command line:
 *   adb shell am start -n <applicationId>/subs.sample.MainActivity -e url ... -e pk ... -e auto all
 * auto=1 runs button 1 at launch; auto=all runs every button but Buy, an invalid log in (must fail with InvalidInput) and a log out.
 */
class MainActivity : Activity() {
    private val out = StringBuilder()
    private lateinit var view: TextView
    private val scope = CoroutineScope(Dispatchers.Default)
    private val productId = "pro_monthly"

    private fun say(line: String) { Log.i("SubsSample", line); out.appendLine(line); runOnUiThread { view.text = out } }

    private suspend fun attempt(action: suspend () -> Unit) {
        try { action() } catch (e: PurrchaseException) { say("ERROR ${e.code}: ${e.message}") } catch (e: Throwable) { say("ERROR ${e::class.simpleName}: ${e.message}") }
    }

    private fun button(parent: LinearLayout, label: String, action: suspend () -> Unit) =
        parent.addView(Button(this).apply { text = label; setOnClickListener { scope.launch { attempt(action) } } })

    private fun ready(): Purrchase? = if (Purrchase.isConfigured) Purrchase.shared else { say("Pulsa primero 1. Start"); null }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(24, 24, 24, 24); fitsSystemWindows = true /* ponytail: Android 15+ draws under the status bar */ }
        view = TextView(this)
        val url = intent.getStringExtra("url") ?: BuildConfig.SUBS_URL
        val pk = intent.getStringExtra("pk") ?: BuildConfig.SUBS_PK
        button(root, "1. Start: anonymous id, customer") { start(url, pk) }
        button(root, "2. Log in as test user") { logIn() }
        button(root, "3. Buy pro_monthly (test purchase)") { buy() }
        button(root, "4. Sync (automatic)") { ready()?.let { say("sync: ${it.syncPurchases().entitlements.keys}") } }
        button(root, "5. Restore") { ready()?.let { say("restore: ${it.restorePurchases().entitlements.keys}") } }
        button(root, "6. Customer (force refresh)") { show(force = true) }
        root.addView(ScrollView(this).apply { addView(view) }, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        setContentView(root)
        when (intent.getStringExtra("auto")) {
            "1" -> scope.launch { attempt { start(url, pk) } }
            "all" -> scope.launch { all(url, pk) }
        }
    }

    private suspend fun start(url: String, pk: String) {
        if (url.isEmpty() || pk.isEmpty()) return say("missing url/pk (build with -PsubsUrl/-PsubsPk or pass -e url -e pk)")
        val p = Purrchase.configure(this, pk, url, finishTransactions = true) // buys only with purchase(): the SDK acknowledges too
        say("appUserId=${p.appUserId} anonymous=${p.isAnonymous}")
        show(force = true)
    }

    private suspend fun logIn() {
        val p = ready() ?: return
        val (info, created) = p.logIn("test-user-1")
        say("logIn created=$created as ${p.appUserId}: pro=${info.isActive("pro")}")
    }

    private suspend fun buy() {
        val p = ready() ?: return
        val product = p.products(listOf(productId)).firstOrNull()
            ?: return say("$productId not found in Play (is the subscription active and the app installed from the testing track?)")
        when (val r = p.purchase(this, product)) {
            is PurchaseResult.Purchased -> say("buy ok: pro=${r.customerInfo.isActive("pro")}")
            PurchaseResult.UserCancelled -> say("cancelada por el usuario")
            PurchaseResult.Pending -> say("pendiente")
        }
    }

    private suspend fun show(force: Boolean) {
        val p = ready() ?: return
        val info = p.customerInfo(force)
        say("customer: pro=${info.isActive("pro")} ${info.entitlements.keys} expires=${info.entitlements["pro"]?.expiresAt ?: "-"}")
    }

    private suspend fun all(url: String, pk: String) {
        attempt { start(url, pk) }; attempt { logIn() }
        attempt { ready()?.let { say("sync: ${it.syncPurchases().entitlements.keys}") } }
        attempt { ready()?.let { say("restore: ${it.restorePurchases().entitlements.keys}") } }
        attempt { show(force = true) }
        attempt { ready()?.logIn("null"); say("ERROR: logIn(\"null\") should have failed") }
        attempt { ready()?.let { val info = it.logOut(); say("logOut: ${info.appUserId} anonymous=${it.isAnonymous} pro=${info.isActive("pro")}") } }
        say("done")
    }
}
