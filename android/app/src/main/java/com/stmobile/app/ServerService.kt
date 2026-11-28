package com.stmobile.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.system.Os
import android.util.Log
import java.io.BufferedInputStream
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.zip.ZipInputStream
import kotlin.concurrent.thread

/**
 * Foreground service that unpacks the bundled Node.js runtime + SillyTavern
 * and keeps the SillyTavern server running on 127.0.0.1.
 */
class ServerService : Service() {

    companion object {
        const val PORT = 18000
        const val CHANNEL = "server"
        const val ACTION_STOP = "com.stmobile.app.STOP"

        @Volatile var status: String = "Starting…"
        @Volatile var ready = false
        @Volatile var failed = false
        private val logLines = ArrayDeque<String>()
        @Volatile private var process: Process? = null
        @Volatile private var stoppingProcess: Process? = null
        @Volatile private var starting = false

        /** After ACTION_STOP: waits until the server process has really exited (files closed). */
        fun waitStopped(timeoutMs: Long = 10_000): Boolean {
            val until = System.currentTimeMillis() + timeoutMs
            while (System.currentTimeMillis() < until) {
                val p = stoppingProcess ?: process
                if (p == null || !p.isAlive) return true
                Thread.sleep(150)
            }
            return false
        }

        fun log(line: String) {
            Log.i("STServer", line)
            synchronized(logLines) {
                logLines.addLast(line)
                while (logLines.size > 400) logLines.removeFirst()
            }
        }

        fun logTail(n: Int = 60): String = synchronized(logLines) {
            logLines.toList().takeLast(n).joinToString("\n")
        }

        fun start(ctx: Context) {
            val i = Intent(ctx, ServerService::class.java)
            if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i) else ctx.startService(i)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopServer()
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }
        startInForeground()
        if (process?.isAlive != true && !starting) {
            starting = true
            ready = false
            failed = false
            thread(name = "st-boot") { boot() }
        }
        return START_STICKY
    }

    private fun startInForeground() {
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL, "SillyTavern server", NotificationManager.IMPORTANCE_LOW)
        )
        val open = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE
        )
        val stop = PendingIntent.getService(
            this, 1, Intent(this, ServerService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_IMMUTABLE
        )
        val n = Notification.Builder(this, CHANNEL)
            .setContentTitle("SillyTavern is running")
            .setContentText("Local server active")
            .setSmallIcon(android.R.drawable.ic_menu_send)
            .setContentIntent(open)
            .addAction(Notification.Action.Builder(null, "Stop", stop).build())
            .setOngoing(true)
            .build()
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(1, n)
        }
    }

    private fun boot() {
        try {
            val files = filesDir
            val stamp = packageManager.getPackageInfo(packageName, 0).lastUpdateTime.toString()
            val stampFile = File(files, "extracted.stamp")
            val runtimeDir = File(files, "runtime")
            val stDir = File(files, "st")
            if (!stampFile.exists() || stampFile.readText() != stamp || !File(stDir, "server.js").exists()) {
                status = "First launch: unpacking runtime…"
                runtimeDir.deleteRecursively()
                unzipAsset("runtime.zip", runtimeDir)
                linkLibraries(File(runtimeDir, "lib"), File(runtimeDir, "links.txt"))
                status = "First launch: unpacking SillyTavern (this takes a minute)…"
                stDir.deleteRecursively()
                unzipAsset("st.zip", stDir)
                stampFile.writeText(stamp)
            }

            val dataDir = File(files, "data").apply { mkdirs() }
            // Larger thumbnails so character pictures stay sharp on phone screens.
            // Thumbnails made at the old size are cleared once and regenerated on demand.
            val thumbMarker = File(files, "thumbs-v2.stamp")
            if (!thumbMarker.exists()) {
                dataDir.listFiles()?.forEach { user -> File(user, "thumbnails").deleteRecursively() }
                thumbMarker.writeText("1")
            }
            val tmpDir = File(cacheDir, "tmp").apply { mkdirs() }
            val node = File(applicationInfo.nativeLibraryDir, "libnode.so")
            if (!node.exists()) throw IllegalStateException("Node binary missing at $node")

            status = "Starting SillyTavern server…"
            val cmd = listOf(
                node.absolutePath,
                "--max-old-space-size=1024",
                "server.js",
                "--configPath", File(files, "config.yaml").absolutePath,
                "--dataRoot", dataDir.absolutePath,
                "--port", PORT.toString(),
                // SillyTavern only enforces basic auth in "listen" mode, so listen is on,
                // but bound to 127.0.0.1 only (IPv4 loopback, no IPv6): still unreachable
                // from the network, exactly like before.
                "--listen", "true",
                "--listenAddressIPv4", "127.0.0.1",
                "--enableIPv4", "true",
                "--enableIPv6", "false",
                "--basicAuthMode", "true",
                "--browserLaunchEnabled", "false",
            )
            val pb = ProcessBuilder(cmd).directory(stDir).redirectErrorStream(true)
            val env = pb.environment()
            env["LD_LIBRARY_PATH"] = File(runtimeDir, "lib").absolutePath
            env["HOME"] = files.absolutePath
            env["TMPDIR"] = tmpDir.absolutePath
            env["SSL_CERT_FILE"] = File(runtimeDir, "cert.pem").absolutePath
            env["ST_PREBUILT_LIB"] = "1"
            env["FORCE_COLOR"] = "0"
            env["NODE_NO_WARNINGS"] = "1"
            // Credentials go in through SillyTavern's env overrides, so config.yaml is never edited.
            env["SILLYTAVERN_BASICAUTHUSER_USERNAME"] = LocalAuth.USER
            env["SILLYTAVERN_BASICAUTHUSER_PASSWORD"] = LocalAuth.password(this)
            env["SILLYTAVERN_PERUSERBASICAUTH"] = "false"
            // Listen mode would otherwise start an access log of "new" IPs; only 127.0.0.1 ever connects.
            env["SILLYTAVERN_LOGGING_ENABLEACCESSLOG"] = "false"
            env["SILLYTAVERN_THUMBNAILS_DIMENSIONS_AVATAR"] = "[384,576]"
            env["SILLYTAVERN_THUMBNAILS_DIMENSIONS_PERSONA"] = "[256,384]"
            env["SILLYTAVERN_THUMBNAILS_QUALITY"] = "90"

            val p = pb.start()
            process = p
            starting = false
            thread(name = "st-log") {
                p.inputStream.bufferedReader().forEachLine { log(it) }
            }
            thread(name = "st-wait") {
                val code = p.waitFor()
                log("Server exited with code $code")
                ready = false
                if (!stopping) {
                    failed = true
                    status = "Server stopped (exit code $code)"
                }
            }
            waitUntilUp(p)
        } catch (t: Throwable) {
            starting = false
            failed = true
            status = "Failed to start: ${t.message}"
            log(Log.getStackTraceString(t))
        }
    }

    private fun waitUntilUp(p: Process) {
        val deadline = System.currentTimeMillis() + 10 * 60_000
        while (System.currentTimeMillis() < deadline && p.isAlive) {
            try {
                val c = URL("http://127.0.0.1:$PORT/csrf-token").openConnection() as HttpURLConnection
                c.connectTimeout = 1000
                c.readTimeout = 2000
                c.setRequestProperty("Authorization", LocalAuth.header(this))
                if (c.responseCode in 200..499) {
                    ready = true
                    status = "Ready"
                    return
                }
            } catch (_: Exception) {
            }
            Thread.sleep(700)
        }
        if (!ready && p.isAlive) status = "Server is taking unusually long to start…"
    }

    private fun unzipAsset(name: String, dest: File) {
        dest.mkdirs()
        val canonical = dest.canonicalPath + File.separator
        ZipInputStream(BufferedInputStream(assets.open(name), 1 shl 16)).use { zip ->
            val buf = ByteArray(1 shl 16)
            var count = 0
            while (true) {
                val e = zip.nextEntry ?: break
                val out = File(dest, e.name)
                if (!out.canonicalPath.startsWith(canonical)) continue
                if (e.isDirectory) {
                    out.mkdirs()
                } else {
                    out.parentFile?.mkdirs()
                    FileOutputStream(out).use { fo ->
                        while (true) {
                            val r = zip.read(buf)
                            if (r <= 0) break
                            fo.write(buf, 0, r)
                        }
                    }
                }
                if (++count % 2000 == 0) log("unpacked $count files from $name")
            }
            log("unpacked $count files from $name")
        }
    }

    private fun linkLibraries(libDir: File, manifest: File) {
        if (!manifest.exists()) return
        manifest.readLines().filter { it.isNotBlank() }.forEach { line ->
            val (name, target) = line.trim().split(" ", limit = 2)
            val link = File(libDir, name)
            if (!link.exists()) {
                try {
                    Os.symlink(target, link.absolutePath)
                } catch (e: Exception) {
                    File(libDir, target).takeIf { it.exists() }?.copyTo(link, overwrite = true)
                }
            }
        }
    }

    @Volatile private var stopping = false

    private fun stopServer() {
        stopping = true
        stoppingProcess = process
        process?.destroy()
        process = null
        ready = false
        status = "Stopped"
    }

    override fun onDestroy() {
        stopServer()
        LocalLlm.stop()
        super.onDestroy()
    }
}
