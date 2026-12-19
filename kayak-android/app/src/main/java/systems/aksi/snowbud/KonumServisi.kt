package systems.aksi.snowbud

import android.Manifest
import android.annotation.SuppressLint
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.location.LocationRequest
import android.os.BatteryManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.Base64
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

// Arka planda konum: Android'de ön plan servisi (kalıcı bildirimle) olarak çalışır.
// Sunucu: kayak-servisi /ot ucu (OwnTracks biçimi), iOS uygulamasıyla birebir aynı istek ve cevap.
class KonumServisi : Service(), LocationListener {
    companion object {
        @Volatile var ornek: KonumServisi? = null
        @Volatile var sonKonum: Location? = null
        val ag = Executors.newSingleThreadExecutor()

        fun konumIzniVar(c: Context) = ContextCompat.checkSelfPermission(c, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
            ContextCompat.checkSelfPermission(c, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED

        fun arkaPlanIzniVar(c: Context) = Build.VERSION.SDK_INT < 29 ||
            ContextCompat.checkSelfPermission(c, Manifest.permission.ACCESS_BACKGROUND_LOCATION) == PackageManager.PERMISSION_GRANTED

        // Kimlik, izin ve mod uygunsa servisi başlatır ya da ayarları yeniler; değilse durdurur.
        fun guncelle(c: Context) {
            Ayar.baslat(c)
            val calis = Ayar.kimlikVar && konumIzniVar(c) && Ayar.mod != -1
            val s = ornek
            if (calis) {
                if (s != null) s.uygula()
                else try { ContextCompat.startForegroundService(c, Intent(c, KonumServisi::class.java)) } catch (_: Exception) { }
            } else s?.stopSelf()
        }

        fun kimlikBasligi(): String? {
            val id = Ayar.id ?: return null; val a = Ayar.anahtar ?: return null
            return "Basic " + Base64.encodeToString("$id:$a".toByteArray(), Base64.NO_WRAP)
        }
    }

    private lateinit var lm: LocationManager
    private val ana = Handler(Looper.getMainLooper())
    private val toplu = ArrayList<JSONObject>()
    private var sonGonderim = 0L
    private var gonderiliyor = false
    private var bekleyen: Location? = null
    private var dinleniyor = false

    override fun onBind(i: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        Ayar.baslat(this); Bildirim.kanallar(this)
        lm = getSystemService(LOCATION_SERVICE) as LocationManager
        // İzin geri alındıysa (ya da arka planda yeniden başlatılırken izin yetmezse) Android 14 hata atar: çökmeden kapan.
        try {
            ServiceCompat.startForeground(this, Bildirim.SERVIS_NO, Bildirim.servis(this, metin()),
                if (Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION else 0)
        } catch (_: Exception) { stopSelf(); return }
        ornek = this
    }

    override fun onStartCommand(i: Intent?, flags: Int, startId: Int): Int {
        if (!Ayar.kimlikVar || !konumIzniVar(this) || Ayar.mod == -1) { stopSelf(); return START_NOT_STICKY }
        uygula()
        ana.removeCallbacks(yoklama); ana.postDelayed(yoklama, 5000)
        // Sistem kapatırsa yalnız "Her zaman" izni varken kendiliğinden yeniden başlasın.
        return if (arkaPlanIzniVar(this)) START_STICKY else START_NOT_STICKY
    }

    override fun onDestroy() {
        ana.removeCallbacks(yoklama)
        durdur(); Dusme.guncelle(this)
        ornek = null
        super.onDestroy()
    }

    private fun metin() = when {
        Ayar.mod == 1 -> "Konumun seyrek paylaşılıyor (lift saatleri dışı)"
        Ayar.takip == "kayit" -> "Konumun grupla paylaşılıyor · iniş kaydı açık"
        else -> "Konumun grupla paylaşılıyor"
    }

    private fun durdur() { if (dinleniyor) { try { lm.removeUpdates(this) } catch (_: Exception) { }; dinleniyor = false } }

    // Takip moduna göre konum dinlemeyi (yeniden) kurar.
    @SuppressLint("MissingPermission")
    fun uygula() {
        durdur()
        if (!konumIzniVar(this) || Ayar.mod == -1) { stopSelf(); return }
        try { androidx.core.app.NotificationManagerCompat.from(this).notify(Bildirim.SERVIS_NO, Bildirim.servis(this, metin())) } catch (_: SecurityException) { }
        val kayit = Ayar.takip == "kayit" && Ayar.mod == 2 && !Ayar.saatDisi
        val seyrek = Ayar.mod == 1
        // Güvenli lift saatlerinde ~15 sn / 50 m; saat dışında 60 sn / sunucunun mesafesi (200 m). Noktalar birikip toplu gider.
        val sure = when { kayit -> 2000L; seyrek -> 300_000L; Ayar.saatDisi -> 60_000L; else -> 15_000L }
        val mesafe = when { kayit -> 5f; seyrek -> 200f; Ayar.saatDisi -> Ayar.mesafe.toFloat(); else -> minOf(Ayar.mesafe.toFloat(), 50f) }
        val saglayicilar = lm.allProviders
        try {
            if (Build.VERSION.SDK_INT >= 31 && saglayicilar.contains(LocationManager.FUSED_PROVIDER)) {
                val kalite = when { kayit -> LocationRequest.QUALITY_HIGH_ACCURACY; seyrek -> LocationRequest.QUALITY_LOW_POWER; else -> LocationRequest.QUALITY_BALANCED_POWER_ACCURACY }
                val r = LocationRequest.Builder(sure).setQuality(kalite).setMinUpdateDistanceMeters(mesafe).setMinUpdateIntervalMillis(if (kayit) 1000 else sure / 2).build()
                lm.requestLocationUpdates(LocationManager.FUSED_PROVIDER, r, mainExecutor, this)
            } else {
                if (!seyrek && saglayicilar.contains(LocationManager.GPS_PROVIDER) && (kayit || Ayar.takip != "guvenli"))
                    lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, sure, mesafe, this, Looper.getMainLooper())
                if (saglayicilar.contains(LocationManager.NETWORK_PROVIDER)) lm.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, sure, mesafe, this, Looper.getMainLooper())
                if (seyrek || !saglayicilar.contains(LocationManager.NETWORK_PROVIDER)) {
                    if (saglayicilar.contains(LocationManager.GPS_PROVIDER)) lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, sure, mesafe, this, Looper.getMainLooper())
                }
            }
            dinleniyor = true
        } catch (_: Exception) { }
        Dusme.guncelle(this)
    }

