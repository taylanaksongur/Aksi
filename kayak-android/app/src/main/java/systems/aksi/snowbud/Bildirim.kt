package systems.aksi.snowbud

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat

// Bildirimler: konum gönderiminin cevabıyla gelir (iOS uygulamasıyla aynı düzen) + kalıcı servis bildirimi.
object Bildirim {
    const val KANAL_SERVIS = "servis"
    const val KANAL_UYARI = "uyari"
    const val KANAL_SOHBET = "sohbet"
    const val KANAL_ACIL = "acil-siren"
    const val SERVIS_NO = 1
    const val DUSME_NO = 2
    const val SOHBET_NO = 3

    fun kanallar(c: Context) {
        if (Build.VERSION.SDK_INT < 26) return
        val nm = c.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(KANAL_SERVIS, "Konum paylaşımı", NotificationManager.IMPORTANCE_LOW).apply {
            description = "Snowbud açıkken gösterilen kalıcı bildirim"; setShowBadge(false)
        })
        nm.createNotificationChannel(NotificationChannel(KANAL_UYARI, "Acil ve buluşma", NotificationManager.IMPORTANCE_HIGH).apply {
            description = "Acil uyarılar, buluşma ve düşme algılama"; enableVibration(true)
        })
        nm.createNotificationChannel(NotificationChannel(KANAL_SOHBET, "Grup sohbeti", NotificationManager.IMPORTANCE_DEFAULT))
        // Acil uyarı: siren sesi, alarm ses seviyesinden çalar (sessizdeyken de duyulsun diye alarm kanalı).
        nm.createNotificationChannel(NotificationChannel(KANAL_ACIL, "Acil uyarı (siren)", NotificationManager.IMPORTANCE_HIGH).apply {
            description = "Gruptan biri acil yardım istediğinde siren çalar"; enableVibration(true)
            vibrationPattern = longArrayOf(0, 600, 300, 600, 300, 600)
            setSound(Uri.parse("android.resource://" + c.packageName + "/" + R.raw.siren),
                AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
        })
    }

    fun izinVar(c: Context) = NotificationManagerCompat.from(c).areNotificationsEnabled()

    private fun acmaNiyeti(c: Context, etiket: String?): PendingIntent {
        val i = Intent(c, AnaEkran::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_NEW_TASK).putExtra("etiket", etiket ?: "")
        return PendingIntent.getActivity(c, (etiket ?: "").hashCode(), i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    fun servis(c: Context, metin: String): Notification =
        NotificationCompat.Builder(c, KANAL_SERVIS)
            .setSmallIcon(R.drawable.ic_bildirim)
            .setContentTitle("Snowbud")
            .setContentText(metin)
            .setOngoing(true)
            .setSilent(true)
            .setContentIntent(acmaNiyeti(c, null))
            .build()

    fun goster(c: Context, baslik: String, metin: String, etiket: String?, acil: Boolean) {
        if (!izinVar(c)) return
        val sohbet = etiket == "sohbet"
        val n = NotificationCompat.Builder(c, if (sohbet) KANAL_SOHBET else if (acil) KANAL_ACIL else KANAL_UYARI)
            .setSmallIcon(R.drawable.ic_bildirim)
            .setContentTitle(baslik)
            .setContentText(metin)
            .setStyle(NotificationCompat.BigTextStyle().bigText(metin))
            .setAutoCancel(true)
            .setPriority(if (acil) NotificationCompat.PRIORITY_MAX else NotificationCompat.PRIORITY_DEFAULT)
            .setCategory(if (acil) NotificationCompat.CATEGORY_ALARM else NotificationCompat.CATEGORY_MESSAGE)
            .setContentIntent(acmaNiyeti(c, etiket))
            .build()
        // Sohbet bildirimleri aynı numarayla: yenisi eskisinin yerini alır.
        val no = if (sohbet) SOHBET_NO else (System.currentTimeMillis() % 100000).toInt() + 10
        try { NotificationManagerCompat.from(c).notify(no, n) } catch (_: SecurityException) { }
    }

    fun dusmeSor(c: Context, kalan: Int) {
        if (!izinVar(c)) return
        fun eylem(ad: String, no: Int) = PendingIntent.getBroadcast(c, no, Intent(c, BildirimEylem::class.java).setAction(ad), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val n = NotificationCompat.Builder(c, KANAL_UYARI)
            .setSmallIcon(R.drawable.ic_bildirim)
            .setContentTitle("Düştün mü?")
            .setContentText("$kalan sn içinde “İyiyim” demezsen grubuna acil uyarı ve konumun gider.")
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setOnlyAlertOnce(true)
            .setOngoing(true)
            .setContentIntent(acmaNiyeti(c, "dusme"))
            .addAction(0, "İyiyim", eylem("iyiyim", 1))
            .addAction(0, "Yardım çağır", eylem("yardim", 2))
            .build()
        try { NotificationManagerCompat.from(c).notify(DUSME_NO, n) } catch (_: SecurityException) { }
    }

    fun dusmeKaldir(c: Context) = NotificationManagerCompat.from(c).cancel(DUSME_NO)
}

// Düşme bildirimindeki "İyiyim" / "Yardım çağır" düğmeleri.
class BildirimEylem : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        Ayar.baslat(c)
        when (i.action) {
            "iyiyim" -> Dusme.iptal(c)
            "yardim" -> Dusme.yardimCagir(c)
        }
    }
}
