package systems.aksi.snowbud

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.webkit.GeolocationPermissions
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

// aksi.systems/snowboard sayfasını tam ekran açar (iOS uygulamasının Android karşılığı).
class AnaEkran : Activity() {
    companion object {
        const val SAYFA = "https://aksi.systems/snowboard/"
        const val GUNCELLEME = "https://aksi.systems/Aksi/kayak-yukle/android.json"
        private const val IZIN_KONUM = 1
        private const val IZIN_ARKA = 2
        private const val IZIN_BILDIRIM = 3
        private const val IZIN_MIKROFON = 4
        private const val DOSYA = 10
    }

    private lateinit var web: WebView
    private var bekleyenSes: PermissionRequest? = null
    private var dosyaGeri: ValueCallback<Array<Uri>>? = null
    private var arkaPlanSoruldu = false

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        Ayar.baslat(this); Bildirim.kanallar(this)
        web = WebView(this)
        web.setBackgroundColor(Color.rgb(15, 20, 48))
        setContentView(web)
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            setGeolocationEnabled(true)
            cacheMode = WebSettings.LOAD_DEFAULT
            userAgentString = "$userAgentString SnowbudAndroid/${BuildConfigBilgi.surum(this@AnaEkran)}"
        }
        WebView.setWebContentsDebuggingEnabled((applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0)
        web.addJavascriptInterface(Kopru.Arayuz(), "KayakAndroid")
        Kopru.bagla(web, this)
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest): Boolean {
                val u = r.url
                if (u.scheme == "about" || u.scheme == "blob" || u.scheme == "data") return false
                if (u.host == "aksi.systems" || u.host == "aksi.aksisystems.workers.dev") return false
                try { startActivity(Intent(Intent.ACTION_VIEW, u)) } catch (_: Exception) { }
                return true
            }
            override fun onPageFinished(v: WebView, url: String?) { Kopru.durumGonder(); bildirimdenAc(intent) }
            override fun onRenderProcessGone(v: WebView, d: android.webkit.RenderProcessGoneDetail?): Boolean { recreate(); return true }
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onGeolocationPermissionsShowPrompt(origin: String, cb: GeolocationPermissions.Callback) {
                cb.invoke(origin, Uri.parse(origin).host == "aksi.systems", false)
            }
            // Bas-konuş: mikrofon izni uygulamadan alınır, sayfa için ayrıca sorulmaz.
            override fun onPermissionRequest(r: PermissionRequest) {
                runOnUiThread {
                    if (r.origin.host != "aksi.systems") { r.deny(); return@runOnUiThread }
                    if (!r.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) { r.grant(r.resources); return@runOnUiThread }
                    if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) r.grant(r.resources)
                    else { bekleyenSes = r; requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), IZIN_MIKROFON) }
                }
            }
            override fun onShowFileChooser(v: WebView, cb: ValueCallback<Array<Uri>>, p: FileChooserParams): Boolean {
                dosyaGeri?.onReceiveValue(null); dosyaGeri = cb
                return try { startActivityForResult(p.createIntent(), DOSYA); true } catch (_: Exception) { dosyaGeri = null; false }
            }
        }
        val link = linkAdresi(intent)
        if (link != null) web.loadUrl(link) else if (b != null) web.restoreState(b) else web.loadUrl(SAYFA)
        if (Ayar.kimlikVar) { konumIzniIste(); KonumServisi.guncelle(this) }
    }

    override fun onSaveInstanceState(o: Bundle) { super.onSaveInstanceState(o); web.saveState(o) }

    override fun onNewIntent(i: Intent) { super.onNewIntent(i); setIntent(i); linkAdresi(i)?.let { web.loadUrl(it) }; bildirimdenAc(i) }

    // Davet/aktarım linki: yalnız https://aksi.systems/snowboard… adresleri uygulamada açılır.
    private fun linkAdresi(i: Intent?): String? {
        val u = i?.data ?: return null
        if (i.action != Intent.ACTION_VIEW || u.scheme != "https" || u.host != "aksi.systems" || !(u.path ?: "").startsWith("/snowboard")) return null
        i.data = null
        return u.toString()
    }

    // Sohbet bildirimine dokununca sohbet açılır.
    private fun bildirimdenAc(i: Intent?) {
        val etiket = i?.getStringExtra("etiket") ?: return
        if (etiket == "sohbet") web.evaluateJavascript("location.hash = '#sohbet'", null)
        i.removeExtra("etiket")
    }

    override fun onResume() {
        super.onResume()
        web.onResume()
        Kopru.gorunur = true
        Kopru.durumGonder()
        if (Ayar.kimlikVar) KonumServisi.guncelle(this)
        guncellemeBak()
    }

    override fun onPause() { Kopru.gorunur = false; web.onPause(); super.onPause() }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() { if (web.canGoBack()) web.goBack() else moveTaskToBack(true) }

    // ---- izinler ----
    fun konumIzniIste() {
        if (!KonumServisi.konumIzniVar(this)) {
            Ayar.konumSoruldu = true
            requestPermissions(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION), IZIN_KONUM)
        } else arkaPlanIste()
    }

    // Telefon cebindeyken de görünmek için "Her zaman izin ver" (Android 10+ ayrı izin; 11+ ayar sayfasında seçilir).
    private fun arkaPlanIste() {
        if (KonumServisi.arkaPlanIzniVar(this) || arkaPlanSoruldu) return
        arkaPlanSoruldu = true
        AlertDialog.Builder(this)
            .setTitle("Konum: Her zaman")
            .setMessage("Telefon cebindeyken de grubun seni haritada görebilmesi için açılan ekranda “Her zaman izin ver”i seç.\n\nLift saatleri dışında pil için daha seyrek gönderilir.")
            .setPositiveButton("Devam") { _, _ -> requestPermissions(arrayOf(Manifest.permission.ACCESS_BACKGROUND_LOCATION), IZIN_ARKA) }
            .setNegativeButton("Sonra", null)
            .show()
    }

    fun bildirimIzniIste() {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), IZIN_BILDIRIM)
        else if (!Bildirim.izinVar(this)) ayarlariAc()
    }

    fun ayarlariAc() {
        try { startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null))) } catch (_: Exception) { }
    }

    override fun onRequestPermissionsResult(kod: Int, izinler: Array<out String>, sonuc: IntArray) {
        super.onRequestPermissionsResult(kod, izinler, sonuc)
        val verildi = sonuc.isNotEmpty() && sonuc.any { it == PackageManager.PERMISSION_GRANTED }
        when (kod) {
            IZIN_KONUM -> { if (verildi) { KonumServisi.guncelle(this); arkaPlanIste() } }
            IZIN_ARKA -> KonumServisi.guncelle(this)
            IZIN_MIKROFON -> { bekleyenSes?.let { if (verildi) it.grant(it.resources) else it.deny() }; bekleyenSes = null }
        }
        Kopru.durumGonder()
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(kod: Int, sonuc: Int, veri: Intent?) {
        super.onActivityResult(kod, sonuc, veri)
        if (kod == DOSYA) { dosyaGeri?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(sonuc, veri)); dosyaGeri = null }
    }

    // ---- güncelleme: yükleme sayfasındaki android.json'a bakılır; yeni sürüm varsa indirme sayfası açılır ----
    private fun guncellemeBak() {
        val simdi = System.currentTimeMillis()
        if (simdi - Ayar.sonGuncellemeBakis < 3 * 3600_000L) return
        Ayar.sonGuncellemeBakis = simdi
        val benim = BuildConfigBilgi.kod(this)
        KonumServisi.ag.execute {
            try {
                val b = URL("$GUNCELLEME?t=$simdi").openConnection() as HttpURLConnection
                b.connectTimeout = 10000; b.readTimeout = 10000
                val j = JSONObject(b.inputStream.bufferedReader().use { it.readText() }); b.disconnect()
                val kod = j.optLong("kod"); val surum = j.optString("surum"); val dosya = j.optString("dosya")
                if (kod > benim && dosya.isNotEmpty()) runOnUiThread {
                    if (isFinishing) return@runOnUiThread
                    AlertDialog.Builder(this)
                        .setTitle("Güncelleme var")
                        .setMessage("Snowbud $surum hazır. İndirip mevcut uygulamanın üzerine kur; grubun ve ayarların kaybolmaz.")
                        .setPositiveButton("İndir") { _, _ ->
                            val u = if (dosya.startsWith("http")) dosya else "https://aksi.systems/Aksi/kayak-yukle/$dosya"
                            try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("$u?v=$kod"))) } catch (_: Exception) { }
                        }
                        .setNegativeButton("Sonra") { _, _ -> Ayar.sonGuncellemeBakis = System.currentTimeMillis() }
                        .show()
                }
            } catch (_: Exception) { }
        }
    }
}