    // Sayfadan takip modu değişince: biriken noktalar sıfırlanır, hemen gönderilir.
    fun takipDegisti() { sonGonderim = 0; uygula() }   // biriken noktalar silinmez, sonraki gönderimle gider

    override fun onLocationChanged(l: Location) {
        if (!l.hasAccuracy() || l.accuracy >= 150) return
        bekleyen = l; sonKonum = l
        Kopru.konum(l)
        // Kayıt: hassas noktalar; Güvenli: orta doğruluklu noktalar. İkisi de biriktirilip toplu gider (iz kopmaz).
        if (Ayar.mod == 2 && l.accuracy < (if (Ayar.takip == "kayit" && !Ayar.saatDisi) 50f else 100f)) {
            toplu.add(nokta(l)); if (toplu.size > 3000) toplu.subList(0, toplu.size - 3000).clear()
        }
        if (Ayar.mod != 2 || System.currentTimeMillis() - sonGonderim >= Ayar.aralik * 1000) gonder()
    }

    override fun onLocationChanged(list: MutableList<Location>) { for (l in list) onLocationChanged(l) }
    @Deprecated("") override fun onStatusChanged(p: String?, s: Int, e: android.os.Bundle?) {}
    override fun onProviderEnabled(p: String) {}
    override fun onProviderDisabled(p: String) {}

    // Bildirim yoklaması: sohbet, buluşma ve acil uyarıları telefon dururken de ~30 sn içinde gelsin.
    // (Android'de Google hizmetine bağlı anlık bildirim yok; ön plan servisi zaten açık, istek çok küçük.)
    private val yoklama = object : Runnable {
        override fun run() {
            ana.postDelayed(this, 30_000)
            if (gonderiliyor || System.currentTimeMillis() - sonGonderim < 25_000) return
            val sunucu = Ayar.sunucu ?: return
            val yetki = kimlikBasligi() ?: return
            ag.execute {
                var cevap: String? = null
                try {
                    val b = URL("$sunucu/ot").openConnection() as HttpURLConnection
                    b.requestMethod = "POST"; b.connectTimeout = 10000; b.readTimeout = 15000; b.doOutput = true
                    b.setRequestProperty("Content-Type", "application/json")
                    b.setRequestProperty("X-Kayak-Uygulama", "1"); b.setRequestProperty("X-Kayak-Saat-Disi", "1")
                    b.setRequestProperty("Authorization", yetki)
                    b.outputStream.use { it.write("{\"_type\":\"kuyruk\"}".toByteArray()) }
                    if (b.responseCode in 200..299) cevap = b.inputStream.bufferedReader().use { it.readText() }
                    b.disconnect()
                } catch (_: Exception) { }
                cevap?.let { c -> ana.post { isle(c) } }
            }
        }
    }

