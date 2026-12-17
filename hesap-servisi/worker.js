// Aksi hesap servisi (aksi-hesap.<alt-alan>.workers.dev)
// Aile kullanıcıları, roller (yonetici | aile), alan yetkileri (ev | tekne), kişisel ve ortak ayarlar.
// Tüm veri tek bir SQLite tabanlı Durable Object'te ("aksi") durur. Şifreler PBKDF2-SHA256 ile,
// oturum belirteçleri yalnızca SHA-256 özetiyle saklanır. Düz metin şifre/belirteç günlüğe yazılmaz.
import { DurableObject, WorkerEntrypoint } from 'cloudflare:workers';

const KAYNAKLAR = ['https://taylanaksongur.github.io', 'https://aksi.systems']; // izinli sayfa kaynakları
const ALANLAR = ['ev', 'tekne'];          // yetki verilebilen alanlar
const ORTAK_ALANLAR = ['ev', 'tekne', 'aksi', 'plan']; // ortak ayar alanları (aksi: giriş yapan herkes okur; plan: sihirbazla kurulan evin planı, ev yetkisi gerekir)
const ROLLER = ['yonetici', 'aile'];
// Köprü adına göre gereken alan (herhangi biri yeter). Listede olmayan köprüye yalnızca yönetici ulaşır.
const KOPRU_ALAN = { ihost: ['ev'], kamera: ['ev', 'tekne'] };
// Kamera köprüsünde kameranın bağlı olduğu alan (kamera-koprusu/worker.js'deki KAMERALAR ile aynı tutulmalı).
const KAMERA_ALAN = { on: 'tekne', arka: 'tekne', yemek: 'ev', oturma: 'ev', bahce: 'ev', cocuk: 'ev' };
const TUR = 100000;                        // Workers'ta PBKDF2 üst sınırı 100 000
const OTURUM_MS = 180 * 86400000;          // 180 gün, her kullanımda kayar
const UZATMA_ARALIGI_MS = 86400000;        // kayan süre en çok günde bir yazılır (yazma kotası için)
const DENEME_PENCERE_MS = 15 * 60000;
const DENEME_KULLANICI = 5;                // kullanıcı+IP başına 15 dk'da hatalı deneme
const DENEME_IP = 20;                      // IP başına 15 dk'da hatalı deneme (tüm kullanıcı adları)
const DENEME_AD = 20;                      // kullanıcı adı başına 15 dk'da hatalı deneme (tüm IP'ler; olmayan adlar da sayılır)
const KISISEL_SINIR = 64 * 1024;
const ORTAK_SINIR = 512 * 1024;
const GOVDE_SINIR = 600 * 1024;

// ---------- iPhone widget'ları ----------
// Widget'a şifre girilemez: kendi belirtecini alır, ekranda kısa bir kod gösterir, yönetici kodu widget.html'de onaylar.
// Widget belirteci (w_…) oturum DEĞİLDİR: yalnız durum okur ve cihaz komutu gönderir; ayar, kullanıcı, kurulum yollarına giremez.
const WIDGET_KOD_MS = 10 * 60000;          // onay kodu 10 dk geçerli
const WIDGET_MS = 180 * 86400000;          // 180 gün hiç kullanılmazsa düşer
const WIDGET_DENEME = 10;                  // IP başına 15 dk'da en çok 10 yeni kod
const WIDGET_BEKLEYEN = 30;                // aynı anda onay bekleyen en çok kod
const WIDGET_HARF = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // karışan harfler (I, O, 0, 1) yok; 32 harf
const ODA_AD = { salon: 'Salon', yemek: 'Yemek alanı', mutfak: 'Mutfak', antre: 'Antre', wc: 'WC', merdiven: 'Merdiven', veranda: 'Veranda', bahce: 'Bahçe',
  cocuk: 'Çocuk odası', banyo2: 'Banyo', yatak: 'Yatak odası', muzik: 'Müzik odası', hol: 'Hol', koridor: 'Koridor', dus: 'Duş', giyinme: 'Giyinme odası',
  sol3: 'Sol teras', calisma: 'Çalışma odası', banyo3: 'Banyo', merdiven3: 'Merdiven', sag3: 'Sağ teras' };
const ISIK_TUR = ['spot', 'pendant', 'sconce', 'lamp', 'strip'];

// ---------- gruplar: her aile ayrı Durable Object. "aksi" ilk (mevcut) gruptur, verisi yerinde kalır. ----------
const ANA = 'aksi';
const DIZIN = '~dizin';   // kullanıcı adı -> grup (adlar tüm evlerde tektir, girişte ev kodu gerekmez)
const GRUP_RE = /^[0-9a-f]{8}$/;
// Oturumlu istekte grup belirtecin önekinden; oturumsuz üç yolda gövdeden okunur.
// Yalnız davetle açılmış evler kabul edilir (dizinde kayıtlı): uydurma ev kodu yeni, boş nesne oluşturamaz.
const BILINEN = new Set();
async function grupBul(request, env) {
  const g = await grupAday(request, env);
  if (g === ANA || BILINEN.has(g)) return g;
  if (await env.HESAP.get(env.HESAP.idFromName(DIZIN)).grupVar(g)) { BILINEN.add(g); return g; }
  return null;
}
async function grupAday(request, env) {
  const yol = new URL(request.url).pathname.replace(/\/+$/, '');
  if (request.method === 'POST' && ['/giris', '/kurulum', '/kopru/kayit'].includes(yol)) {
    if (Number(request.headers.get('Content-Length') || 0) > GOVDE_SINIR) return ANA;
    let b; try { b = await request.clone().json(); } catch { return ANA; }
    if (yol === '/giris') {
      const ad = String(b?.kullanici || '').trim().toLowerCase();
      const g = ad.split('@')[1];
      if (GRUP_RE.test(g || '')) return g;
      return (await env.HESAP.get(env.HESAP.idFromName(DIZIN)).dizinBul(ad)) || ANA;
    }
    return GRUP_RE.test(b?.grup || '') ? b.grup : ANA;
  }
  if (yol === '/durum') { const g = new URL(request.url).searchParams.get('grup'); return GRUP_RE.test(g || '') ? g : ANA; }
  const t = (request.headers.get('Authorization') || '').match(/^Bearer\s+([0-9a-f]{8})\./);
  return t ? t[1] : ANA;
}

// ---------- giriş noktası: CORS + Durable Object'e yönlendirme ----------
function corsBasliklari(origin) {
  const h = { 'Vary': 'Origin' };
  if (KAYNAKLAR.includes(origin)) Object.assign(h, {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
  });
  return h;
}

/* ---------- YouTube aracısına ikinci yol: yayin.aksi.systems'i engelleyen ağlar (ör. şirket) için aynı istekleri ev bilgisayarına iletir ----------
   Oturum denetimini aracı yapar (/ac → /ben). Yalnız aracının bilinen yolları geçer. */
