package com.stmobile.app

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

/**
 * On-device models: keeps .gguf files in the app's storage and runs llama.cpp's
 * llama-server on 127.0.0.1, which speaks the OpenAI-compatible API the chat already uses.
 */
object LocalLlm {
    const val PORT = 18081

    @Volatile private var process: Process? = null
    @Volatile var state = "stopped"          // stopped | loading | ready | error
    @Volatile var loadedModel: String? = null
    @Volatile var message = ""
    @Volatile private var ctxSize = 0

    // One import or download at a time.
    @Volatile var transferName: String? = null
    @Volatile var transferDone = 0L
    @Volatile var transferTotal = 0L
    @Volatile var transferError: String? = null
    @Volatile private var cancelTransfer = false

    private val log = ArrayDeque<String>()
    private fun log(line: String) {
        Log.i("STLlm", line)
        synchronized(log) { log.addLast(line); while (log.size > 300) log.removeFirst() }
    }
    fun logTail(n: Int = 80) = synchronized(log) { log.toList().takeLast(n).joinToString("\n") }

    fun modelsDir(ctx: Context) = File(ctx.filesDir, "models").apply { mkdirs() }

    private fun safeName(name: String): String {
        val base = name.substringAfterLast('/').replace(Regex("[^A-Za-z0-9._ -]"), "_").trim()
        return if (base.lowercase().endsWith(".gguf")) base else "$base.gguf"
    }

    fun statusJson(ctx: Context): String {
        val models = JSONArray()
        modelsDir(ctx).listFiles()?.filter { it.isFile && it.name.endsWith(".gguf") }?.sortedBy { it.name.lowercase() }?.forEach {
            models.put(JSONObject().put("name", it.name).put("size", it.length()))
        }
        val o = JSONObject()
            .put("state", state).put("model", loadedModel ?: "").put("message", message)
            .put("port", PORT).put("ctx", ctxSize).put("models", models)
            .put("cores", Runtime.getRuntime().availableProcessors())
        transferName?.let {
            o.put("transfer", JSONObject().put("name", it).put("done", transferDone).put("total", transferTotal))
        }
        transferError?.let { o.put("transferError", it) }
        return o.toString()
    }

    fun delete(ctx: Context, name: String): Boolean {
        if (loadedModel == name) stop()
        return File(modelsDir(ctx), safeName(name)).delete()
    }

    fun cancel() { cancelTransfer = true }

    /** Copies a picked file (content:// URI) into app storage. */
    fun importUri(ctx: Context, uri: Uri) {
        if (transferName != null) return
        var display = "model.gguf"
        var size = -1L
        try {
            ctx.contentResolver.query(uri, null, null, null, null)?.use { c ->
                if (c.moveToFirst()) {
                    c.getColumnIndex(OpenableColumns.DISPLAY_NAME).takeIf { it >= 0 }?.let { display = c.getString(it) }
                    c.getColumnIndex(OpenableColumns.SIZE).takeIf { it >= 0 }?.let { size = c.getLong(it) }
                }
            }
        } catch (_: Exception) {}
        if (!display.lowercase().endsWith(".gguf")) {
            transferError = "$display isn't a .gguf model file."
            return
        }
        startTransfer(safeName(display), size)
        thread(name = "llm-import") {
            val target = File(modelsDir(ctx), safeName(display))
            val part = File(target.path + ".part")
            try {
                ctx.contentResolver.openInputStream(uri)!!.use { input -> copyWithProgress(input, part) }
                if (!part.renameTo(target)) throw IllegalStateException("could not save the file")
                finishTransfer(null)
            } catch (e: Exception) {
                part.delete(); finishTransfer(if (cancelTransfer) "Import cancelled." else "Import failed: ${e.message}")
            }
        }
    }

    /** Downloads a model file from a direct link (e.g. a Hugging Face "resolve" URL). */
    fun download(ctx: Context, url: String, name: String) {
        if (transferName != null) return
        val fileName = safeName(name.ifBlank { url.substringBefore('?') })
        startTransfer(fileName, -1)
        thread(name = "llm-download") {
            val target = File(modelsDir(ctx), fileName)
            val part = File(target.path + ".part")
            try {
                var current = URL(url)
                var hops = 0
                var conn = open(current)
                while (conn.responseCode in 300..399 && hops < 8) {
                    current = URL(current, conn.getHeaderField("Location"))
                    conn.disconnect(); hops++
                    conn = open(current)
                }
                if (conn.responseCode !in 200..299) throw IllegalStateException("server answered ${conn.responseCode}")
                transferTotal = conn.contentLengthLong
                conn.inputStream.use { input -> copyWithProgress(input, part) }
                if (transferTotal > 0 && part.length() != transferTotal) throw IllegalStateException("download incomplete")
                if (!part.renameTo(target)) throw IllegalStateException("could not save the file")
                finishTransfer(null)
            } catch (e: Exception) {
                part.delete(); finishTransfer(if (cancelTransfer) "Download cancelled." else "Download failed: ${e.message}")
            }
        }
    }

    private fun open(u: URL) = (u.openConnection() as HttpURLConnection).apply {
        instanceFollowRedirects = false
        connectTimeout = 20000
        readTimeout = 60000
        setRequestProperty("User-Agent", "SillyTavern-Mobile")
    }

    private fun startTransfer(name: String, total: Long) {
        transferName = name; transferDone = 0; transferTotal = total; transferError = null; cancelTransfer = false
        log("transfer started: $name")
    }

