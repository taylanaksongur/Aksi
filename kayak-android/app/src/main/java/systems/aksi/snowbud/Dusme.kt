package systems.aksi.snowbud

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Handler
import android.os.Looper
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import kotlin.math.abs
import kotlin.math.sqrt

// Düşme algılama (iOS uygulamasıyla aynı kural):
// yalnız takip "hareket" modundayken ivmeölçer dinlenir. Sert darbe (> 5 g) + ardından 25 sn hareketsizlik
// (telefon kıpırdamıyor, GPS hızı < 3 km/sa) → 30 sn sayaç (bildirim + sayfada uyarı). "İyiyim" denmezse gruba acil uyarı gider.
object Dusme : SensorEventListener {
    private var sm: SensorManager? = null
    private var aktif = false
    private var darbe = 0L
    private val pencere = ArrayList<Double>()
    private val ana = Handler(Looper.getMainLooper())
    private var kalan = -1
    private var uygulama: Context? = null

    fun guncelle(c: Context) {
        uygulama = c.applicationContext
        val calis = Ayar.dusme && Ayar.kimlikVar && Ayar.mod == 2 && !Ayar.saatDisi && KonumServisi.ornek != null
        if (sm == null) sm = c.applicationContext.getSystemService(Context.SENSOR_SERVICE) as SensorManager
        val ivme = sm?.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
        if (calis && !aktif && ivme != null) { sm?.registerListener(this, ivme, 40_000, ana); aktif = true }
        else if (!calis && aktif) { sm?.unregisterListener(this); aktif = false; darbe = 0 }
    }

    override fun onAccuracyChanged(s: Sensor?, a: Int) {}

    override fun onSensorChanged(e: SensorEvent) {
        if (kalan >= 0) return
        val g = sqrt((e.values[0] * e.values[0] + e.values[1] * e.values[1] + e.values[2] * e.values[2]).toDouble()) / SensorManager.GRAVITY_EARTH
        val simdi = System.currentTimeMillis()
        if (g > 5.0) { darbe = simdi; pencere.clear(); return }
        if (darbe == 0L) return
        val gecen = (simdi - darbe) / 1000.0
        if (gecen < 2) return // darbenin hemen sonrası (yuvarlanma) sayılmaz
        pencere.add(g)
        if (abs(g - 1.0) > 0.35) { darbe = 0; return } // kalkıp devam etti
        if (gecen >= 27) {
            val ort = pencere.average()
            val sapma = sqrt(pencere.map { (it - ort) * (it - ort) }.average())
            val hiz = KonumServisi.sonKonum?.let { if (it.hasSpeed()) it.speed * 3.6 else 0.0 } ?: 0.0
            darbe = 0
            if (sapma < 0.08 && hiz.toDouble() < 3) sayimBaslat()
        }
    }

    fun deneme(c: Context) { uygulama = c.applicationContext; sayimBaslat() }

    private val tik = object : Runnable {
        override fun run() {
            if (kalan < 0) return
            kalan -= 1
            sayfayaBildir()
            if (kalan <= 0) { uygulama?.let { yardimCagir(it) }; return }
            uygulama?.let { Bildirim.dusmeSor(it, kalan) }
            ana.postDelayed(this, 1000)
        }
    }

    private fun sayimBaslat() {
        if (kalan >= 0) return
        kalan = 30
        uygulama?.let { Bildirim.dusmeSor(it, kalan) }
        sayfayaBildir()
        ana.postDelayed(tik, 1000)
    }

    private fun sayfayaBildir() = Kopru.js("window.kayakDusme && window.kayakDusme({ kalan: $kalan })")

    fun acik() = kalan >= 0

    fun iptal(c: Context) {
        ana.removeCallbacks(tik); kalan = -1; darbe = 0
        Bildirim.dusmeKaldir(c)
        sayfayaBildir()
    }

    fun yardimCagir(c: Context) {
        ana.removeCallbacks(tik); kalan = -1
        sayfayaBildir()
        Bildirim.dusmeKaldir(c)
        val sunucu = Ayar.sunucu ?: return; val id = Ayar.id ?: return; val a = Ayar.anahtar ?: return
        val l = KonumServisi.sonKonum ?: return
        val uc = c.applicationContext
        KonumServisi.ag.execute {
            val ok = try {
                val b = URL("$sunucu/olay").openConnection() as HttpURLConnection
                b.requestMethod = "POST"; b.connectTimeout = 15000; b.readTimeout = 30000; b.doOutput = true
                b.setRequestProperty("Content-Type", "application/json")
                b.setRequestProperty("X-Kayak", "$id:$a")
                val g = JSONObject().put("tur", "acil").put("lat", l.latitude).put("lon", l.longitude).put("not", "Düşme algılandı, cevap vermiyor")
                b.outputStream.use { it.write(g.toString().toByteArray()) }
                val k = b.responseCode; b.disconnect(); k < 300
            } catch (_: Exception) { false }
            ana.post {
                Bildirim.goster(uc, if (ok) "🚨 Acil uyarı gönderildi" else "Acil uyarı gönderilemedi", if (ok) "Grubun konumunu görüyor." else "İnternet yok. Mümkünse ara: 112", null, true)
            }
        }
    }
}
