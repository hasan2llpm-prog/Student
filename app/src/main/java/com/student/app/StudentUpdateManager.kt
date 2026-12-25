package com.student.app

import android.app.DownloadManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.Settings
import androidx.core.app.NotificationCompat
import androidx.core.content.FileProvider
import java.io.File
import java.security.MessageDigest

internal enum class UpdateDownloadStatus { NONE, DOWNLOADING, READY, FAILED }

internal data class UpdateDownloadProgress(
    val status: UpdateDownloadStatus = UpdateDownloadStatus.NONE,
    val downloadedBytes: Long = 0L,
    val totalBytes: Long = -1L,
    val waitingForNetwork: Boolean = false,
    val paused: Boolean = false,
    val pending: Boolean = false,
    val differential: Boolean = false
) {
    val fraction: Float? get() = if (totalBytes > 0L)
        (downloadedBytes.toDouble() / totalBytes.toDouble()).coerceIn(0.0, 1.0).toFloat()
    else null
}

internal object StudentUpdateManager {
    private const val PREFS = "student_silent_update"
    private const val CHANNEL = "student_updates"

    private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    private fun fileName(versionCode: Int) = "Student-update-$versionCode.apk"
    private fun apkFile(context: Context, versionCode: Int): File =
        File(context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), fileName(versionCode))

    private fun patchFile(context: Context, versionCode: Int): File =
        File(context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "Student-update-$versionCode.sdp")

    @Synchronized
    fun ensureDownload(context: Context, info: ForcedUpdateInfo): Long? {
        if (context.packageName.endsWith(".beta")) return null
        val updateUri = Uri.parse(info.apkUrl)
        if (info.apkUrl.isBlank() || info.latestVersionCode <= 0 || !updateUri.scheme.equals("https", ignoreCase = true)) return null
        val p = prefs(context)
        val existingVersion = p.getInt("version", 0)
        val existingId = p.getLong("download_id", -1L)
        if (existingVersion == info.latestVersionCode && existingId > 0 && p.getString("url", "") == info.apkUrl) {
            val existingStatus = status(context, info)
            if (existingStatus == UpdateDownloadStatus.DOWNLOADING || existingStatus == UpdateDownloadStatus.READY) {
                return p.getLong("download_id", existingId)
            }
        }
        val plan = if (p.getInt("delta_rejected_version", 0) == info.latestVersionCode) null
            else StudentDeltaUpdate.discover(context, info, context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS))
        return enqueue(context, info, plan)
    }

    // All calls originate under the manager lock. A partial OS download remains
    // untouched while pending/running/paused; only a terminal failure can replace it.
    private fun enqueue(context: Context, info: ForcedUpdateInfo, plan: StudentDeltaUpdate.Plan?): Long? {
        val p = prefs(context)
        val existingVersion = p.getInt("version", 0)
        val existingId = p.getLong("download_id", -1L)
        if (existingId > 0) runCatching {
            (context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager).remove(existingId)
        }
        if (existingVersion > 0) {
            runCatching { apkFile(context, existingVersion).delete() }
            runCatching { patchFile(context, existingVersion).delete() }
        }
        p.edit().remove("download_id").remove("delta_metadata").apply()
        val destination = if (plan == null) apkFile(context, info.latestVersionCode)
            else patchFile(context, info.latestVersionCode)
        // An orphan from a previous failed request must not block a new DownloadManager job.
        if (destination.exists() && !destination.delete()) return null
        val request = DownloadManager.Request(Uri.parse(plan?.url ?: info.apkUrl))
            .setTitle(if (plan == null) "تحديث Student" else "تحديث Student مصغّر")
            .setDescription("جارٍ تنزيل التحديث بالخلفية")
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE)
            .setAllowedOverMetered(true)
            .setAllowedOverRoaming(true)
            .setDestinationInExternalFilesDir(context, Environment.DIRECTORY_DOWNLOADS, destination.name)
        val id = runCatching {
            (context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager).enqueue(request)
        }.getOrNull() ?: return null
        val edit = p.edit()
            .putInt("version", info.latestVersionCode)
            .putLong("download_id", id)
            .putString("url", info.apkUrl)
            .putString("message", info.message)
        if (plan != null) edit.putString("delta_metadata", plan.metadata) else edit.remove("delta_metadata")
        if (!edit.commit()) {
            runCatching { (context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager).remove(id) }
            return null
        }
        return id
    }

    private fun fallbackToFull(context: Context, info: ForcedUpdateInfo): UpdateDownloadStatus {
        prefs(context).edit().putInt("delta_rejected_version", info.latestVersionCode).commit()
        return if (enqueue(context, info, null) != null) UpdateDownloadStatus.DOWNLOADING else UpdateDownloadStatus.FAILED
    }

    // Query the OS-owned download. Never cancel/re-enqueue a paused download:
    // DownloadManager owns the partial file and resumes it when possible.
    @Synchronized
    fun progress(context: Context, info: ForcedUpdateInfo): UpdateDownloadProgress {
        val p = prefs(context)
        if (p.getInt("version", 0) != info.latestVersionCode || p.getString("url", "") != info.apkUrl) return UpdateDownloadProgress()
        val finalFile = apkFile(context, info.latestVersionCode)
        if (p.contains("delta_metadata") && finalFile.isFile && status(context, info) == UpdateDownloadStatus.READY) {
            return UpdateDownloadProgress(UpdateDownloadStatus.READY, finalFile.length(), finalFile.length(), differential = true)
        }
        val id = p.getLong("download_id", -1L)
        if (id <= 0L) return UpdateDownloadProgress()
        val dm = context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
        return runCatching {
            dm.query(DownloadManager.Query().setFilterById(id)).use { c ->
                if (!c.moveToFirst()) return@use UpdateDownloadProgress()
                val state = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS))
                val reason = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON))
                val bytes = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR)).coerceAtLeast(0L)
                val total = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES))
                val status = when (state) {
                    DownloadManager.STATUS_SUCCESSFUL -> status(context, info)
                    DownloadManager.STATUS_FAILED -> status(context, info)
                    DownloadManager.STATUS_PENDING, DownloadManager.STATUS_PAUSED, DownloadManager.STATUS_RUNNING -> UpdateDownloadStatus.DOWNLOADING
                    else -> UpdateDownloadStatus.NONE
                }
                // A rejected delta may have been replaced by a fresh full download.
                if (p.getLong("download_id", -1L) != id) return@use UpdateDownloadProgress(status, pending = true)
                UpdateDownloadProgress(
                    status, bytes, total,
                    waitingForNetwork = state == DownloadManager.STATUS_PAUSED &&
                        (reason == DownloadManager.PAUSED_WAITING_FOR_NETWORK || reason == DownloadManager.PAUSED_QUEUED_FOR_WIFI),
                    paused = state == DownloadManager.STATUS_PAUSED,
                    pending = state == DownloadManager.STATUS_PENDING,
                    differential = p.contains("delta_metadata")
                )
            }
        }.getOrDefault(UpdateDownloadProgress())
    }

    @Synchronized
    fun status(context: Context, info: ForcedUpdateInfo): UpdateDownloadStatus {
        val p = prefs(context)
        if (p.getInt("version", 0) != info.latestVersionCode || p.getString("url", "") != info.apkUrl) return UpdateDownloadStatus.NONE
        val reconstructed = apkFile(context, info.latestVersionCode)
        if (p.contains("delta_metadata") && reconstructed.isFile && verifyDownloadedApk(context, reconstructed, info.latestVersionCode)) return UpdateDownloadStatus.READY
        val id = p.getLong("download_id", -1L)
        if (id <= 0) return UpdateDownloadStatus.NONE
        val dm = context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
        return runCatching {
            dm.query(DownloadManager.Query().setFilterById(id)).use { c ->
                if (!c.moveToFirst()) return@use UpdateDownloadStatus.NONE
                when (c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS))) {
                    DownloadManager.STATUS_SUCCESSFUL -> {
                        val file = apkFile(context, info.latestVersionCode)
                        if (file.exists() && verifyDownloadedApk(context, file, info.latestVersionCode)) {
                            return@use UpdateDownloadStatus.READY
                        }
                        val raw = p.getString("delta_metadata", null)
                        if (raw != null) {
                            // Reconstruction and SHA-256 validation must never run on the UI thread.
                            if (android.os.Looper.myLooper() == android.os.Looper.getMainLooper()) {
                                return@use UpdateDownloadStatus.DOWNLOADING
                            }
                            val plan = StudentDeltaUpdate.parse(context, info, raw)
                            if (plan != null && StudentDeltaUpdate.reconstruct(
                                    context, plan, patchFile(context, info.latestVersionCode), file
                                ) && verifyDownloadedApk(context, file, info.latestVersionCode)) {
                                runCatching { patchFile(context, info.latestVersionCode).delete() }
                                UpdateDownloadStatus.READY
                            } else {
                                runCatching { file.delete() }
                                fallbackToFull(context, info)
                            }
                        } else {
                            runCatching { file.delete() }
                            UpdateDownloadStatus.FAILED
                        }
                    }
                    DownloadManager.STATUS_FAILED -> if (p.contains("delta_metadata") &&
                        android.os.Looper.myLooper() != android.os.Looper.getMainLooper()) {
                        fallbackToFull(context, info)
                    } else UpdateDownloadStatus.FAILED
                    DownloadManager.STATUS_PENDING, DownloadManager.STATUS_PAUSED, DownloadManager.STATUS_RUNNING -> UpdateDownloadStatus.DOWNLOADING
                    else -> UpdateDownloadStatus.NONE
                }
            }
        }.getOrDefault(UpdateDownloadStatus.NONE)
    }

    fun install(context: Context, info: ForcedUpdateInfo): Boolean {
        if (context.packageName.endsWith(".beta")) return false
        val file = apkFile(context, info.latestVersionCode)
        if (!file.exists() || !verifyDownloadedApk(context, file, info.latestVersionCode)) {
            runCatching { file.delete() }
            return false
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !context.packageManager.canRequestPackageInstalls()) {
            val settingsIntent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}"))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(settingsIntent)
            return false
        }
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.updates", file)
        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
        return true
    }

    @Suppress("DEPRECATION")
    private fun verifyDownloadedApk(context: Context, file: File, expectedVersionCode: Int): Boolean = runCatching {
        val pm = context.packageManager
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            PackageManager.GET_SIGNING_CERTIFICATES
        } else {
            PackageManager.GET_SIGNATURES
        }
        val archive = pm.getPackageArchiveInfo(file.absolutePath, flags) ?: return@runCatching false
        if (archive.packageName != context.packageName) return@runCatching false
        val archiveVersion = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) archive.longVersionCode else archive.versionCode.toLong()
        if (archiveVersion != expectedVersionCode.toLong()) return@runCatching false

        val installed = pm.getPackageInfo(context.packageName, flags)
        val installedDigests = signingDigests(installed)
        val archiveDigests = signingDigests(archive)
        installedDigests.isNotEmpty() && archiveDigests.isNotEmpty() && installedDigests.any(archiveDigests::contains)
    }.getOrDefault(false)

    @Suppress("DEPRECATION")
    private fun signingDigests(info: PackageInfo): Set<String> {
        val signatures = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            val signing = info.signingInfo ?: return emptySet()
            if (signing.hasMultipleSigners()) signing.apkContentsSigners else signing.signingCertificateHistory
        } else {
            info.signatures
        } ?: return emptySet()
        return signatures.mapTo(linkedSetOf<String>()) { signature ->
            MessageDigest.getInstance("SHA-256")
                .digest(signature.toByteArray())
                .joinToString("") { byte -> "%02x".format(byte.toInt() and 0xff) }
        }
    }

    fun infoFromPrefs(context: Context): ForcedUpdateInfo? {
        val p = prefs(context)
        val version = p.getInt("version", 0)
        val url = p.getString("url", "").orEmpty()
        if (version <= 0 || url.isBlank()) return null
        return ForcedUpdateInfo(version, version, url, p.getString("message", "تحديث Student جاهز للتثبيت.").orEmpty())
    }

    private fun ensureChannel(context: Context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val manager = context.getSystemService(NotificationManager::class.java)
            manager.createNotificationChannel(NotificationChannel(CHANNEL, "تحديثات Student", NotificationManager.IMPORTANCE_HIGH))
        }
    }

    private fun notificationIntent(context: Context, destination: String, requestCode: Int): PendingIntent {
        val intent = Intent(context, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra("student_destination", destination)
        return PendingIntent.getActivity(context, requestCode, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    fun notifyAvailableOnce(context: Context, info: ForcedUpdateInfo) {
        if (context.packageName.endsWith(".beta")) return
        if (Build.VERSION.SDK_INT >= 33 && androidx.core.content.ContextCompat.checkSelfPermission(context, android.Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        val p = prefs(context)
        if (p.getInt("notified_available", 0) == info.latestVersionCode) return
        ensureChannel(context)
        val notification = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_student)
            .setContentTitle("تحديث جديد لـ Student")
            .setContentText("يتم تنزيل التحديث بالخلفية.")
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(notificationIntent(context, "update_downloading", 8000 + info.latestVersionCode))
            .build()
        context.getSystemService(NotificationManager::class.java).notify(8000 + info.latestVersionCode, notification)
        p.edit().putInt("notified_available", info.latestVersionCode).apply()
    }

    fun notifyReadyOnce(context: Context, info: ForcedUpdateInfo) {
        if (context.packageName.endsWith(".beta")) return
        if (Build.VERSION.SDK_INT >= 33 && androidx.core.content.ContextCompat.checkSelfPermission(context, android.Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        val p = prefs(context)
        if (p.getInt("notified_ready", 0) == info.latestVersionCode) return
        ensureChannel(context)
        val notification = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_student)
            .setContentTitle("تحديث Student جاهز")
            .setContentText("اضغط لتثبيت التحديث والاستمرار.")
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setOngoing(true)
            .setAutoCancel(false)
            .setContentIntent(notificationIntent(context, "update_ready", 9000 + info.latestVersionCode))
            .build()
        context.getSystemService(NotificationManager::class.java).apply {
            cancel(8000 + info.latestVersionCode)
            notify(9000 + info.latestVersionCode, notification)
        }
        p.edit().putInt("notified_ready", info.latestVersionCode).apply()
    }
}

class UpdateDownloadReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action != DownloadManager.ACTION_DOWNLOAD_COMPLETE) return
        val completedId = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1L)
        val info = StudentUpdateManager.infoFromPrefs(context) ?: return
        val p = context.getSharedPreferences("student_silent_update", Context.MODE_PRIVATE)
        if (completedId != p.getLong("download_id", -2L)) return
        // WorkManager performs reconstruction and signature checks off the main
        // thread, even when the app is closed. It also resumes after process death.
        StudentUpdateChecks.enqueueFinalize(context, completedId)
    }
}
