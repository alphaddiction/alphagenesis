package com.alphagenesis.mobile.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews
import com.alphagenesis.mobile.MainActivity
import com.alphagenesis.mobile.R

class AlphaQuickWidgetProvider : AppWidgetProvider() {

  override fun onUpdate(
    context: Context,
    appWidgetManager: AppWidgetManager,
    appWidgetIds: IntArray,
  ) {
    for (widgetId in appWidgetIds) {
      val views = RemoteViews(context.packageName, R.layout.alpha_quick_widget)

      val voiceIntent =
        Intent(context, MainActivity::class.java).apply {
          action = "com.alphagenesis.mobile.ACTION_QUICK_VOICE"
          flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
      val voicePending =
        PendingIntent.getActivity(
          context,
          101,
          voiceIntent,
          PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
      views.setOnClickPendingIntent(R.id.widget_btn_voice, voicePending)

      val briefingIntent =
        Intent(context, MainActivity::class.java).apply {
          action = "com.alphagenesis.mobile.ACTION_DAILY_BRIEFING"
          flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
      val briefingPending =
        PendingIntent.getActivity(
          context,
          102,
          briefingIntent,
          PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
      views.setOnClickPendingIntent(R.id.widget_btn_briefing, briefingPending)

      appWidgetManager.updateAppWidget(widgetId, views)
    }
  }
}
