package dev.offdesk.keepalive

import android.app.Activity
import android.content.Intent
import android.os.Build
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

@TauriPlugin
class OffdeskKeepAlivePlugin(private val activity: Activity) : Plugin(activity) {

    @Command
    fun start(invoke: Invoke) {
        try {
            val intent = Intent(activity, KeepAliveService::class.java)
            if (Build.VERSION.SDK_INT >= 26) activity.startForegroundService(intent)
            else activity.startService(intent)
            invoke.resolve(JSObject())
        } catch (e: Exception) {
            // e.g. ForegroundServiceStartNotAllowedException when not on screen
            invoke.reject(e.message ?: "Could not start the foreground service")
        }
    }

    @Command
    fun stop(invoke: Invoke) {
        activity.stopService(Intent(activity, KeepAliveService::class.java))
        invoke.resolve(JSObject())
    }
}