const YAYIN = 'https://yayin.aksi.systems';
async function yayinIlet(request, cors) {
  const u = new URL(request.url), alt = u.pathname.slice(6);
  if (request.method !== 'GET' || !/^\/(ac|durum|s\/[\w-]{24}\/(s\.m3u8|init\.mp4|p\d{5}\.m4s))$/.test(alt)) return yanit(404, { hata: 'yok' }, cors);
  const h = new Headers(), a = request.headers.get('Authorization');
  if (a && alt === '/ac') h.set('Authorization', a);
  let r;
  try { r = await fetch(YAYIN + alt + u.search, { headers: h }); } catch { r = null; }
  if (!r || r.status >= 520) return yanit(502, { hata: 'Ev bilgisayarına ulaşılamadı' }, cors);
  const o = new Headers(cors);
  for (const k of ['Content-Type', 'Cache-Control']) { const v = r.headers.get(k); if (v) o.set(k, v); }
  if (!o.has('Access-Control-Allow-Origin')) o.set('Access-Control-Allow-Origin', '*');
  return new Response(r.body, { status: r.status, headers: o });
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    const cors = corsBasliklari(origin);
    if (origin && !KAYNAKLAR.includes(origin)) return yanit(403, { hata: 'Bu kaynağa izin yok' }, cors);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (new URL(request.url).pathname.startsWith('/yayin/')) return yayinIlet(request, cors);
    let r;
    try {
      const grup = await grupBul(request, env);
      if (!grup) return yanit(401, { hata: 'Geçersiz ev kodu ya da oturum' }, cors);
      const ic = new Request(request);
      ic.headers.set('X-Grup', grup);   // dışarıdan gelen değer her zaman ezilir
      r = await env.HESAP.get(env.HESAP.idFromName(grup)).fetch(ic);
    } catch (e) {
      return yanit(503, { hata: 'Servis geçici olarak kullanılamıyor' }, cors);
    }
    const h = new Headers(r.headers);
    for (const [k, v] of Object.entries(cors)) h.set(k, v);
    return new Response(r.body, { status: r.status, headers: h });
  },
};

// ---------- iç kapı: yalnız Cloudflare servis bağlantısıyla (entrypoint "IcKamera") çağrılabilir, internetten ulaşılamaz ----------
export class IcKamera extends WorkerEntrypoint {
  async kamera(grup) {
    if (!GRUP_RE.test(grup || '') || !(await this.env.HESAP.get(this.env.HESAP.idFromName(DIZIN)).grupVar(grup))) return null;
    return this.env.HESAP.get(this.env.HESAP.idFromName(grup)).icKamera();
  }
}

// ---------- yardımcılar ----------
function yanit(durum, veri, ek = {}) {
  return new Response(JSON.stringify(veri), {
    status: durum,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...ek },
  });
}
class Hata extends Error { constructor(durum, mesaj, ek) { super(mesaj); this.durum = durum; this.ek = ek; } }
const enc = new TextEncoder();
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const unhex = s => new Uint8Array(s.match(/../g).map(x => parseInt(x, 16)));
const b64url = b => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const rastgele = n => crypto.getRandomValues(new Uint8Array(n));
const sha256 = async s => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));

async function pbkdf2(sifre, tuz, tur) {
  const k = await crypto.subtle.importKey('raw', enc.encode(sifre), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: tuz, iterations: tur }, k, 256));
}
function sabitZamanliEsit(a, b) {
  if (a.length !== b.length) return false;
  let f = 0;
  for (let i = 0; i < a.length; i++) f |= a[i] ^ b[i];
  return f === 0;
}

function adDogrula(ad) {
  if (typeof ad !== 'string' || !ad.trim() || ad.trim().length > 60) throw new Hata(400, 'Ad 1-60 karakter olmalı');
  return ad.trim();
}
function kullaniciDogrula(k) {
  if (typeof k !== 'string') throw new Hata(400, 'Kullanıcı adı gerekli');
  k = k.trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,32}$/.test(k)) throw new Hata(400, 'Kullanıcı adı 3-32 karakter; harf, rakam, . _ - olabilir');
  return k;
}
function sifreDogrula(s) {
  if (typeof s !== 'string' || s.length < 8 || s.length > 200) throw new Hata(400, 'Şifre en az 8 karakter olmalı');
  return s;
}
function rolDogrula(r) {
  if (!ROLLER.includes(r)) throw new Hata(400, 'Rol yonetici ya da aile olmalı');
  return r;
}
function alanlarDogrula(a) {
  if (!Array.isArray(a) || a.some(x => !ALANLAR.includes(x))) throw new Hata(400, 'Alanlar yalnızca ev ve tekne olabilir');
  return [...new Set(a)];
}

