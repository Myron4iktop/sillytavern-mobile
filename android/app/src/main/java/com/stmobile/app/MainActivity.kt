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
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.util.Base64
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import org.json.JSONObject
import java.io.File

class MainActivity : Activity() {

    private lateinit var web: WebView
    private val handler = Handler(Looper.getMainLooper())
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var appLoaded = false
    private val base = "http://127.0.0.1:${ServerService.PORT}"

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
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
        web.addJavascriptInterface(Bridge(), "AndroidBridge")
        web.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView, url: String?) {
                android.util.Log.i("STWeb", "page finished: $url")
            }

            override fun shouldOverrideUrlLoading(view: WebView, req: WebResourceRequest): Boolean {
                val url = req.url.toString()
                if (url.startsWith(base) || url.startsWith("data:") || url.startsWith("blob:")) return false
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
            if (url.startsWith("blob:") || url.startsWith("data:")) {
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
            <pre id="log"></pre><button id="b" onclick="AndroidBridge.retry()">Retry</button>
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

    private fun toast(msg: String) = Bridge().toast(msg)

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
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