    private fun nokta(l: Location): JSONObject = JSONObject().apply {
        put("lat", l.latitude); put("lon", l.longitude)
        put("tst", l.time / 1000); put("acc", l.accuracy.toInt())
        if (l.hasSpeed()) put("vel", (l.speed * 3.6).toInt())
        if (l.hasAltitude() && (Build.VERSION.SDK_INT < 26 || !l.hasVerticalAccuracy() || l.verticalAccuracyMeters < 50)) put("alt", l.altitude.toInt())
    }

    private fun gonder() {
        val l = bekleyen ?: return
        val sunucu = Ayar.sunucu ?: return
        val yetki = kimlikBasligi() ?: return
        if (gonderiliyor) return
        gonderiliyor = true; bekleyen = null; sonGonderim = System.currentTimeMillis()
        val g: JSONObject
        var giden: List<JSONObject>? = null
        if (Ayar.mod == 2 && toplu.isNotEmpty()) {
            giden = ArrayList(toplu); toplu.clear()
            g = JSONObject().put("_type", "toplu").put("noktalar", JSONArray(giden))
        } else g = nokta(l).put("_type", "location")
        val pil = (getSystemService(BATTERY_SERVICE) as BatteryManager).getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
        if (pil in 0..100) g.put("batt", pil)
        ag.execute {
            var basarili = false
            var cevap: String? = null
            try {
                val b = URL("$sunucu/ot").openConnection() as HttpURLConnection
                b.requestMethod = "POST"; b.connectTimeout = 15000; b.readTimeout = 20000; b.doOutput = true
                b.setRequestProperty("Content-Type", "application/json")
                b.setRequestProperty("X-Kayak-Uygulama", "1"); b.setRequestProperty("X-Kayak-Saat-Disi", "1")
                b.setRequestProperty("Authorization", yetki)
                b.outputStream.use { it.write(g.toString().toByteArray()) }
                basarili = b.responseCode in 200..299
                if (basarili) cevap = b.inputStream.bufferedReader().use { it.readText() }
                b.disconnect()
            } catch (_: Exception) { }
            ana.post {
                gonderiliyor = false
                // Gönderilemeyen toplu noktalar bir sonraki gönderime kalır (internet yokken kayıt kaybolmaz).
                if (!basarili && giden != null) { toplu.addAll(0, giden); if (toplu.size > 3000) toplu.subList(0, toplu.size - 3000).clear() }
                cevap?.let { isle(it) }
            }
        }
    }

    private fun isle(metin: String) {
        val liste = try { JSONArray(metin) } catch (_: Exception) { return }
        var degisti = false
        for (i in 0 until liste.length()) {
            val o = liste.optJSONObject(i) ?: continue
            when (o.optString("_type")) {
                "cmd" -> if (o.optString("action") == "setConfiguration") {
                    val c = o.optJSONObject("configuration") ?: continue
                    if (c.has("monitoring")) { val v = c.optInt("monitoring"); if (v != Ayar.mod) { Ayar.mod = v; degisti = true } }
                    c.optDouble("locatorInterval").takeIf { !it.isNaN() && it > 0 && it != Ayar.aralik }?.let { Ayar.aralik = it; degisti = true }
                    c.optDouble("locatorDisplacement").takeIf { !it.isNaN() && it > 0 && it != Ayar.mesafe }?.let { Ayar.mesafe = it; degisti = true }
                    c.optString("kayakTakip").takeIf { it.isNotEmpty() && it != "gizli" && it != Ayar.takip }?.let { Ayar.takip = it; degisti = true }
                    if (c.has("kayakSaatDisi")) { val v = c.optBoolean("kayakSaatDisi"); if (v != Ayar.saatDisi) { Ayar.saatDisi = v; degisti = true } }
                }
                "kayak-bildirim" -> Bildirim.goster(this, o.optString("baslik", "Snowbud"), o.optString("metin"), o.optString("etiket").ifEmpty { null }, o.optBoolean("acil"))
            }
        }
        if (degisti) {
            Kopru.durumGonder()
            if (Ayar.mod == -1) stopSelf() else uygula()
        }
    }
}
