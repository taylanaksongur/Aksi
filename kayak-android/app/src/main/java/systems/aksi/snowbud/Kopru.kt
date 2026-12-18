package systems.aksi.snowbud

import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebView
import org.json.JSONObject
import java.lang.ref.WeakReference

// Sayfa ↔ uygulama köprüsü. Sayfa window.KayakAndroid.postMessage(JSON) ile iOS'takiyle aynı iletileri yollar:
// kimlik, cikis, gizli, takip, bildirimIzni, ayarlar, durum, dusme, dusmeIptal, dusmeYardim, dusmeDene, nabiz.
object Kopru {
    private val ana = Handler(Looper.getMainLooper())
    private var web: WeakReference<WebView>? = null
    private var ekran: WeakReference<AnaEkran>? = null

    fun bagla(w: WebView, e: AnaEkran) { web = WeakReference(w); ekran = WeakReference(e) }
    @Volatile var gorunur = false

    // Sayfa ekrandayken canlı hız/mesafe için konumu anında ilet (sunucuya sorulmaz).
    fun konum(l: android.location.Location) {
        if (!gorunur) return
        val p = JSONObject().put("lat", l.latitude).put("lon", l.longitude).put("acc", l.accuracy.toDouble()).put("tst", l.time / 1000.0)
        if (l.hasSpeed()) p.put("vel", l.speed * 3.6) else p.put("vel", JSONObject.NULL)
        js("window.kayakKonum && window.kayakKonum($p)")
    }

    fun js(kod: String) = ana.post { web?.get()?.evaluateJavascript(kod, null) }

    // Uygulama durumunu sayfaya bildirir (konum izni, takip modu, bildirim izni).
    fun durumGonder() = ana.post {
        val e = ekran?.get() ?: return@post
        val izin = when {
            KonumServisi.konumIzniVar(e) && KonumServisi.arkaPlanIzniVar(e) -> "her-zaman"
            KonumServisi.konumIzniVar(e) -> "kullanirken"
            Ayar.konumSoruldu -> "yok"
            else -> "sorulmadi"
        }
        val d = JSONObject()
            .put("konumIzni", izin)
            .put("tamKonum", e.checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION) == android.content.pm.PackageManager.PERMISSION_GRANTED)
            .put("mod", Ayar.mod)
            .put("takip", if (Ayar.mod == -1) "gizli" else Ayar.takip)
            .put("kimlik", Ayar.kimlikVar)
            .put("bildirim", Bildirim.izinVar(e))
            .put("dusme", Ayar.dusme)
            .put("nabiz", false)
            .put("platform", "android")
            .put("surum", BuildConfigBilgi.surum(e))
        web?.get()?.evaluateJavascript("window.kayakUygulamaDurum && window.kayakUygulamaDurum($d)", null)
    }

    // Sayfadan gelen ileti (JS iş parçacığından) → ana iş parçacığında işlenir.
    class Arayuz {
        @JavascriptInterface
        fun postMessage(json: String) {
            val g = try { JSONObject(json) } catch (_: Exception) { return }
            ana.post { isle(g) }
        }
    }

    private fun guvenliSunucu(s: String) = try {
        val u = java.net.URL(s); u.protocol == "https" && (u.host == "aksi.systems" || u.host == "aksi.aksisystems.workers.dev")
    } catch (_: Exception) { false }

    private fun isle(g: JSONObject) {
        val e = ekran?.get() ?: return
        // Yalnız Snowbud sayfası köprüyü kullanabilir.
        val adres = web?.get()?.url ?: return
        if (android.net.Uri.parse(adres).host != "aksi.systems") return
        when (g.optString("tur")) {
            "kimlik" -> {
                val id = g.optString("id"); val a = g.optString("anahtar"); val s = g.optString("sunucu")
                if (id.isNotEmpty() && a.isNotEmpty() && guvenliSunucu(s)) {
                    val yeni = Ayar.kaydet(id, a, s)
                    if (yeni) e.bildirimIzniIste()
                    e.konumIzniIste()
                    KonumServisi.guncelle(e)
                }
            }
            "cikis" -> { Ayar.cikis(); KonumServisi.ornek?.stopSelf() }
            "gizli" -> {
                if (g.optBoolean("gizli")) { if (Ayar.mod != -1) Ayar.mod = -1 }
                else if (Ayar.mod == -1) Ayar.mod = 2
                KonumServisi.guncelle(e)
            }
            "takip" -> {
                val t = g.optString("mod")
                if (t == "gizli") { Ayar.mod = -1; KonumServisi.guncelle(e) }
                else if (t.isNotEmpty()) {
                    if (Ayar.mod == -1) Ayar.mod = 2
                    Ayar.takip = t
                    KonumServisi.ornek?.takipDegisti() ?: KonumServisi.guncelle(e)
                }
            }
            "bildirimIzni" -> e.bildirimIzniIste()
            "ayarlar" -> e.ayarlariAc()
            "durum" -> {}
            "dusme" -> { Ayar.dusme = g.optBoolean("acik", true); Dusme.guncelle(e) }
            "dusmeIptal" -> Dusme.iptal(e)
            "dusmeYardim" -> Dusme.yardimCagir(e)
            "dusmeDene" -> Dusme.deneme(e)
            "nabiz" -> js("window.kayakNabiz && window.kayakNabiz({ ornekler: [], hata: 'Nabız şimdilik yalnız iPhone + Apple Saat ile' })")
        }
        durumGonder()
    }
}

object BuildConfigBilgi {
    fun surum(c: android.content.Context): String = try { c.packageManager.getPackageInfo(c.packageName, 0).versionName ?: "" } catch (_: Exception) { "" }
    fun kod(c: android.content.Context): Long = try {
        val p = c.packageManager.getPackageInfo(c.packageName, 0)
        if (android.os.Build.VERSION.SDK_INT >= 28) p.longVersionCode else @Suppress("DEPRECATION") p.versionCode.toLong()
    } catch (_: Exception) { 0 }
}
