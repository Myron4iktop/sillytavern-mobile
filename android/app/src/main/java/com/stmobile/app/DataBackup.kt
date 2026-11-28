package com.stmobile.app

import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileOutputStream
import java.io.OutputStream
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.zip.ZipEntry
import java.util.zip.ZipInputStream
import java.util.zip.ZipOutputStream

/**
 * Backup and restore of the SillyTavern user folder (data/default-user).
 *
 * The .zip has the same layout as SillyTavern's own "Download backup" (files at the root of the
 * user folder), so it can be unzipped into data/default-user of SillyTavern on a computer too.
 * Restoring keeps the previous folder next to it once, so the last restore can be undone.
 */
object DataBackup {
    private const val USER = "default-user"
    private const val UNDO_DIR = ".before-restore"
    private const val UNDO_STAMP = ".before-restore.stamp"
    private const val SECRETS = "secrets.json"

    // Rebuilt by SillyTavern on demand, so not worth carrying around.
    private val SKIP_DIRS = setOf("thumbnails")

    private fun dataDir(ctx: Context) = File(ctx.filesDir, "data")
    private fun userDir(ctx: Context) = File(dataDir(ctx), USER)

    /** Writes the backup to Downloads/SillyTavern. Returns {name, bytes, files}. */
    fun backup(ctx: Context, includeKeys: Boolean): JSONObject {
        val root = userDir(ctx)
        if (!root.isDirectory) throw IllegalStateException("There is no data to back up yet.")
        val stamp = SimpleDateFormat("yyyy-MM-dd-HHmm", Locale.US).format(Date())
        val name = "SillyTavern-backup-$stamp.zip"
        var files = 0
        var bytes = 0L
        openDownload(ctx, name, "application/zip").use { raw ->
            val counting = object : OutputStream() {
                override fun write(b: Int) { raw.write(b); bytes++ }
                override fun write(b: ByteArray, off: Int, len: Int) { raw.write(b, off, len); bytes += len }
                override fun flush() = raw.flush()
            }
            ZipOutputStream(BufferedOutputStream(counting, 1 shl 16)).use { zip ->
                val buf = ByteArray(1 shl 16)
                root.walkTopDown()
                    .onEnter { dir -> dir == root || dir.name !in SKIP_DIRS || dir.parentFile != root }
                    .filter { it.isFile }
                    .forEach { f ->
                        val rel = f.relativeTo(root).invariantSeparatorsPath
                        if (rel == SECRETS && !includeKeys) return@forEach
                        if (rel.startsWith("backups/secrets_migration_")) return@forEach
                        zip.putNextEntry(ZipEntry(rel).apply { time = f.lastModified() })
                        f.inputStream().use { input ->
                            while (true) {
                                val r = input.read(buf)
                                if (r <= 0) break
                                zip.write(buf, 0, r)
                            }
                        }
                        zip.closeEntry()
                        files++
                    }
            }
        }
        return JSONObject().put("name", name).put("bytes", bytes).put("files", files)
    }

