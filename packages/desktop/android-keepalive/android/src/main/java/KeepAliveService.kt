package dev.offdesk.keepalive

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import java.util.Locale

private const val CHANNEL = "offdesk-mcp-login"
private const val NOTIFICATION_ID = 0x0FFD
/** The relay listens 330 s; past this nothing is waiting, whatever the app said. */
private const val LONGEST_MS = 6 * 60 * 1000L

/**
 * Holds the app out of Android's freezer while it waits for an MCP sign-in to come
 * back to localhost. Shows "Waiting for MCP sign-in"; the app stops it when the
 * callback arrives or the wait is over, and it stops itself after [LONGEST_MS].
 */
class KeepAliveService : Service() {

    private val handler = Handler(Looper.getMainLooper())
    private val giveUp = Runnable { stopSelf() }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val notification = notification()
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
        handler.removeCallbacks(giveUp)
        handler.postDelayed(giveUp, LONGEST_MS)
        // Not restarted if killed: there would be nothing left to wait for
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        handler.removeCallbacks(giveUp)
        super.onDestroy()
    }

    // Android 15+ caps dataSync time; stop when told to, or it counts as an ANR
    override fun onTimeout(startId: Int, fgsType: Int) {
        stopSelf()
    }

    private fun notification(): Notification {
        val zh = Locale.getDefault().language == "zh"
        val title = if (zh) "正在等待 MCP 授权" else "Waiting for MCP sign-in"
        val text = if (zh) "在浏览器里完成授权后回到 Offdesk。" else "Approve it in your browser, then return to Offdesk."
        val manager = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= 26 && manager.getNotificationChannel(CHANNEL) == null) {
            val name = if (zh) "MCP 授权" else "MCP sign-in"
            manager.createNotificationChannel(
                NotificationChannel(CHANNEL, name, NotificationManager.IMPORTANCE_LOW)
            )
        }
        val open = packageManager.getLaunchIntentForPackage(packageName)?.let {
            PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        }
        val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL)
        else @Suppress("DEPRECATION") Notification.Builder(this)
        return builder
            .setSmallIcon(applicationInfo.icon)
            .setContentTitle(title)
            .setContentText(text)
            .setContentIntent(open)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .build()
    }
}