    private fun finishTransfer(error: String?) {
        log(error ?: "transfer finished: $transferName")
        transferError = error
        transferName = null
    }

    private fun copyWithProgress(input: java.io.InputStream, out: File) {
        out.outputStream().buffered(1 shl 20).use { o ->
            val buf = ByteArray(1 shl 16)
            while (true) {
                if (cancelTransfer) throw InterruptedException("cancelled")
                val r = input.read(buf)
                if (r < 0) break
                o.write(buf, 0, r)
                transferDone += r
            }
        }
    }

    /** Starts llama-server with the given model; returns immediately. Poll statusJson for "ready". */
    fun start(ctx: Context, name: String, contextSize: Int, threads: Int) {
        stop()
        val model = File(modelsDir(ctx), safeName(name))
        if (!model.exists()) { state = "error"; message = "Model file not found."; return }
        val libDir = File(ctx.filesDir, "runtime/lib")
        val bin = File(ctx.applicationInfo.nativeLibraryDir, "libllamaserver.so")
        if (!bin.exists()) { state = "error"; message = "This build has no on-device engine."; return }
        val t = if (threads > 0) threads else defaultThreads()
        ctxSize = contextSize.coerceIn(512, 131072)
        loadedModel = model.name
        state = "loading"
        message = "Loading ${model.name}…"
        val cmd = listOf(
            bin.absolutePath, "-m", model.absolutePath,
            "--host", "127.0.0.1", "--port", PORT.toString(),
            "-c", ctxSize.toString(), "-t", t.toString(), "--parallel", "1",
            // Other apps can reach 127.0.0.1 too: don't expose slot state (it can include the prompt).
            "--no-slots",
        )
        log("starting: ${cmd.joinToString(" ")}")
        try {
            val pb = ProcessBuilder(cmd).directory(libDir).redirectErrorStream(true)
            pb.environment()["LD_LIBRARY_PATH"] = "${ctx.applicationInfo.nativeLibraryDir}:${libDir.absolutePath}"
            pb.environment()["HOME"] = ctx.filesDir.absolutePath
            pb.environment()["TMPDIR"] = ctx.cacheDir.absolutePath
            val p = pb.start()
            process = p
            thread(name = "llm-log") { p.inputStream.bufferedReader().forEachLine { log(it) } }
            thread(name = "llm-wait") {
                val code = p.waitFor()
                if (process === p) {
                    process = null
                    if (state != "stopped") { state = "error"; message = "The engine stopped (exit code $code). See the log for details." }
                }
            }
            thread(name = "llm-health") { waitHealthy(p) }
        } catch (e: Exception) {
            state = "error"; message = "Could not start the engine: ${e.message}"
        }
    }

    private fun waitHealthy(p: Process) {
        val deadline = System.currentTimeMillis() + 5 * 60_000
        while (p.isAlive && System.currentTimeMillis() < deadline && process === p) {
            try {
                val c = URL("http://127.0.0.1:$PORT/health").openConnection() as HttpURLConnection
                c.connectTimeout = 1000; c.readTimeout = 2000
                if (c.responseCode == 200) { state = "ready"; message = "Running"; return }
            } catch (_: Exception) {}
            Thread.sleep(500)
        }
        if (p.isAlive && state == "loading") { state = "error"; message = "The model took too long to load." }
    }

    fun stop() {
        val p = process
        process = null
        state = "stopped"; message = ""; loadedModel = null
        p?.destroy()
    }

    /** Lists the .gguf files in a Hugging Face repo ("owner/name"), with sizes and download links. */
    fun hfFiles(repoIn: String): String {
        val repo = repoIn.trim().removePrefix("https://huggingface.co/").substringBefore("/tree/").substringBefore("/blob/").trim('/')
        if (!Regex("^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$").matches(repo)) return JSONObject().put("error", "Use the form owner/name, e.g. LiquidAI/LFM3-1.7B-GGUF").toString()
        val c = URL("https://huggingface.co/api/models/$repo/tree/main?recursive=true").openConnection() as HttpURLConnection
        c.connectTimeout = 15000; c.readTimeout = 20000
        c.setRequestProperty("User-Agent", "SillyTavern-Mobile")
        val code = c.responseCode
        if (code == 401 || code == 404) return JSONObject().put("error", "Repo not found (or it needs a Hugging Face login).").toString()
        if (code !in 200..299) return JSONObject().put("error", "Hugging Face answered $code").toString()
        val arr = JSONArray(c.inputStream.bufferedReader().readText())
        val out = JSONArray()
        for (i in 0 until arr.length()) {
            val f = arr.getJSONObject(i)
            val path = f.optString("path")
            if (f.optString("type") != "file" || !path.lowercase().endsWith(".gguf")) continue
            val size = f.optJSONObject("lfs")?.optLong("size") ?: f.optLong("size")
            out.put(JSONObject().put("path", path).put("size", size)
                .put("url", "https://huggingface.co/$repo/resolve/main/" + path.split('/').joinToString("/") { java.net.URLEncoder.encode(it, "UTF-8").replace("+", "%20") }))
        }
        return JSONObject().put("repo", repo).put("files", out).toString()
    }

    /** Phones mix fast and slow cores; using about half the cores is usually fastest. */
    fun defaultThreads(): Int = (Runtime.getRuntime().availableProcessors() / 2).coerceIn(2, 6)
}