    private fun openDownload(ctx: Context, name: String, mime: String): OutputStream {
        return if (Build.VERSION.SDK_INT >= 29) {
            val values = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, name)
                put(MediaStore.Downloads.MIME_TYPE, mime)
                put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/SillyTavern")
            }
            val uri = ctx.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                ?: throw IllegalStateException("Could not create the file in Downloads")
            ctx.contentResolver.openOutputStream(uri) ?: throw IllegalStateException("Could not write to Downloads")
        } else {
            val dir = ctx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)!!
            FileOutputStream(File(dir, name))
        }
    }

    /**
     * Finds where the user folder starts inside the zip: at the root (SillyTavern's backup),
     * under "default-user/", or under one top folder. Throws if it doesn't look like a backup.
     */
    private fun findPrefix(ctx: Context, uri: Uri): String {
        val names = ArrayList<String>()
        ZipInputStream(BufferedInputStream(ctx.contentResolver.openInputStream(uri) ?: throw IllegalStateException("Could not open the file"))).use { zip ->
            while (true) {
                val e = zip.nextEntry ?: break
                names.add(e.name.replace('\\', '/'))
                if (names.size > 200_000) break
            }
        }
        if (names.isEmpty()) throw IllegalStateException("That file isn't a .zip backup.")
        if ("settings.json" in names) return ""
        val nested = names.filter { it.endsWith("/settings.json") && it.count { c -> c == '/' } == 1 }
        if (nested.size == 1) return nested[0].removeSuffix("settings.json")
        throw IllegalStateException("This .zip doesn't look like a SillyTavern backup (no settings.json).")
    }

    /** Replaces the user folder with the backup. Call only while the server is stopped. */
    fun restore(ctx: Context, uri: Uri) {
        val prefix = findPrefix(ctx, uri)
        val data = dataDir(ctx)
        val user = userDir(ctx)
        val undo = File(data, UNDO_DIR)
        val incoming = File(data, ".restoring")
        incoming.deleteRecursively()
        incoming.mkdirs()
        val canonical = incoming.canonicalPath + File.separator
        try {
            ZipInputStream(BufferedInputStream(ctx.contentResolver.openInputStream(uri)!!, 1 shl 16)).use { zip ->
                val buf = ByteArray(1 shl 16)
                while (true) {
                    val e = zip.nextEntry ?: break
                    val path = e.name.replace('\\', '/')
                    if (!path.startsWith(prefix)) continue
                    val rel = path.removePrefix(prefix)
                    if (rel.isEmpty()) continue
                    val out = File(incoming, rel)
                    if (!out.canonicalPath.startsWith(canonical)) continue
                    if (e.isDirectory) { out.mkdirs(); continue }
                    out.parentFile?.mkdirs()
                    FileOutputStream(out).use { fo ->
                        while (true) {
                            val r = zip.read(buf)
                            if (r <= 0) break
                            fo.write(buf, 0, r)
                        }
                    }
                }
            }
            if (!File(incoming, "settings.json").exists()) throw IllegalStateException("The backup has no settings.json.")
        } catch (t: Throwable) {
            incoming.deleteRecursively()
            throw t
        }
        // Keep API keys that the backup doesn't carry.
        val oldSecrets = File(user, SECRETS)
        if (!File(incoming, SECRETS).exists() && oldSecrets.exists()) oldSecrets.copyTo(File(incoming, SECRETS))
        undo.deleteRecursively()
        if (user.exists() && !user.renameTo(undo)) {
            incoming.deleteRecursively()
            throw IllegalStateException("Could not set the current data aside.")
        }
        if (!incoming.renameTo(user)) {
            undo.renameTo(user)
            throw IllegalStateException("Could not put the backup in place.")
        }
        File(data, UNDO_STAMP).writeText(System.currentTimeMillis().toString())
    }

    /** Time of the last restore that can be undone, or null. */
    fun undoInfo(ctx: Context): Long? {
        val stamp = File(dataDir(ctx), UNDO_STAMP)
        if (!stamp.exists() || !File(dataDir(ctx), UNDO_DIR).isDirectory) return null
        return stamp.readText().trim().toLongOrNull()
    }

    /** Puts back the data from before the last restore. Call only while the server is stopped. */
    fun undoRestore(ctx: Context) {
        val data = dataDir(ctx)
        val user = userDir(ctx)
        val undo = File(data, UNDO_DIR)
        if (!undo.isDirectory) throw IllegalStateException("There is no restore to undo.")
        val discard = File(data, ".discarded")
        discard.deleteRecursively()
        if (user.exists() && !user.renameTo(discard)) throw IllegalStateException("Could not move the restored data aside.")
        if (!undo.renameTo(user)) {
            discard.renameTo(user)
            throw IllegalStateException("Could not put the old data back.")
        }
        discard.deleteRecursively()
        File(data, UNDO_STAMP).delete()
    }
}
