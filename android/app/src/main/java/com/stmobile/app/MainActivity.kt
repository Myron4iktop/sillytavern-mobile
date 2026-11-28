package com.stmobile.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.util.Base64
import android.webkit.ConsoleMessage
import android.webkit.HttpAuthHandler
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import kotlin.concurrent.thread

class MainActivity : Activity() {

    private lateinit var web: WebView
    private val handler = Handler(Looper.getMainLooper())
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var appLoaded = false
    private val base = "http://127.0.0.1:${ServerService.PORT}"

    private fun isLocalHost(host: String?) = host != null &&
        (host == "localhost" || host == "0.0.0.0" || host == "::1" || host == "[::1]" || host.startsWith("127."))
    /** Exactly this app's server (a prefix check would also match e.g. 127.0.0.1:18000.example.com). */
    private fun isOwnServer(u: Uri) = u.scheme == "http" && u.host == "127.0.0.1" && u.port == ServerService.PORT

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        handleTestIntent(intent)
        web = WebView(this)
        web.setBackgroundColor(Color.parseColor("#16171d"))
        setContentView(web)

        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            textZoom = 100
            setSupportZoom(false)
        }
        installBridge()
        web.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView, url: String?) {
                android.util.Log.i("STWeb", "page finished: $url")
            }

            // The local server asks for basic auth; answer it with this install's credentials
            // so the user never sees a prompt. Only for our own server, never for other sites.
            override fun onReceivedHttpAuthRequest(view: WebView, handler: HttpAuthHandler, host: String?, realm: String?) {
                if (host == "127.0.0.1" || host == "localhost") {
                    handler.proceed(LocalAuth.USER, LocalAuth.password(this@MainActivity))
                } else {
                    super.onReceivedHttpAuthRequest(view, handler, host, realm)
                }
            }

            // Nothing on the page may load from other ports on this phone: another app listening there
            // could ask for a password, and the WebView would answer with this app's one.
            override fun shouldInterceptRequest(view: WebView, req: WebResourceRequest): WebResourceResponse? {
                val u = req.url
                if (u.scheme?.startsWith("http") == true && isLocalHost(u.host) && !isOwnServer(u)) {
                    return WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", emptyMap(), java.io.ByteArrayInputStream(ByteArray(0)))
                }
                return null
            }

            override fun shouldOverrideUrlLoading(view: WebView, req: WebResourceRequest): Boolean {
                val url = req.url.toString()
                if (url == RETRY_URL) { bridge.retry(); return true }
                if (isOwnServer(req.url) || url.startsWith("data:") || url.startsWith("blob:")) return false
                if (isLocalHost(req.url.host)) return true
                // External links open in the real browser.
                try { startActivity(Intent(Intent.ACTION_VIEW, req.url)) } catch (_: Exception) {}
                return true
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams
            ): Boolean {
                fileCallback?.onReceiveValue(null)
                fileCallback = callback
                return try {
                    // Build the intent ourselves with no MIME filter at all: Android has no
                    // MIME type for .jsonl/.charx/.byaf, so any filter greys those files out.
                    // The web page checks the file extension after picking.
                    val intent = Intent(Intent.ACTION_GET_CONTENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = "*/*"
                        if (params.mode == FileChooserParams.MODE_OPEN_MULTIPLE) {
                            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                        }
                    }
                    startActivityForResult(intent, 42)
                    true
                } catch (e: Exception) {
                    fileCallback = null
                    false
                }
            }

            override fun onConsoleMessage(msg: ConsoleMessage): Boolean {
                android.util.Log.d("STWeb", "${msg.message()} @${msg.sourceId()}:${msg.lineNumber()}")
                return true
            }
        }
        web.setDownloadListener { url, _, contentDisposition, mime, _ ->
            val name = android.webkit.URLUtil.guessFileName(url, contentDisposition, mime)
            if (url.startsWith("blob:") || url.startsWith("data:") || url.startsWith("$base/")) {
                web.evaluateJavascript(
                    "(async()=>{const b=await (await fetch(${JSONObject.quote(url)})).blob();" +
                        "const r=new FileReader();r.onload=()=>AndroidBridge.saveFile(${JSONObject.quote(name)}," +
                        "r.result.split(',')[1],b.type||'application/octet-stream');r.readAsDataURL(b);})()",
                    null
                )
            } else {
                try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) } catch (_: Exception) {}
            }
        }

        if (Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 7)
        }

        showLoading()
        ServerService.start(this)
        handler.post(poll)
    }

    private val poll = object : Runnable {
        override fun run() {
            if (appLoaded) return
            if (ServerService.ready) {
                appLoaded = true
                web.clearHistory()
                web.loadUrl("$base/mobile/")
                return
            }
            val js = "window.setStatus&&setStatus(${JSONObject.quote(ServerService.status)}," +
                "${JSONObject.quote(ServerService.logTail(14))},${ServerService.failed})"
            web.evaluateJavascript(js, null)
            handler.postDelayed(this, 600)
        }
    }

    private fun showLoading() {
        val html = """
            <html><head><meta name="viewport" content="width=device-width,initial-scale=1">
            <style>
              body{margin:0;background:#16171d;color:#e6e6ea;font-family:sans-serif;display:flex;
                   flex-direction:column;align-items:center;justify-content:center;height:100vh;padding:24px;box-sizing:border-box}
              .sp{width:42px;height:42px;border:4px solid #333744;border-top-color:#8b7cf6;border-radius:50%;
                  animation:r 1s linear infinite;margin-bottom:22px}
              @keyframes r{to{transform:rotate(360deg)}}
              h1{font-size:20px;font-weight:600;margin:0 0 8px} #s{color:#a0a3b1;text-align:center;font-size:14px}
              pre{display:none;margin-top:18px;max-width:100%;max-height:45vh;overflow:auto;background:#0e0f13;
                  color:#9aa0ad;font-size:11px;padding:10px;border-radius:8px;white-space:pre-wrap}
              button{display:none;margin-top:16px;background:#8b7cf6;color:#fff;border:0;border-radius:10px;
                     padding:12px 22px;font-size:15px}
            </style></head><body>
            <div class="sp" id="sp"></div><h1>SillyTavern</h1><div id="s">Starting…</div>
            <pre id="log"></pre><button id="b" onclick="location.href='$RETRY_URL'">Retry</button>
            <script>
              function setStatus(s,log,failed){document.getElementById('s').textContent=s;
                var l=document.getElementById('log');l.textContent=log;
                l.style.display=(failed&&log)?'block':'none';
                document.getElementById('b').style.display=failed?'block':'none';
                document.getElementById('sp').style.display=failed?'none':'block';}
            </script></body></html>
        """.trimIndent()
        web.loadDataWithBaseURL(null, html, "text/html", "utf-8", null)
    }

    private val bridge = Bridge()

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleTestIntent(intent)
    }

    private fun handleTestIntent(intent: Intent?) {
        // Emulator test build only: load a model pushed to /data/local/tmp and start the engine.
        intent?.getStringExtra("llmTest")?.takeIf { BuildConfig.TEST_AUTH_PASSWORD.isNotEmpty() }?.let { path ->
            thread(name = "llm-test") {
                try {
                    val src = File(path)
                    src.copyTo(File(LocalLlm.modelsDir(this), src.name), overwrite = true)
                    LocalLlm.start(this, src.name, 1024, 2)
                } catch (e: Exception) { Log.e("STLlm", "test start failed", e) }
            }
        }
    }

    /**
     * Exposes [Bridge] to the app's own pages only.
     *
     * addJavascriptInterface would inject the object into every frame, including the sandboxed
     * iframes that run HTML apps written by the model or a character card. A web message
     * listener plus a document-start script, both limited to the local server's origin, keep it
     * out of those frames (a sandboxed iframe has an opaque "null" origin).
     * Pages see the same window.AndroidBridge as before; only serverLog() now returns a Promise.
     */
    private fun installBridge() {
        val origins = setOf(base)
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) &&
            WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
        ) {
            WebViewCompat.addWebMessageListener(web, "AndroidBridgePort", origins) {
                    _: WebView, message: WebMessageCompat, sourceOrigin: Uri, isMainFrame: Boolean, reply: JavaScriptReplyProxy ->
                if (!isMainFrame || sourceOrigin.toString().trimEnd('/') != base) return@addWebMessageListener
                if (message.type != WebMessageCompat.TYPE_STRING) return@addWebMessageListener
                handleBridgeMessage(message.data ?: return@addWebMessageListener, reply)
            }
            WebViewCompat.addDocumentStartJavaScript(web, BRIDGE_SHIM, origins)
        } else {
            // Very old WebView without these features: fall back to the previous behaviour.
            web.addJavascriptInterface(bridge, "AndroidBridge")
        }
    }

    private fun handleBridgeMessage(raw: String, reply: JavaScriptReplyProxy) {
        val msg = try { JSONObject(raw) } catch (_: Exception) { return }
        val args = msg.optJSONArray("args") ?: JSONArray()
        val result: String? = when (msg.optString("method")) {
            "retry" -> { bridge.retry(); null }
            "openFullUi" -> { bridge.openFullUi(); null }
            "openMobileUi" -> { bridge.openMobileUi(); null }
            // Off the UI thread, like the old @JavascriptInterface calls, so big exports don't stutter.
            "saveFile" -> { val a = args; thread(name = "st-save") { bridge.saveFile(a.optString(0), a.optString(1), a.optString(2)) }; null }
            "toast" -> { bridge.toast(args.optString(0)); null }
            "serverLog" -> bridge.serverLog()
            "restartServer" -> { bridge.restartServer(); null }
            "data" -> {
                // Backup and restore: slow file work, so off the UI thread; the reply comes when done.
                val id = msg.optInt("id")
                val send = { r: String -> handler.post { reply.postMessage(JSONObject().put("id", id).put("result", r).toString()) }; Unit }
                val action = args.optString(0)
                val a = try { JSONObject(args.optString(1).ifBlank { "{}" }) } catch (_: Exception) { JSONObject() }
                if (action == "restore") {
                    pendingRestore?.invoke(JSONObject().put("cancelled", true).toString())
                    pendingRestore = send
                    val i = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                    try { startActivityForResult(i, 44) } catch (e: Exception) { pendingRestore = null; send(JSONObject().put("error", "No file picker: ${e.message}").toString()) }
                    return
                }
                thread(name = "st-data") {
                    val r = try { bridge.data(action, a.toString()) } catch (e: Exception) { JSONObject().put("error", e.message ?: "failed").toString() }
                    send(r)
                }
                return
            }
            "llm" -> {
                // May touch the network or disk, so it runs off the UI thread and replies when done.
                val id = msg.optInt("id")
                thread(name = "st-llm") {
                    val r = try { bridge.llm(args.optString(0), args.optString(1)) } catch (e: Exception) { JSONObject().put("error", e.message ?: "failed").toString() }
                    handler.post { reply.postMessage(JSONObject().put("id", id).put("result", r).toString()) }
                }
                return
            }
            else -> null
        }
        if (msg.has("id") && msg.optBoolean("reply")) {
            reply.postMessage(JSONObject().put("id", msg.optInt("id")).put("result", result ?: "").toString())
        }
    }

    /** Reply for a restore waiting on the file picker. */
    private var pendingRestore: ((String) -> Unit)? = null

    /** Stops the server, runs [work] on the data folder, then starts the server and reloads the app. */
    private fun withServerStopped(work: () -> Unit) {
        startService(Intent(this, ServerService::class.java).setAction(ServerService.ACTION_STOP))
        Thread.sleep(300)
        ServerService.waitStopped()
        try {
            work()
        } finally {
            handler.post {
                appLoaded = false
                showLoading()
                ServerService.start(this@MainActivity)
                handler.post(poll)
            }
        }
    }

    inner class Bridge {
        @JavascriptInterface
        fun retry() = handler.post {
            ServerService.failed = false
            ServerService.status = "Restarting…"
            ServerService.start(this@MainActivity)
            handler.post(poll)
        }

        @JavascriptInterface
        fun openFullUi() = handler.post { web.loadUrl("$base/") }

        @JavascriptInterface
        fun openMobileUi() = handler.post { web.loadUrl("$base/mobile/") }

        @JavascriptInterface
        fun saveFile(name: String, base64: String, mime: String) {
            try {
                val bytes = Base64.decode(base64, Base64.DEFAULT)
                if (Build.VERSION.SDK_INT >= 29) {
                    val values = ContentValues().apply {
                        put(MediaStore.Downloads.DISPLAY_NAME, name)
                        put(MediaStore.Downloads.MIME_TYPE, mime)
                        put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/SillyTavern")
                    }
                    val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                        ?: throw IllegalStateException("could not create file")
                    contentResolver.openOutputStream(uri)!!.use { it.write(bytes) }
                    toast("Saved to Downloads/SillyTavern/$name")
                } else {
                    val dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)!!
                    File(dir, name).writeBytes(bytes)
                    toast("Saved to ${dir.absolutePath}/$name")
                }
            } catch (e: Exception) {
                toast("Save failed: ${e.message}")
            }
        }

        @JavascriptInterface
        fun toast(msg: String) {
            handler.post { Toast.makeText(this@MainActivity, msg, Toast.LENGTH_LONG).show() }
        }

        @JavascriptInterface
        fun serverLog(): String = ServerService.logTail(200)

        /** On-device models. Every action returns the current status JSON (or the log). */
        @JavascriptInterface
        fun llm(action: String, argsJson: String): String {
            val a = try { JSONObject(argsJson.ifBlank { "{}" }) } catch (_: Exception) { JSONObject() }
            val ctx = this@MainActivity
            when (action) {
                "start" -> LocalLlm.start(ctx, a.optString("name"), a.optInt("ctx", 4096), a.optInt("threads", 0))
                "stop" -> LocalLlm.stop()
                "delete" -> LocalLlm.delete(ctx, a.optString("name"))
                "download" -> LocalLlm.download(ctx, a.optString("url"), a.optString("name"))
                "cancel" -> LocalLlm.cancel()
                "import" -> handler.post {
                    val i = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                    try { startActivityForResult(i, 43) } catch (e: Exception) { toast("No file picker: ${e.message}") }
                }
                "log" -> return LocalLlm.logTail(120)
                "hfFiles" -> return LocalLlm.hfFiles(a.optString("repo"))
            }
            return LocalLlm.statusJson(ctx)
        }

        /** Backup and restore actions; every one returns JSON. */
        @JavascriptInterface
        fun data(action: String, argsJson: String): String {
            val a = try { JSONObject(argsJson.ifBlank { "{}" }) } catch (_: Exception) { JSONObject() }
            val ctx = this@MainActivity
            return try {
                when (action) {
                    "backup" -> DataBackup.backup(ctx, a.optBoolean("keys", false)).toString()
                    "backupInfo" -> JSONObject().put("undo", DataBackup.undoInfo(ctx) ?: JSONObject.NULL).toString()
                    "restoreUndo" -> {
                        if (DataBackup.undoInfo(ctx) == null) throw IllegalStateException("There is no restore to undo.")
                        thread(name = "st-undo") {
                            try { withServerStopped { DataBackup.undoRestore(ctx) }; toast("Your data from before the restore is back.") }
                            catch (e: Exception) { toast("Undo failed: ${e.message}") }
                        }
                        JSONObject().put("ok", true).toString()
                    }
                    "restore" -> JSONObject().put("error", "Restoring needs a newer Android System WebView.").toString()
                    else -> JSONObject().put("error", "Unknown action").toString()
                }
            } catch (e: Exception) {
                JSONObject().put("error", e.message ?: "failed").toString()
            }
        }

        @JavascriptInterface
        fun restartServer() = handler.post {
            startService(Intent(this@MainActivity, ServerService::class.java).setAction(ServerService.ACTION_STOP))
            handler.postDelayed({
                appLoaded = false
                showLoading()
                ServerService.start(this@MainActivity)
                handler.post(poll)
            }, 1500)
        }
    }

    private fun toast(msg: String) = bridge.toast(msg)

    companion object {
        private const val RETRY_URL = "stm-app://retry"

        /** Defines window.AndroidBridge on the app's own pages, on top of the message port. */
        private val BRIDGE_SHIM = """
            (function () {
              var port = window.AndroidBridgePort;
              if (!port || window.AndroidBridge) return;
              var seq = 0, pending = {};
              port.onmessage = function (e) {
                try { var m = JSON.parse(e.data); var cb = pending[m.id]; if (cb) { delete pending[m.id]; cb(m.result); } } catch (_) {}
              };
              function call(method, args, wantReply) {
                var id = ++seq, p;
                if (wantReply) p = new Promise(function (resolve) { pending[id] = resolve; });
                port.postMessage(JSON.stringify({ id: id, method: method, args: args || [], reply: !!wantReply }));
                return p;
              }
              window.AndroidBridge = Object.freeze({
                retry: function () { call('retry'); },
                openFullUi: function () { call('openFullUi'); },
                openMobileUi: function () { call('openMobileUi'); },
                saveFile: function (name, base64, mime) { call('saveFile', [String(name), String(base64), String(mime)]); },
                toast: function (msg) { call('toast', [String(msg)]); },
                serverLog: function () { return call('serverLog', [], true); },
                restartServer: function () { call('restartServer'); },
                llm: function (action, args) { return call('llm', [String(action), JSON.stringify(args || {})], true); },
                data: function (action, args) { return call('data', [String(action), JSON.stringify(args || {})], true); }
              });
            })();
        """.trimIndent()
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == 43) {
            data?.data?.takeIf { resultCode == RESULT_OK }?.let { uri -> LocalLlm.importUri(this, uri) }
            return
        }
        if (requestCode == 44) {
            val send = pendingRestore ?: return
            pendingRestore = null
            val uri = data?.data
            if (resultCode != RESULT_OK || uri == null) { send(JSONObject().put("cancelled", true).toString()); return }
            thread(name = "st-restore") {
                try {
                    var failure: Exception? = null
                    send(JSONObject().put("ok", true).toString())
                    withServerStopped {
                        try { DataBackup.restore(this, uri) } catch (e: Exception) { failure = e }
                    }
                    toast(failure?.let { "Restore failed: ${it.message}. Your data was not changed." } ?: "Backup restored.")
                } catch (e: Exception) {
                    toast("Restore failed: ${e.message}")
                }
            }
            return
        }
        if (requestCode != 42) return
        val cb = fileCallback ?: return
        fileCallback = null
        if (resultCode != RESULT_OK || data == null) {
            cb.onReceiveValue(null); return
        }
        val clip = data.clipData
        val uris = if (clip != null) Array(clip.itemCount) { clip.getItemAt(it).uri }
        else data.data?.let { arrayOf(it) }
        cb.onReceiveValue(uris)
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        web.evaluateJavascript("(window.stmBack&&window.stmBack())?'1':'0'") { r ->
            if (r?.contains("1") == true) return@evaluateJavascript
            if (web.canGoBack()) web.goBack() else moveTaskToBack(true)
        }
    }
}