// ---------- Durable Object ----------
export class HesapDeposu extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS kullanicilar (
        id TEXT PRIMARY KEY, ad TEXT NOT NULL, kullanici TEXT NOT NULL UNIQUE,
        rol TEXT NOT NULL, alanlar TEXT NOT NULL, tuz TEXT NOT NULL, ozet TEXT NOT NULL, tur INTEGER NOT NULL,
        olusturma INTEGER NOT NULL, son_giris INTEGER);
      CREATE TABLE IF NOT EXISTS oturumlar (
        ozet TEXT PRIMARY KEY, kullanici_id TEXT NOT NULL, bitis INTEGER NOT NULL, uzatma INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS oturum_kullanici ON oturumlar(kullanici_id);
      CREATE TABLE IF NOT EXISTS kisisel (
        kullanici_id TEXT PRIMARY KEY, veri TEXT NOT NULL, surum INTEGER NOT NULL, guncelleme INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS ortak (
        alan TEXT PRIMARY KEY, veri TEXT NOT NULL, surum INTEGER NOT NULL, guncelleme INTEGER NOT NULL, guncelleyen TEXT);
      CREATE TABLE IF NOT EXISTS kopruler (
        ad TEXT PRIMARY KEY, url TEXT NOT NULL, anahtar_ozet TEXT NOT NULL, guncelleme INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS gizli (ad TEXT PRIMARY KEY, veri TEXT NOT NULL, guncelleme INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS dizin (kullanici TEXT PRIMARY KEY, grup TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS gruplar (grup TEXT PRIMARY KEY, olusturma INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS davet (ozet TEXT PRIMARY KEY, bitis INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS kopru_izin (ad TEXT PRIMARY KEY, ozet TEXT NOT NULL, bitis INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS denemeler (
        anahtar TEXT PRIMARY KEY, sayi INTEGER NOT NULL, baslangic INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS widgetlar (
        ozet TEXT PRIMARY KEY, kod TEXT, ad TEXT NOT NULL, kullanici_id TEXT, bitis INTEGER NOT NULL, olusturma INTEGER NOT NULL, son INTEGER);
    `);
    this.sahte = null; // olmayan kullanıcıda da aynı süreyi harcamak için
  }

  // Dizin (yalnız "~dizin" örneğinde). Ana evin eski kullanıcıları dizinde olmayabilir: ana ev ayrıca sorulur.
  grupVar(g) { return !!this.sql.exec('SELECT grup FROM gruplar WHERE grup = ?', g).toArray()[0]; }
  grupEkle(g) { this.sql.exec('INSERT OR IGNORE INTO gruplar (grup, olusturma) VALUES (?,?)', g, Date.now()); }
  dizinBul(k) { return this.sql.exec('SELECT grup FROM dizin WHERE kullanici = ?', k).toArray()[0]?.grup || null; }
  async dizinAyir(k, grup) {
    const v = this.dizinBul(k);
    if (v) return v === grup;
    if (grup !== ANA && await this.env.HESAP.get(this.env.HESAP.idFromName(ANA)).kullaniciVar(k)) return false;
    this.sql.exec('INSERT OR IGNORE INTO dizin (kullanici, grup) VALUES (?,?)', k, grup);
    return this.dizinBul(k) === grup;
  }
  dizinBirak(k, grup) { this.sql.exec('DELETE FROM dizin WHERE kullanici = ? AND grup = ?', k, grup); }
  kullaniciVar(k) { return !!this.kullaniciBul('kullanici', k); }
  async adAyir(k) {
    if (!(await this.env.HESAP.get(this.env.HESAP.idFromName(DIZIN)).dizinAyir(k, this.grup)))
      throw new Hata(409, 'Bu kullanıcı adı alınmış, başka bir ad seç');
  }

  digiturkKaydet(pem) {
    pem = String(pem || '');
    if (pem.length > 20000 || !/-----BEGIN CERTIFICATE-----/.test(pem) || !/-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/.test(pem)) throw new Hata(400, 'Sertifika paketi geçersiz');
    this.sql.exec("INSERT OR REPLACE INTO gizli (ad, veri, guncelleme) VALUES ('digiturk', ?, ?)", JSON.stringify({ pem }), Date.now());
  }
  // Yalnız yeni evlerin kurulumunda (RPC): ana evin paylaştığı Digiturk sertifikası
  anaDigiturk() { const g = this.sql.exec("SELECT veri FROM gizli WHERE ad = 'digiturk'").toArray()[0]; return g ? JSON.parse(g.veri).pem : null; }

  // Ana evin canlı yayın listesi: tüm evlere temel liste (RPC ile de okunur)
  anaYayinlar() { const g = this.sql.exec("SELECT veri, guncelleme FROM gizli WHERE ad = 'yayinlar'").toArray()[0]; return g ? { yayinlar: JSON.parse(g.veri), guncelleme: g.guncelleme } : { yayinlar: [], guncelleme: 0 }; }

  // Kamera servisinin iç kapısı (IcKamera) çağırır: evin Imou bilgileri ve kamera listesi.
  icKamera() {
    const g = this.sql.exec("SELECT veri FROM gizli WHERE ad = 'imou'").toArray()[0];
    const plan = this.ayarOku('ortak', 'alan', 'plan').veri || {};
    return { imou: g ? JSON.parse(g.veri) : null, kameralar: plan.kameralar || [] };
  }

  // Yalnız ana evin yöneticisi yeni ev açarken (RPC) çağrılır.
  davetKoy(ozet, bitis) { this.sql.exec('INSERT INTO davet (ozet, bitis) VALUES (?,?)', ozet, bitis); }

  async fetch(request) {
    this.grup = request.headers.get('X-Grup') || ANA;
    try {
      return await this.yonlendir(request);
    } catch (e) {
      if (e instanceof Hata) return yanit(e.durum, { hata: e.message, ...(e.ek || {}) });
      console.error('beklenmeyen hata', e && e.name); // ayrıntı (gövde, belirteç) günlüğe yazılmaz
      return yanit(500, { hata: 'Sunucu hatası' });
    }
  }

  async kopruKayit(b) {
    const ad = String(b.ad || ''), adres = String(b.url || '').replace(/\/+$/, ''), anahtar = String(b.anahtar || '');
    if (!/^[a-z0-9-]{1,30}$/.test(ad)) throw new Hata(400, 'Geçersiz köprü adı');
    if (!/^https:\/\/[a-z0-9.-]+(:\d+)?$/.test(adres)) throw new Hata(400, 'Geçersiz adres');
    if (anahtar.length < 16 || anahtar.length > 200) throw new Hata(400, 'Anahtar 16-200 karakter olmalı');
    const ozet = hex(await crypto.subtle.digest('SHA-256', enc.encode('kopru:' + anahtar)));
    const var_ = this.sql.exec('SELECT anahtar_ozet FROM kopruler WHERE ad = ?', ad).toArray()[0];
    if (var_ && var_.anahtar_ozet !== ozet) throw new Hata(403, 'Köprü anahtarı uyuşmuyor');
    if (!var_ && this.grup !== ANA) {   // yeni grupta köprü adı yalnız yöneticinin verdiği kodla sahiplenilir
      const izin = await sha256(String(b.izin || ''));
      const i = this.sql.exec('SELECT ad FROM kopru_izin WHERE ad = ? AND ozet = ? AND bitis > ?', ad, izin, Date.now()).toArray()[0];
      if (!i) throw new Hata(403, 'Köprü izin kodu gerekli');
      this.sql.exec('DELETE FROM kopru_izin WHERE ad = ?', ad);
    }
    this.sql.exec(`INSERT INTO kopruler (ad, url, anahtar_ozet, guncelleme) VALUES (?,?,?,?)
      ON CONFLICT(ad) DO UPDATE SET url = excluded.url, guncelleme = excluded.guncelleme`, ad, adres, ozet, Date.now());
    return yanit(200, { tamam: true });
  }

  // Yetki sunucuda her istekte denetlenir. Yönetici her köprüye girer; aile yalnızca alanı olan köprüye (kamerada kameranın alanına).
  kopruYetkisi(ben, ad, alt, u) {
    if (ben.rol === 'yonetici') return;
    const gerek = KOPRU_ALAN[ad];
    const al = this.alanlari(ben);
    if (!gerek || !gerek.some(a => al.includes(a))) throw new Hata(403, ad === 'ihost' ? 'Ev alanına erişimin yok' : 'Bu köprüye erişimin yok');
    if (ad === 'kamera' && alt === '/live') {
      const alan = KAMERA_ALAN[u.searchParams.get('cam')];
      if (!alan || !al.includes(alan)) throw new Hata(403, 'Bu kameranın alanına erişimin yok');
    }
  }

  async kopruIlet(request, ad, alt, ben, m) {
    const u = new URL(request.url);
    this.kopruYetkisi(ben, ad, alt, u);
    if (alt === '/' && m === 'DELETE') {   // yönetici köprü kaydını sıfırlar (yeni anahtar için)
      if (ben.rol !== 'yonetici') throw new Hata(403, 'Yalnız yönetici');
      this.sql.exec('DELETE FROM kopruler WHERE ad = ?', ad);
      return yanit(200, { tamam: true });
    }
    const k = this.sql.exec('SELECT url, guncelleme FROM kopruler WHERE ad = ?', ad).toArray()[0];
    if (!k) throw new Hata(404, 'Köprü henüz kendini bildirmedi');
    if (alt === '/adres' && m === 'GET') return yanit(200, { url: k.url, guncelleme: k.guncelleme });
    let r;
    try {
      r = await fetch(k.url + alt + u.search, {
        method: m,
        headers: { 'Authorization': request.headers.get('Authorization') || '', 'Content-Type': 'application/json' },
        body: m === 'GET' || m === 'HEAD' ? undefined : await request.text(),
      });
    } catch (e) { throw new Hata(502, 'Köprüye ulaşılamadı (iHost kapalı ya da tünel değişti)'); }
    return new Response(await r.text(), { status: r.status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
  }

  async yonlendir(request) {
    const url = new URL(request.url);
    const yol = url.pathname.replace(/\/+$/, '') || '/';
    const m = request.method;
    const ip = request.headers.get('CF-Connecting-IP') || 'yerel';

    if (yol === '/widget/kod' && m === 'POST') return this.widgetKod(await this.govde(request), ip);
    const wb = (request.headers.get('Authorization') || '').match(/^Bearer\s+(w_[A-Za-z0-9_-]{40,60})$/);
    if (yol === '/durum' && m === 'GET' && url.searchParams.has('widget')) return this.widgetDurum(request, wb && wb[1]);
    if (wb) return this.widgetIstek(request, wb[1], yol, m);

    if (yol === '/durum' && m === 'GET') return yanit(200, { kurulu: this.kullaniciSayisi() > 0 });
    if (yol === '/kurulum' && m === 'POST') return this.kurulum(await this.govde(request));
    if (yol === '/giris' && m === 'POST') return this.giris(await this.govde(request), ip);

    // Ev köprüsü (iHost) kendi tünel adresini bildirir. İlk kayıt anahtarı sabitler; sonrakiler aynı anahtarla gelmeli.
    if (yol === '/kopru/kayit' && m === 'POST') return this.kopruKayit(await this.govde(request));
    // Ana evin iHost köprüsü Digiturk sertifikasını bildirir (köprü anahtarıyla); yeni evlerin kurulumunda onların köprüsüne aktarılır.
    if (yol === '/kopru/digiturk-sertifika' && m === 'POST') {
      if (this.grup !== ANA) throw new Hata(403, 'Yasak');
      const b = await this.govde(request);
      const ozet = hex(await crypto.subtle.digest('SHA-256', enc.encode('kopru:' + String(b.anahtar || ''))));
      const k = this.sql.exec("SELECT anahtar_ozet FROM kopruler WHERE ad = 'ihost'").toArray()[0];
      if (!k || k.anahtar_ozet !== ozet) throw new Hata(403, 'Köprü anahtarı uyuşmuyor');
      this.digiturkKaydet(b.pem); return yanit(200, { tamam: true });
    }

    const oturum = await this.oturumAl(request);
    const ben = oturum.kullanici;

    // Panel → hesap servisi → köprü. Panel köprü adresini bilmek zorunda kalmaz; adres değişse de bu yol aynı kalır.
    const kp = yol.match(/^\/kopru\/([a-z0-9-]+)(\/.*)?$/);
    if (kp) return this.kopruIlet(request, kp[1], kp[2] || '/', ben, m);

    if (yol === '/cikis' && m === 'POST') {
      this.sql.exec('DELETE FROM oturumlar WHERE ozet = ?', oturum.ozet);
      return yanit(200, { tamam: true });
    }
    if (yol === '/ben' && m === 'GET') {
      // Grubunu belirtmeyen denetleyici (bugünkü köprüler, kamera servisi) yalnız ana grubu kabul eder.
      if ((url.searchParams.get('grup') || ANA) !== this.grup) throw new Hata(403, 'Bu kullanıcı bu eve ait değil');
      return yanit(200, { kullanici: this.disaVer(ben), grup: this.grup });
    }
    if (yol === '/gruplar' && m === 'POST') {
      if (this.grup !== ANA || ben.rol !== 'yonetici') throw new Hata(403, 'Yeni ev yalnız ana yönetici tarafından açılır');
      const grup = hex(rastgele(4)), davet = b64url(rastgele(18)), bitis = Date.now() + 7 * 86400000;
      await this.env.HESAP.get(this.env.HESAP.idFromName(DIZIN)).grupEkle(grup);
      await this.env.HESAP.get(this.env.HESAP.idFromName(grup)).davetKoy(await sha256(davet), bitis);
      return yanit(201, { grup, davet, bitis, kod: grup + '.' + davet });
    }
    // Gizli bilgiler (ör. Imou appId/secret): yalnız yönetici yazar; geri okunurken gizli kısım dönmez.
    // Canlı yayın temel listesi: ana evin yöneticisi yayınlar, giriş yapmış herkes (her evde) okur.
    if (yol === '/varsayilan-yayinlar') {
      if (m === 'GET') return yanit(200, this.grup === ANA ? this.anaYayinlar() : await this.env.HESAP.get(this.env.HESAP.idFromName(ANA)).anaYayinlar());
      if (m === 'PUT') {
        if (this.grup !== ANA || ben.rol !== 'yonetici') throw new Hata(403, 'Yalnız ana evin yöneticisi');
        const l = (await this.govde(request)).yayinlar;
        if (!Array.isArray(l) || l.length > 100) throw new Hata(400, 'Liste geçersiz');
        const temiz = [];
        for (const y of l) {
          const ad = String(y && y.ad || '').trim().slice(0, 40), url = String(y && y.url || '').trim();
          let u; try { u = new URL(url); } catch { continue; }
          if (!ad || u.protocol !== 'https:' || u.username || u.password || url.length > 1000) continue;   // şifreli adres paylaşılmaz
          temiz.push({ ad, url });
        }
        this.sql.exec("INSERT OR REPLACE INTO gizli (ad, veri, guncelleme) VALUES ('yayinlar', ?, ?)", JSON.stringify(temiz), Date.now());
        return yanit(200, { tamam: true, sayi: temiz.length, atlanan: l.length - temiz.length });
      }
    }
    if (yol === '/gizli/digiturk') {
      if (ben.rol !== 'yonetici' || this.grup !== ANA) throw new Hata(403, 'Yalnız ana evin yöneticisi');
      if (m === 'PUT') { this.digiturkKaydet((await this.govde(request)).pem); return yanit(200, { tamam: true }); }
      if (m === 'DELETE') { this.sql.exec("DELETE FROM gizli WHERE ad = 'digiturk'"); return yanit(200, { tamam: true }); }
      const g = this.sql.exec("SELECT guncelleme FROM gizli WHERE ad = 'digiturk'").toArray()[0];
      return yanit(200, g ? { var: true, guncelleme: g.guncelleme } : { var: false });
    }
    // Yeni ev: Digiturk'ü kendi köprüsüne kurar. Sertifika tarayıcıya hiç gelmez, doğrudan evin köprüsüne gider.
    if (yol === '/digiturk-kur' && m === 'POST') {
      if (ben.rol !== 'yonetici') throw new Hata(403, 'Yalnız yönetici');
      const ip = String((await this.govde(request)).ip || '').trim();
      if (!/^(\d{1,3}\.){3}\d{1,3}$/.test(ip)) throw new Hata(400, 'Geçerli bir IP adresi yaz (ör. 192.168.1.60)');
      const pem = this.grup === ANA ? this.anaDigiturk() : await this.env.HESAP.get(this.env.HESAP.idFromName(ANA)).anaDigiturk();
      if (!pem) throw new Hata(409, 'Digiturk sertifikası henüz hazır değil; Aksi yöneticisine haber ver');
      const ic = new Request(request.url, { method: 'POST', headers: { Authorization: request.headers.get('Authorization') || '' }, body: JSON.stringify({ ip, pem, ad: 'Digiturk' }) });
      return this.kopruIlet(ic, 'ihost', '/digiturk/giris', ben, 'POST');
    }
    const gz = yol.match(/^\/gizli\/(imou)$/);
    if (gz) {
      if (ben.rol !== 'yonetici') throw new Hata(403, 'Yalnız yönetici');
      if (m === 'PUT') {
        const b = await this.govde(request), appId = String(b.appId || '').trim(), secret = String(b.secret || '').trim();
        if (!/^[A-Za-z0-9_-]{6,80}$/.test(appId) || !/^[A-Za-z0-9_-]{6,120}$/.test(secret)) throw new Hata(400, 'appId ve appSecret geçersiz görünüyor');
        this.sql.exec('INSERT OR REPLACE INTO gizli (ad, veri, guncelleme) VALUES (?,?,?)', gz[1], JSON.stringify({ appId, secret }), Date.now());
        return yanit(200, { tamam: true });
      }
      if (m === 'GET') {
        const g = this.sql.exec('SELECT veri, guncelleme FROM gizli WHERE ad = ?', gz[1]).toArray()[0];
        return yanit(200, g ? { var: true, appId: JSON.parse(g.veri).appId, guncelleme: g.guncelleme } : { var: false });
      }
      if (m === 'DELETE') { this.sql.exec('DELETE FROM gizli WHERE ad = ?', gz[1]); return yanit(200, { tamam: true }); }
    }
    if (yol === '/kopru-izni' && m === 'POST') {
      if (ben.rol !== 'yonetici') throw new Hata(403, 'Yalnız yönetici');
      const ad = String((await this.govde(request)).ad || '');
      if (!/^[a-z0-9-]{1,30}$/.test(ad)) throw new Hata(400, 'Geçersiz köprü adı');
      const izin = b64url(rastgele(18));
      this.sql.exec('INSERT OR REPLACE INTO kopru_izin (ad, ozet, bitis) VALUES (?,?,?)', ad, await sha256(izin), Date.now() + 86400000);
      return yanit(201, { ad, izin, grup: this.grup, kod: this.grup + '.' + izin });
    }
    if (yol === '/widgetlar' || yol.startsWith('/widgetlar/')) return this.widgetYonet(request, yol, m, ben);
    if (yol === '/sifre' && m === 'POST') return this.sifreDegistir(await this.govde(request), oturum, ip);

    if (yol === '/ayarlar/kisisel') {
      if (m === 'GET') return yanit(200, this.ayarOku('kisisel', 'kullanici_id', ben.id));
      if (m === 'PUT') return yanit(200, this.ayarYaz('kisisel', 'kullanici_id', ben.id, await this.govde(request), KISISEL_SINIR));
    }

    const o = yol.match(/^\/ayarlar\/ortak\/([a-z]+)$/);
    if (o) {
      const alan = o[1];
      if (!ORTAK_ALANLAR.includes(alan)) throw new Hata(404, 'Böyle bir alan yok');
      const gerek = alan === 'plan' ? 'ev' : alan;
      if (alan !== 'aksi' && !this.alanlari(ben).includes(gerek)) throw new Hata(403, 'Bu alana erişimin yok');
      if (m === 'GET') return yanit(200, this.ayarOku('ortak', 'alan', alan));
      if (m === 'PUT') {
        if (ben.rol !== 'yonetici') throw new Hata(403, 'Ortak ayarları yalnızca yönetici değiştirebilir');
        return yanit(200, this.ayarYaz('ortak', 'alan', alan, await this.govde(request), ORTAK_SINIR, ben.id));
      }
    }

    if (yol === '/kullanicilar' || yol.startsWith('/kullanicilar/')) {
      if (ben.rol !== 'yonetici') throw new Hata(403, 'Bu işlem yalnızca yönetici içindir');
      if (yol === '/kullanicilar') {
        if (m === 'GET') return yanit(200, { kullanicilar: this.sql.exec('SELECT * FROM kullanicilar ORDER BY olusturma').toArray().map(k => this.disaVer(k, true)) });
        if (m === 'POST') return this.kullaniciEkle(await this.govde(request));
      }
      const id = decodeURIComponent(yol.slice('/kullanicilar/'.length));
      if (m === 'PATCH') return this.kullaniciDuzenle(id, await this.govde(request), oturum);
      if (m === 'DELETE') return this.kullaniciSil(id);
    }

    throw new Hata(404, 'Bulunamadı');
  }

  // ---------- gövde ----------
  async govde(request) {
    const metin = await request.text();
    if (enc.encode(metin).length > GOVDE_SINIR) throw new Hata(413, 'İstek çok büyük');
    let j;
    try { j = JSON.parse(metin || '{}'); } catch { throw new Hata(400, 'Geçersiz JSON'); }
    if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Hata(400, 'Geçersiz istek');
    return j;
  }

  // ---------- kullanıcı ----------
  kullaniciSayisi() { return this.sql.exec('SELECT COUNT(*) AS n FROM kullanicilar').one().n; }
  yoneticiSayisi() { return this.sql.exec("SELECT COUNT(*) AS n FROM kullanicilar WHERE rol = 'yonetici'").one().n; }
  kullaniciBul(alan, deger) { return this.sql.exec(`SELECT * FROM kullanicilar WHERE ${alan} = ?`, deger).toArray()[0] || null; }
  alanlari(k) { return k.rol === 'yonetici' ? [...ALANLAR] : JSON.parse(k.alanlar); }
  disaVer(k, ayrinti = false) {
    const d = { id: k.id, ad: k.ad, kullanici: k.kullanici, rol: k.rol, alanlar: this.alanlari(k) };
    if (ayrinti) Object.assign(d, { olusturma: k.olusturma, sonGiris: k.son_giris });
    return d;
  }
  async sifreOzeti(sifre) {
    const tuz = rastgele(16);
    return { tuz: hex(tuz), ozet: hex(await pbkdf2(sifre, tuz, TUR)), tur: TUR };
  }

  async kurulum(b) {
    const ad = adDogrula(b.ad), kullanici = kullaniciDogrula(b.kullanici), sifre = sifreDogrula(b.sifre);
    if (this.kullaniciSayisi() > 0) throw new Hata(409, 'Kurulum zaten yapılmış');
    if (this.grup !== ANA) {
      const d = await sha256(String(b.davet || ''));
      if (!this.sql.exec('SELECT ozet FROM davet WHERE ozet = ? AND bitis > ?', d, Date.now()).toArray()[0])
        throw new Hata(403, 'Davet kodu geçersiz ya da süresi dolmuş');
    }
    const s = await this.sifreOzeti(sifre);
    // Özet hesaplanırken başka bir kurulum araya girmiş olabilir: denetim ve ekleme arasında await yok.
    if (this.kullaniciSayisi() > 0) throw new Hata(409, 'Kurulum zaten yapılmış');
    await this.adAyir(kullanici);
    if (this.kullaniciSayisi() > 0) throw new Hata(409, 'Kurulum zaten yapılmış');
    this.sql.exec('DELETE FROM davet');
    const id = hex(rastgele(8));
    this.sql.exec('INSERT INTO kullanicilar (id, ad, kullanici, rol, alanlar, tuz, ozet, tur, olusturma) VALUES (?,?,?,?,?,?,?,?,?)',
      id, ad, kullanici, 'yonetici', JSON.stringify(ALANLAR), s.tuz, s.ozet, s.tur, Date.now());
    return yanit(201, await this.oturumAc(this.kullaniciBul('id', id)));
  }

  async giris(b, ip) {
    if (typeof b.kullanici !== 'string' || typeof b.sifre !== 'string' || !b.kullanici || !b.sifre)
      throw new Hata(400, 'Kullanıcı adı ve şifre gerekli');
    const kullanici = b.kullanici.trim().toLowerCase().replace(/@[0-9a-f]{8}$/, '');
    const anahtarlar = await this.denemeAnahtarlari(kullanici, ip);
    // Sayaç PBKDF2'den ÖNCE artırılır: Durable Object özet beklerken başka istekleri alır,
    // denetim ve artış aynı senkron adımda olmazsa paralel istekler sınırı aşar.
    this.denemeAyir(anahtarlar);

    const k = this.kullaniciBul('kullanici', kullanici);
    let dogru = false;
    if (k) {
      dogru = await this.sifreDogruMu(k, b.sifre);
    } else {
      // Kullanıcı yoksa da aynı işi yap: süre farkından kullanıcı adı anlaşılmasın.
      if (!this.sahte) this.sahte = { tuz: rastgele(16), ozet: rastgele(32) };
      sabitZamanliEsit(await pbkdf2(b.sifre, this.sahte.tuz, TUR), this.sahte.ozet);
    }

    if (!dogru) throw new Hata(401, 'Kullanıcı adı ya da şifre hatalı');
    // Kullanıcı yeniden okunur: özet beklenirken silinmiş ya da şifresi değişmiş olabilir.
    const guncel = this.kullaniciBul('id', k.id);
    if (!guncel || guncel.ozet !== k.ozet) throw new Hata(401, 'Kullanıcı adı ya da şifre hatalı');
    this.denemeBasarili(anahtarlar);
    this.sql.exec('UPDATE kullanicilar SET son_giris = ? WHERE id = ?', Date.now(), k.id);
    return yanit(200, await this.oturumAc(guncel));
  }

  // ---------- hız sınırı ----------
  // k: kullanıcı+IP (5), i: IP (20), a: kullanıcı adı, IP'den bağımsız (20). Anahtarlar özetlenmiş saklanır.
  async denemeAnahtarlari(kullanici, ip) {
    return [
      ['k:' + await sha256(kullanici + '|' + ip), DENEME_KULLANICI],
      ['i:' + await sha256(ip), DENEME_IP],
      ['a:' + await sha256(kullanici), DENEME_AD],
    ];
  }
  // Senkron: süresi dolanları sil, sınırı denetle, hepsini artır. Arada await yok.
  denemeAyir(anahtarlar) {
    const simdi = Date.now();
    this.sql.exec('DELETE FROM denemeler WHERE baslangic < ?', simdi - DENEME_PENCERE_MS);
    let bekle = 0;
    for (const [a, sinir] of anahtarlar) {
      const d = this.sql.exec('SELECT * FROM denemeler WHERE anahtar = ?', a).toArray()[0];
      if (d && d.sayi >= sinir) bekle = Math.max(bekle, d.baslangic + DENEME_PENCERE_MS - simdi);
    }
    if (bekle > 0) {
      const dk = Math.max(1, Math.ceil(bekle / 60000));
      throw new Hata(429, `Çok fazla hatalı deneme. ${dk} dk sonra tekrar dene`, { bekle: dk * 60 });
    }
    for (const [a] of anahtarlar)
      this.sql.exec(`INSERT INTO denemeler (anahtar, sayi, baslangic) VALUES (?, 1, ?)
                     ON CONFLICT(anahtar) DO UPDATE SET sayi = sayi + 1`, a, simdi);
  }
  // Başarılı denemede: kullanıcı+IP sayacı silinir; IP ve kullanıcı adı sayaçlarından yalnızca bu deneme geri alınır
  // (gerçek kullanıcının girişi, başka yerden süren bir saldırının sayacını sıfırlamasın).
  denemeBasarili(anahtarlar) {
    const [[aK], ...digerleri] = anahtarlar;
    this.sql.exec('DELETE FROM denemeler WHERE anahtar = ?', aK);
    for (const [a] of digerleri)
      this.sql.exec('UPDATE denemeler SET sayi = MAX(sayi - 1, 0) WHERE anahtar = ?', a);
  }
  async sifreDogruMu(k, sifre) {
    return sabitZamanliEsit(await pbkdf2(sifre, unhex(k.tuz), k.tur), unhex(k.ozet));
  }

  // Her rol kendi şifresini değiştirir. Eski şifre girişle aynı hız sınırıyla doğrulanır.
  // Yanlış eski şifre 403 döner (401 istemcide oturumu kapatır).
  async sifreDegistir(b, oturum, ip) {
    if (typeof b.eski !== 'string' || !b.eski) throw new Hata(400, 'Eski şifre gerekli');
    const yeni = sifreDogrula(b.yeni);
    const ben = oturum.kullanici;
    const anahtarlar = await this.denemeAnahtarlari(ben.kullanici, ip);
    this.denemeAyir(anahtarlar);
    if (!(await this.sifreDogruMu(ben, b.eski))) throw new Hata(403, 'Eski şifre hatalı');
    const s = await this.sifreOzeti(yeni);
    // Beklemeler sırasında hesap silinmiş ya da şifre başka yerden değişmiş olabilir: yazmayla aynı adımda denetle.
    const guncel = this.kullaniciBul('id', ben.id);
    if (!guncel) throw new Hata(401, 'Hesap bulunamadı');
    if (guncel.ozet !== ben.ozet) throw new Hata(409, 'Şifre bu sırada başka yerden değişti, yeniden dene');
    this.denemeBasarili(anahtarlar);
    this.sql.exec('UPDATE kullanicilar SET tuz = ?, ozet = ?, tur = ? WHERE id = ?', s.tuz, s.ozet, s.tur, ben.id);
    // Bu kullanıcının diğer oturumları kapanır, bu oturum kalır.
    this.sql.exec('DELETE FROM oturumlar WHERE kullanici_id = ? AND ozet != ?', ben.id, oturum.ozet);
    this.sql.exec('DELETE FROM widgetlar WHERE kullanici_id = ?', ben.id);
    return yanit(200, { tamam: true });
  }

  async oturumAc(k) {
    const simdi = Date.now();
    this.sql.exec('DELETE FROM oturumlar WHERE bitis < ?', simdi);
    const token = (this.grup === ANA ? '' : this.grup + '.') + b64url(rastgele(32));
    this.sql.exec('INSERT INTO oturumlar (ozet, kullanici_id, bitis, uzatma) VALUES (?,?,?,?)',
      await sha256(token), k.id, simdi + OTURUM_MS, simdi);
    return { token, kullanici: this.disaVer(k) };
  }

  async oturumAl(request) {
    const a = request.headers.get('Authorization') || '';
    const t = a.match(/^Bearer\s+((?:[0-9a-f]{8}\.)?[A-Za-z0-9_-]{20,100})$/);
    if (!t) throw new Hata(401, 'Giriş gerekli');
    const ozet = await sha256(t[1]);
    const o = this.sql.exec('SELECT * FROM oturumlar WHERE ozet = ?', ozet).toArray()[0];
    const simdi = Date.now();
    if (!o || o.bitis < simdi) {
      if (o) this.sql.exec('DELETE FROM oturumlar WHERE ozet = ?', ozet);
      throw new Hata(401, 'Oturum süresi doldu, yeniden giriş yap');
    }
    const k = this.kullaniciBul('id', o.kullanici_id);
    if (!k) { this.sql.exec('DELETE FROM oturumlar WHERE ozet = ?', ozet); throw new Hata(401, 'Hesap bulunamadı'); }
    if (simdi - o.uzatma > UZATMA_ARALIGI_MS)
      this.sql.exec('UPDATE oturumlar SET bitis = ?, uzatma = ? WHERE ozet = ?', simdi + OTURUM_MS, simdi, ozet);
    return { ozet, kullanici: k };
  }

  // ---------- widget ----------
  // Kod isteme oturumsuzdur: verilen belirteç, yönetici kodu onaylayana kadar hiçbir şeye yetmez.
  async widgetKod(b, ip) {
    const ad = b.ad === 'Tekne' ? 'Tekne' : 'Ev', simdi = Date.now();
    this.denemeAyir([['w:' + await sha256(ip), WIDGET_DENEME]]);
    const belirtec = 'w_' + b64url(rastgele(32)), ozet = await sha256(belirtec);
    this.sql.exec('DELETE FROM widgetlar WHERE bitis < ?', simdi);
    if (this.sql.exec('SELECT COUNT(*) AS n FROM widgetlar WHERE kullanici_id IS NULL').one().n >= WIDGET_BEKLEYEN) throw new Hata(429, 'Onay bekleyen çok kod var, 10 dk sonra dene');
    let kod;
    do { kod = [...rastgele(6)].map(x => WIDGET_HARF[x % 32]).join(''); } while (this.sql.exec('SELECT ozet FROM widgetlar WHERE kod = ?', kod).toArray()[0]);
    this.sql.exec('INSERT INTO widgetlar (ozet, kod, ad, bitis, olusturma) VALUES (?,?,?,?,?)', ozet, kod, ad, simdi + WIDGET_KOD_MS, simdi);
    return yanit(201, { kod, belirtec, bitis: simdi + WIDGET_KOD_MS });
  }
  // Geçerli ve onaylı widget → aile rolünde kısıtlı kullanıcı (köprünün yönetici yolları kapalı kalır).
  async widgetAl(belirtec) {
    if (!belirtec) return null;
    const ozet = await sha256(belirtec), simdi = Date.now();
    const w = this.sql.exec('SELECT * FROM widgetlar WHERE ozet = ? AND bitis > ?', ozet, simdi).toArray()[0];
    if (!w) return null;
    if (!w.kullanici_id) return { bekliyor: true };
    const k = this.kullaniciBul('id', w.kullanici_id);
    if (!k || k.rol !== 'yonetici') return null;
    if (simdi - (w.son || 0) > UZATMA_ARALIGI_MS) this.sql.exec('UPDATE widgetlar SET son = ?, bitis = ? WHERE ozet = ?', simdi, simdi + WIDGET_MS, ozet);
    return { ben: { ...k, rol: 'aile', alanlar: JSON.stringify(ALANLAR) } };
  }
  async widgetIstek(request, belirtec, yol, m) {
    const w = await this.widgetAl(belirtec);
    if (!w || !w.ben) throw new Hata(401, 'Widget bağlı değil');
    if (yol === '/ben' && m === 'GET') {   // köprü belirteci buradan doğrular
      if ((new URL(request.url).searchParams.get('grup') || ANA) !== this.grup) throw new Hata(403, 'Bu widget bu eve ait değil');
      return yanit(200, { kullanici: this.disaVer(w.ben), grup: this.grup });
    }
    const c = yol.match(/^\/kopru\/ihost(\/cihaz\/[^/]+)$/);
    if (c && m === 'POST') return this.kopruIlet(request, 'ihost', c[1], w.ben, m);
    throw new Hata(403, 'Widget buna erişemez');
  }
  // Her zaman 200 döner: {bagli:false} | {bagli:true, kopru:false} | {bagli:true, kopru:true, cihazlar, tekne, uyari}
  async widgetDurum(request, belirtec) {
    const w = await this.widgetAl(belirtec);
    if (!w || !w.ben) return yanit(200, { bagli: false, bekliyor: !!(w && w.bekliyor) });
    let j;
    try {
      const r = await this.kopruIlet(new Request(request.url.split('?')[0], { headers: { Authorization: 'Bearer ' + belirtec } }), 'ihost', '/cihazlar', w.ben, 'GET');
      if (!r.ok) throw 0;
      j = await r.json();
    } catch { return yanit(200, { bagli: true, kopru: false }); }
    const acc = {};
    try {
      const k = ((this.ayarOku('ortak', 'alan', 'ev').veri || {}).ayarlar || {})['aksongur-aksesuarlar'];
      for (const a of Object.values(JSON.parse((k && k.deger) || '{}'))) if (a && a.extId) acc[a.extId] = a;
    } catch { }
    const cihazlar = [], tekne = [], uyari = [];
    for (const c of j.cihazlar || []) {
      const a = acc[c.id], id = String(c.id);
      if (id.startsWith('merossh:')) {
        if (/tekne/i.test(c.hub || '')) tekne.push({ ad: c.ad, tur: c.alarmTur, alarm: c.alarm ?? null, cevrimici: !!c.cevrimici, pil: c.pil ?? null, zaman: c.alarmZaman || null });
        else if (c.alarm === true && c.alarmTur !== 'kapi') uyari.push(a ? a.name : c.ad);
        continue;
      }
      if ((typeof c.acik !== 'boolean' && c.tur !== 'tv') || c.tur === 'thermostat') continue;
      const parca = String(c.ad || '').split(' · ');
      const tur = c.tur === 'tv' ? 'tv' : a ? (ISIK_TUR.includes(a.kind) ? 'isik' : 'priz') : /light/i.test(c.tur || '') ? 'isik' : 'priz';
      const d = { id, ad: String((a && a.name) || parca[parca.length - 1] || 'Cihaz').slice(0, 40), oda: a ? ODA_AD[a.room] || '' : parca.length > 1 ? parca[0].slice(0, 30) : '',
        kat: (a && a.floor) || (a ? 1 : 0), tur, acik: c.acik === true, cevrimici: c.cevrimici !== false };
      if (id.startsWith('lg:')) Object.assign(d, { ses: c.ses ?? null, sessiz: !!c.sessiz });
      cihazlar.push(d);
    }
    return yanit(200, { bagli: true, kopru: true, cihazlar, tekne, uyari });
  }
  async widgetYonet(request, yol, m, ben) {
    if (ben.rol !== 'yonetici') throw new Hata(403, 'Widget bağlamayı yalnız yönetici yapar');
    if (this.grup !== ANA) throw new Hata(403, 'Widget şimdilik yalnız ana evde');
    const simdi = Date.now();
    if (yol === '/widgetlar' && m === 'GET') return yanit(200, { widgetlar: this.sql.exec('SELECT ozet, ad, olusturma, son FROM widgetlar WHERE kullanici_id = ? AND bitis > ? ORDER BY olusturma', ben.id, simdi).toArray()
      .map(w => ({ id: w.ozet.slice(0, 16), ad: w.ad, olusturma: w.olusturma, son: w.son })) });
    const alt = decodeURIComponent(yol.slice('/widgetlar/'.length));
    if (yol === '/widgetlar/onay' && m === 'POST') {
      const kod = String((await this.govde(request)).kod || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      const w = this.sql.exec('SELECT ozet, ad FROM widgetlar WHERE kod = ? AND kullanici_id IS NULL AND bitis > ?', kod, simdi).toArray()[0];
      if (!w) throw new Hata(404, 'Kod bulunamadı ya da süresi doldu. Widget’ta yeni kod al');
      this.sql.exec('UPDATE widgetlar SET kullanici_id = ?, kod = NULL, son = ?, bitis = ? WHERE ozet = ?', ben.id, simdi, simdi + WIDGET_MS, w.ozet);
      return yanit(200, { ad: w.ad });
    }
    if (m === 'DELETE' && /^[0-9a-f]{16}$/.test(alt)) {
      this.sql.exec('DELETE FROM widgetlar WHERE substr(ozet, 1, 16) = ? AND kullanici_id = ?', alt, ben.id);
      return yanit(200, { tamam: true });
    }
    throw new Hata(404, 'Bulunamadı');
  }

  async kullaniciEkle(b) {
    const ad = adDogrula(b.ad), kullanici = kullaniciDogrula(b.kullanici), sifre = sifreDogrula(b.sifre);
    const rol = rolDogrula(b.rol || 'aile');
    const alanlar = rol === 'yonetici' ? [...ALANLAR] : alanlarDogrula(b.alanlar || []);
    if (this.kullaniciBul('kullanici', kullanici)) throw new Hata(409, 'Bu kullanıcı adı alınmış');
    await this.adAyir(kullanici);
    const s = await this.sifreOzeti(sifre);
    if (this.kullaniciBul('kullanici', kullanici)) throw new Hata(409, 'Bu kullanıcı adı alınmış');
    const id = hex(rastgele(8));
    this.sql.exec('INSERT INTO kullanicilar (id, ad, kullanici, rol, alanlar, tuz, ozet, tur, olusturma) VALUES (?,?,?,?,?,?,?,?,?)',
      id, ad, kullanici, rol, JSON.stringify(alanlar), s.tuz, s.ozet, s.tur, Date.now());
    return yanit(201, { kullanici: this.disaVer(this.kullaniciBul('id', id), true) });
  }

  async kullaniciDuzenle(id, b, oturum) {
    const k = this.kullaniciBul('id', id);
    if (!k) throw new Hata(404, 'Kullanıcı bulunamadı');
    const ad = b.ad !== undefined ? adDogrula(b.ad) : k.ad;
    const rol = b.rol !== undefined ? rolDogrula(b.rol) : k.rol;
    let alanlar = b.alanlar !== undefined ? alanlarDogrula(b.alanlar) : JSON.parse(k.alanlar);
    if (rol === 'yonetici') alanlar = [...ALANLAR];
    const s = b.sifre !== undefined ? await this.sifreOzeti(sifreDogrula(b.sifre)) : null;
    // Son yönetici denetimi await'ten sonra, yazmayla aynı adımda.
    const guncel = this.kullaniciBul('id', id);
    if (!guncel) throw new Hata(404, 'Kullanıcı bulunamadı');
    if (guncel.rol === 'yonetici' && rol !== 'yonetici' && this.yoneticiSayisi() <= 1)
      throw new Hata(409, 'Son yönetici aile rolüne düşürülemez');
    this.sql.exec('UPDATE kullanicilar SET ad = ?, rol = ?, alanlar = ? WHERE id = ?', ad, rol, JSON.stringify(alanlar), id);
    if (s) {
      this.sql.exec('UPDATE kullanicilar SET tuz = ?, ozet = ?, tur = ? WHERE id = ?', s.tuz, s.ozet, s.tur, id);
      // Şifre sıfırlanınca o kullanıcının diğer oturumları kapanır (yönetici kendini sıfırlıyorsa bu oturum kalır).
      this.sql.exec('DELETE FROM oturumlar WHERE kullanici_id = ? AND ozet != ?', id, oturum.ozet);
      this.sql.exec('DELETE FROM widgetlar WHERE kullanici_id = ?', id);
    }
    return yanit(200, { kullanici: this.disaVer(this.kullaniciBul('id', id), true) });
  }

  kullaniciSil(id) {
    const k = this.kullaniciBul('id', id);
    if (!k) throw new Hata(404, 'Kullanıcı bulunamadı');
    if (k.rol === 'yonetici' && this.yoneticiSayisi() <= 1) throw new Hata(409, 'Son yönetici silinemez');
    this.sql.exec('DELETE FROM oturumlar WHERE kullanici_id = ?', id);
    this.sql.exec('DELETE FROM widgetlar WHERE kullanici_id = ?', id);
    this.sql.exec('DELETE FROM kisisel WHERE kullanici_id = ?', id);
    this.sql.exec('DELETE FROM kullanicilar WHERE id = ?', id);
    this.env.HESAP.get(this.env.HESAP.idFromName(DIZIN)).dizinBirak(k.kullanici, this.grup).catch(() => {});
    return yanit(200, { tamam: true });
  }

  // ---------- ayarlar ----------
  // Gövde: { veri: <herhangi bir JSON>, surum?: <son okunan sürüm> }. surum verilir ve güncel değilse 409.
  ayarOku(tablo, anahtarAd, anahtar) {
    const r = this.sql.exec(`SELECT veri, surum, guncelleme FROM ${tablo} WHERE ${anahtarAd} = ?`, anahtar).toArray()[0];
    return r ? { veri: JSON.parse(r.veri), surum: r.surum, guncelleme: r.guncelleme } : { veri: null, surum: 0, guncelleme: null };
  }
  ayarYaz(tablo, anahtarAd, anahtar, b, sinir, guncelleyen) {
    if (!('veri' in b)) throw new Hata(400, 'veri alanı gerekli');
    const metin = JSON.stringify(b.veri);
    if (enc.encode(metin).length > sinir) throw new Hata(413, `Ayar çok büyük (en çok ${sinir / 1024} KB)`);
    const mevcut = this.ayarOku(tablo, anahtarAd, anahtar);
    if (b.surum !== undefined && b.surum !== null) {
      if (!Number.isInteger(b.surum)) throw new Hata(400, 'surum tam sayı olmalı');
      if (b.surum !== mevcut.surum)
        throw new Hata(409, 'Ayar başka bir cihazda değişti, yeniden yükle', { surum: mevcut.surum, veri: mevcut.veri });
    }
    const surum = mevcut.surum + 1, simdi = Date.now();
    if (tablo === 'ortak')
      this.sql.exec(`INSERT INTO ortak (alan, veri, surum, guncelleme, guncelleyen) VALUES (?,?,?,?,?)
        ON CONFLICT(alan) DO UPDATE SET veri = excluded.veri, surum = excluded.surum, guncelleme = excluded.guncelleme, guncelleyen = excluded.guncelleyen`,
        anahtar, metin, surum, simdi, guncelleyen);
    else
      this.sql.exec(`INSERT INTO kisisel (kullanici_id, veri, surum, guncelleme) VALUES (?,?,?,?)
        ON CONFLICT(kullanici_id) DO UPDATE SET veri = excluded.veri, surum = excluded.surum, guncelleme = excluded.guncelleme`,
        anahtar, metin, surum, simdi);
    return { surum, guncelleme: simdi };
  }
}
