package systems.aksi.snowbud

import android.content.Context
import android.content.SharedPreferences

// Uygulamanın kalıcı ayarları (iOS'taki UserDefaults karşılığı).
object Ayar {
    private lateinit var p: SharedPreferences
    fun baslat(c: Context) { if (!::p.isInitialized) p = c.applicationContext.getSharedPreferences("snowbud", Context.MODE_PRIVATE) }

    var id: String? get() = p.getString("id", null); set(v) = p.edit().putString("id", v).apply()
    var anahtar: String? get() = p.getString("anahtar", null); set(v) = p.edit().putString("anahtar", v).apply()
    var sunucu: String? get() = p.getString("sunucu", null); set(v) = p.edit().putString("sunucu", v).apply()
    // 2 hareket (sık), 1 seyrek, -1 sessiz/gizli — sunucu setConfiguration ile belirler.
    var mod: Int get() = p.getInt("mod", 2); set(v) = p.edit().putInt("mod", v).apply()
    var aralik: Double get() = p.getFloat("aralik", 30f).toDouble(); set(v) = p.edit().putFloat("aralik", v.toFloat()).apply()
    var mesafe: Double get() = p.getFloat("mesafe", 50f).toDouble(); set(v) = p.edit().putFloat("mesafe", v.toFloat()).apply()
    var saatDisi: Boolean get() = p.getBoolean("saatDisi", false); set(v) = p.edit().putBoolean("saatDisi", v).apply()   // lift saatleri dışı
    var takip: String get() = p.getString("takip", "guvenli")!!; set(v) = p.edit().putString("takip", v).apply()
    var dusme: Boolean get() = p.getBoolean("dusme", true); set(v) = p.edit().putBoolean("dusme", v).apply()
    var konumSoruldu: Boolean get() = p.getBoolean("konumSoruldu", false); set(v) = p.edit().putBoolean("konumSoruldu", v).apply()
    var sonGuncellemeBakis: Long get() = p.getLong("guncellemeBakis", 0); set(v) = p.edit().putLong("guncellemeBakis", v).apply()

    val kimlikVar get() = id != null && anahtar != null && sunucu != null

    fun kaydet(yeniId: String, yeniAnahtar: String, yeniSunucu: String): Boolean {
        val yeni = id != yeniId || anahtar != yeniAnahtar
        p.edit().putString("id", yeniId).putString("anahtar", yeniAnahtar).putString("sunucu", yeniSunucu).apply()
        if (yeni) mod = 2
        return yeni
    }

    fun cikis() { p.edit().remove("id").remove("anahtar").remove("sunucu").remove("mod").apply() }
}
