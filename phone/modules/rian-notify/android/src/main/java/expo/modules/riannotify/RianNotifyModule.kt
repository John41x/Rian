package expo.modules.riannotify

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private const val CHANNEL = "areas"
private const val ID = 7201 // one at a time: a newer area replaces the older notice

class RianNotifyModule : Module() {
  private val context: Context
    get() = requireNotNull(appContext.reactContext)

  private val manager: NotificationManager
    get() = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

  override fun definition() = ModuleDefinition {
    Name("RianNotify")

    Function("show") { title: String, text: String ->
      val channel = NotificationChannel(CHANNEL, "New areas", NotificationManager.IMPORTANCE_HIGH)
      channel.enableVibration(true)
      channel.vibrationPattern = longArrayOf(0, 500, 250, 500, 250, 500)
      channel.lockscreenVisibility = Notification.VISIBILITY_PUBLIC
      manager.createNotificationChannel(channel)

      val open = context.packageManager.getLaunchIntentForPackage(context.packageName)
      val tap = PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_IMMUTABLE)
      val icon = context.resources.getIdentifier("notification_icon", "drawable", context.packageName)
      val notice = Notification.Builder(context, CHANNEL)
        .setSmallIcon(if (icon != 0) icon else context.applicationInfo.icon)
        .setContentTitle(title)
        .setContentText(text)
        .setContentIntent(tap)
        .setAutoCancel(true)
        .setCategory(Notification.CATEGORY_MESSAGE)
        .setVisibility(Notification.VISIBILITY_PUBLIC)
        .build()
      manager.notify(ID, notice)
    }

    Function("clear") {
      manager.cancel(ID)
    }
  }
}
