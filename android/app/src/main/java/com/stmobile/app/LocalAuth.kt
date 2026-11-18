package com.stmobile.app

import android.content.Context
import android.util.Base64
import java.io.File
import java.security.SecureRandom

/**
 * Per-install credentials for the local SillyTavern server.
 *
 * The server only listens on 127.0.0.1, but every app on the phone can reach 127.0.0.1.
 * Basic auth with a random password that only this app knows keeps other apps out.
 * The WebView answers the auth challenge itself, so the user never sees a login prompt.
 */
object LocalAuth {
    const val USER = "stmobile"

    @Volatile private var cached: String? = null

    fun password(ctx: Context): String {
        cached?.let { return it }
        synchronized(this) {
            cached?.let { return it }
            // Test builds for the emulator smoke test use a fixed password so the script can log in.
            val fixed = BuildConfig.TEST_AUTH_PASSWORD
            val pw = if (fixed.isNotEmpty()) fixed else {
                val f = File(ctx.filesDir, "local-auth.txt")
                f.takeIf { it.exists() }?.readText()?.trim()?.takeIf { it.length >= 32 } ?: run {
                    val bytes = ByteArray(32).also { SecureRandom().nextBytes(it) }
                    val fresh = Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
                    f.writeText(fresh)
                    fresh
                }
            }
            cached = pw
            return pw
        }
    }

    fun header(ctx: Context): String =
        "Basic " + Base64.encodeToString("$USER:${password(ctx)}".toByteArray(), Base64.NO_WRAP)
}
