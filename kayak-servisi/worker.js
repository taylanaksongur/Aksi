/* Aksi Kayak konum servisi (aksi.systems/snowboard).
   - Kişi adını yazıp katılır (POST /katil), yönetici onaylar.
   - Konum OwnTracks'ten (HTTP modu, Basic auth: id / anahtar) ya da sayfa açıkken web'den gelir.
   - Son 15 dakikanın izi tutulur; daha eskisi silinir.
   - OwnTracks'e cevapla setConfiguration gönderilir: lift saatlerinde "hareket", dışında "seyrek",
     takip bitince "sessiz". Günlük istek 40 bini geçerse herkes seyreğe alınır (kota sigortası).
   - Yönetici: aksi.systems oturum belirteci, Aksi hesap servisinin /ben ucuyla doğrulanır (rol = yonetici).
   - Bildirim: içeriksiz Web Push (yalnız VAPID imzası). Sayfanın service worker'ı /bildirim'den metni alır. */

const HESAP = 'https://aksi-hesap.aksongur.workers.dev';
const KOKENLER = /^(https:\/\/aksi\.systems|https:\/\/taylanaksongur\.github\.io|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/;
const IZ_SURE = 60 * 60 * 1000;   // harita izi en çok 60 dk saklanır; gösterilen süre kişiye/isteğe göre (izDk)
const KOTA_SIGORTA = 40000;
const EN_FAZLA_KISI = 60;
const RENKLER = ['#4fc3ff', '#ffbf5e', '#36d39a', '#ff6b81', '#b388ff', '#ff9f43', '#00e5c7', '#f78fb3', '#c8e65a', '#7aa2ff',
  '#ffd166', '#ef476f', '#06d6a0', '#a0e7e5', '#ff8fab', '#9b5de5', '#f15bb5', '#fee440', '#00bbf9', '#e07a5f'];
const VARSAYILAN_AYAR = { acilis: '09:00', kapanis: '17:00', aralik: 30, mesafe: 50, bitis: null, bitti: false };

class Hata extends Error { constructor(durum, mesaj) { super(mesaj); this.durum = durum; } }

const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const rastgele = (n) => crypto.getRandomValues(new Uint8Array(n));
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const sha256 = async (s) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))));
const telsizListe = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map((x) => String(x)).filter((x) => /^[0-9a-f]{12}$/.test(x)).slice(0, 60);
const sayi = (v, min, max) => { const n = Number(v); return Number.isFinite(n) && n >= min && n <= max ? n : null; };
const saatDakika = (s) => { const m = /^(\d{1,2}):(\d{2})$/.exec(s || ''); return m ? (+m[1]) * 60 + (+m[2]) : null; };
// Türkiye yaz saati uygulamıyor: sabit UTC+3.
const mesafe = (a, b) => { const r = Math.PI / 180, x = (b[1] - a[1]) * r * Math.cos((a[0] + b[0]) / 2 * r), y = (b[0] - a[0]) * r; return Math.hypot(x, y) * 6371000; };
/* Gün özeti: nokta [t(sn), lat, lon, alt|null, vel|null]. Yükseklik varsa iniş/çıkış yükseklikten, yoksa hızdan
   ayrılır. İniş: aşağı/hızlı hareket; lift: yukarı ya da 5–25 km/sa düzgün hareket. */
function gunOzet(n) {
  const o = { inis: 0, lift: 0, mesafe: 0, dikey: 0, maks: 0, ort: 0, sure: 0, ilk: null, son: null, yuksek: null, kosular: [] };
  if (!n || n.length < 2) return o;
  const altVar = n.filter((p) => p[3] != null).length > n.length / 2;
  o.ilk = n[0][0]; o.son = n[n.length - 1][0];
  let kosu = null, liftte = false, liftMesafe = 0;
  // Yükseklik yoksa lift: ±3 noktalık pencerede neredeyse düz çizgi ve 5–25 km/sa düzgün hız (pistte kıvrılarak inilir).
  const duz = (i) => {
    const a = Math.max(0, i - 3), b = Math.min(n.length - 1, i + 3); if (b - a < 4) return false;
    let yol = 0; for (let j = a + 1; j <= b; j++) { const d = mesafe([n[j - 1][1], n[j - 1][2]], [n[j][1], n[j][2]]), dt = n[j][0] - n[j - 1][0]; if (dt <= 0 || dt > 90) return false; const v = d / dt * 3.6; if (v < 4 || v > 26) return false; yol += d; }
    return yol > 60 && mesafe([n[a][1], n[a][2]], [n[b][1], n[b][2]]) / yol > 0.97;
  };
  const bitir = () => { if (kosu && kosu.mesafe > 150 && kosu.son - kosu.bas > 20) { o.kosular.push(kosu); o.inis++; o.mesafe += kosu.mesafe; o.dikey += kosu.dikey; o.sure += kosu.son - kosu.bas; o.maks = Math.max(o.maks, kosu.maks); } kosu = null; };
  for (let i = 1; i < n.length; i++) {
    const a = n[i - 1], b = n[i], dt = b[0] - a[0];
    if (b[3] != null) o.yuksek = Math.max(o.yuksek ?? -1e9, b[3]);
    if (dt <= 0) continue;
    if (dt > 240) { bitir(); liftte = false; continue; }
    const d = mesafe([a[1], a[2]], [b[1], b[2]]), v = d / dt * 3.6;
    if (v > 150) continue; // GPS sıçraması
    const dz = altVar && a[3] != null && b[3] != null ? b[3] - a[3] : null;
    const egim = dz != null && d > 5 ? dz / d : null;
    const yukari = egim != null ? egim > 0.08 : duz(i);
    const asagi = egim != null ? egim < -0.03 && v > 6 : !yukari && v > 8;
    if (yukari && !asagi) {
      bitir();
      if (!liftte) { liftte = true; liftMesafe = 0; }
      liftMesafe += d; if (liftMesafe > 200 && liftMesafe - d <= 200) o.lift++;
      continue;
    }
    liftte = false;
    if (asagi) {
      if (!kosu) kosu = { bas: a[0], son: b[0], mesafe: 0, dikey: 0, maks: 0, i: i - 1 };
      kosu.son = b[0]; kosu.mesafe += d; if (dz != null && dz < 0) kosu.dikey -= dz;
      const hiz = b[4] != null && b[4] <= 140 ? Math.max(b[4], dt <= 60 ? v : 0) : (dt <= 60 ? v : 0);
      kosu.maks = Math.max(kosu.maks, Math.min(hiz, 140)); kosu.j = i;
    } else if (v < 3 && kosu && b[0] - kosu.son > 90) bitir();
  }
  bitir();
  o.ort = o.sure ? Math.round(o.mesafe / o.sure * 3.6) : 0;
  o.mesafe = Math.round(o.mesafe); o.dikey = altVar ? Math.round(o.dikey) : null; o.maks = Math.round(o.maks);
  o.kosular = o.kosular.map((k) => ({ bas: k.bas, son: k.son, mesafe: Math.round(k.mesafe), dikey: altVar ? Math.round(k.dikey) : null, maks: Math.round(k.maks), i: k.i, j: k.j }));
  if (o.yuksek != null) o.yuksek = Math.round(o.yuksek);
  return o;
}
const trDakika = (t) => { const d = new Date(t + 3 * 3600000); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const adAnahtar = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLocaleLowerCase('tr');
const trGun = (t) => new Date(t + 3 * 3600000).toISOString().slice(0, 10);

function corsBasliklari(istek) {
  const k = istek.headers.get('Origin') || '';
  const h = { 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Kayak', 'Access-Control-Max-Age': '86400', Vary: 'Origin' };
  if (KOKENLER.test(k)) h['Access-Control-Allow-Origin'] = k;
  return h;
}

// Davet kodu: 6 karakter, karışmayan harf/rakam (I, O, 0, 1 yok).
const KOD_HARF = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const nesne = (env, ad) => env.KAYAK.get(env.KAYAK.idFromName(ad));
const icIstek = (yol, govde) => new Request('https://ic' + yol, { method: govde ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, body: govde ? JSON.stringify(govde) : undefined });

export default {
  async fetch(istek, env) {
    if (istek.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsBasliklari(istek) });
    const url = new URL(istek.url);
    let c;
    if (url.pathname.startsWith('/ic/')) c = new Response('{}', { status: 404 });
    else if (url.pathname === '/grup-kur' && istek.method === 'POST') {
      // Yeni grup: dizin benzersiz kod verir, grup nesnesi kurucuyla birlikte açılır.
      let g = {}; try { g = await istek.json(); } catch { }
      const r = await nesne(env, 'dizin').fetch(icIstek('/ic/kod-al', { grupAd: g.grupAd }));
      if (!r.ok) c = r;
      else { const { kod } = await r.json(); c = await nesne(env, 'grup:' + kod).fetch(icIstek('/ic/kur', { kod, grupAd: g.grupAd, ad: g.ad })); }
    } else {
      const m = /^\/g\/([A-Z0-9]{6})(\/.*)?$/.exec(url.pathname);
      const h = new Headers(istek.headers); h.delete('X-Grup');
      const u2 = new URL(url);
      let hedef = 'kayak';
      if (m) { hedef = 'grup:' + m[1]; u2.pathname = m[2] || '/'; h.set('X-Grup', m[1]); }
      c = await nesne(env, hedef).fetch(new Request(u2, { method: istek.method, headers: h, body: istek.body, redirect: 'manual' }));
    }
    const h = new Headers(c.headers);
    if (c.status === 101) return c; // telsiz (WebSocket) olduğu gibi geçer
    for (const [a, d] of Object.entries(corsBasliklari(istek))) h.set(a, d);
    return new Response(c.body, { status: c.status, headers: h });
  },
};

export class KayakDeposu {
  constructor(state, env) {
    this.state = state; this.env = env;
    this.kisiler = new Map(); this.olaylar = []; this.ayar = { ...VARSAYILAN_AYAR };
    this.yPush = []; this.kuyruk = {}; this.onayliAdlar = []; this.mesajlar = []; this.silinen = []; this.udidler = []; this.sayac = { gun: '', n: 0 }; this.vapid = null;
    this.yoneticiOnbellek = new Map(); this.grup = null; this.gruplar = []; this.grupGun = { gun: '', n: 0 };
    state.blockConcurrencyWhile(async () => {
      const hepsi = await state.storage.list();
      for (const [a, d] of hepsi) {
        if (a.startsWith('k:')) this.kisiler.set(d.id, d);
        else if (a === 'olaylar') this.olaylar = d;
        else if (a === 'ayar') this.ayar = { ...VARSAYILAN_AYAR, ...d };
        else if (a === 'ypush') this.yPush = d;
        else if (a === 'kuyruk') this.kuyruk = d;
        else if (a === 'sayac') this.sayac = d;
        else if (a === 'vapid') this.vapid = d;
        else if (a === 'onayli-adlar') this.onayliAdlar = d;
        else if (a === 'mesajlar') this.mesajlar = d;
        else if (a === 'silinen') this.silinen = d;
        else if (a === 'udidler') this.udidler = d;
        else if (a === 'grup') this.grup = d;
        else if (a === 'gruplar') this.gruplar = d;
        else if (a === 'grup-gun') this.grupGun = d;
      }
      // Eski kayıtlar: onaylı kişilerin adları da hatırlanır.
      for (const k of this.kisiler.values()) if (k.durum === 'onayli' && !this.onayliAdlar.includes(adAnahtar(k.ad))) this.onayliAdlar.push(adAnahtar(k.ad));
    });
  }

  kaydet(k) { return this.state.storage.put('k:' + k.id, k); }

  async fetch(istek) {
    const simdi = Date.now();
    // günlük sayaç (kota sigortası)
    const gun = trGun(simdi);
    if (this.sayac.gun !== gun) this.sayac = { gun, n: 0 };
    this.sayac.n++;
    if (this.sayac.n % 50 === 0) this.state.storage.put('sayac', this.sayac);
    // otomatik bitiş
    if (!this.ayar.bitti && this.ayar.bitis && simdi > this.ayar.bitis) { this.ayar.bitti = true; await this.state.storage.put('ayar', this.ayar); }
    try {
      return await this.yonlendir(istek, new URL(istek.url), simdi);
    } catch (e) {
      if (e instanceof Hata) return this.json(e.durum, { hata: e.message });
      console.error(e);
      return this.json(500, { hata: 'Sunucu hatası' });
    }
  }

  // ---------- telsiz: canlı bas-konuş (WebSocket, uyuyabilen). Ses kaydedilmez, yalnız bağlı olanlara iletilir. ----------
  async telsizBaglan(istek, url) {
    if (istek.headers.get('Upgrade') !== 'websocket') throw new Hata(426, 'WebSocket gerekli');
    const koken = istek.headers.get('Origin') || '';
    if (koken && !KOKENLER.test(koken)) throw new Hata(403, 'İzin yok');
    const ben = await this.kimlik(url.searchParams.get('k') || '');
    if (!ben || ben.durum !== 'onayli') throw new Hata(401, 'Giriş gerekli');
    // Aynı kişinin eski bağlantısı kapanır.
    for (const w of this.state.getWebSockets(ben.id)) { try { w.close(4000, 'yeni bağlantı'); } catch { } }
    const [istemci, sunucu] = Object.values(new WebSocketPair());
    this.state.acceptWebSocket(sunucu, [ben.id]);
    const liste = telsizListe(url.searchParams.get('liste'));
    sunucu.serializeAttachment({ id: ben.id, ad: ben.ad, renk: ben.renk, tid: ben.tid, liste });
    if (String(ben.telsiz || []) !== String(liste)) { ben.telsiz = liste; await this.kaydet(ben); }
    setTimeout(() => this.telsizKanal(), 50);
    return new Response(null, { status: 101, webSocket: istemci });
  }
  // Kişi seçimli telsiz: liste boşsa herkes. A'nın sesi B'ye gider ancak ikisi de birbirini seçtiyse (ya da listesi boşsa).
  telsizIzin(a, b) { return a && b && (!a.liste || !a.liste.length || a.liste.includes(b.id)) && (!b.liste || !b.liste.length || b.liste.includes(a.id)); }
  telsizYay(veri, haric) {
    const a = haric && haric.deserializeAttachment();
    for (const w of this.state.getWebSockets()) if (w !== haric) { if (a && !this.telsizIzin(a, w.deserializeAttachment())) continue; try { w.send(veri); } catch { } }
  }
  telsizKanal() {
    const kisiler = this.state.getWebSockets().map((w) => w.deserializeAttachment()).filter(Boolean).map((a) => ({ id: a.id, ad: a.ad, renk: a.renk, tid: a.tid }));
    this.telsizYay(JSON.stringify({ tur: 'kanal', kisiler }));
  }
  async webSocketMessage(ws, msg) {
    const a = ws.deserializeAttachment(); if (!a) return;
    if (typeof msg === 'string') {
      let g = null; try { g = JSON.parse(msg); } catch { return; }
      if (g.tur === 'basladi' || g.tur === 'birakti') this.telsizYay(JSON.stringify({ tur: g.tur, kimden: a.id, ad: a.ad, renk: a.renk }), ws);
      else if (g.tur === 'ses') { a.ses = { mime: String(g.mime || 'audio/mp4').slice(0, 40), sure: Math.min(+g.sure || 0, 20000) }; ws.serializeAttachment(a); }
      else if (g.tur === 'ping') ws.send('{"tur":"pong"}');
      else if (g.tur === 'liste') {
        a.liste = telsizListe(g.kimler); ws.serializeAttachment(a);
        const k = this.kisiler.get(a.id); if (k) { k.telsiz = a.liste; await this.kaydet(k); }   // "seni seçti" işareti için
      }
      return;
    }
    if (!a.ses || msg.byteLength > 400000) return;
    const baslik = JSON.stringify({ tur: 'ses', kimden: a.id, ad: a.ad, renk: a.renk, mime: a.ses.mime, sure: a.ses.sure, zaman: Date.now() });
    delete a.ses; ws.serializeAttachment(a);
    for (const w of this.state.getWebSockets()) if (w !== ws && this.telsizIzin(a, w.deserializeAttachment())) { try { w.send(baslik); w.send(msg); } catch { } }
  }
  async webSocketClose(ws) { try { ws.serializeAttachment(null); } catch { } this.telsizKanal(); }
  async webSocketError(ws) { try { ws.serializeAttachment(null); } catch { } this.telsizKanal(); }

  json(durum, veri) { return new Response(JSON.stringify(veri), { status: durum, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } }); }
  async govde(istek) { try { return await istek.json(); } catch { throw new Hata(400, 'Geçersiz istek'); } }

  async yonlendir(istek, url, simdi) {
    const yol = url.pathname.replace(/\/+$/, '') || '/';
    const m = istek.method;
    if (yol.startsWith('/ic/')) return this.ic(istek, yol, simdi);
    // Davet koduyla gelinen ama kurulmamış grup
    if (istek.headers.get('X-Grup') && !this.grup) throw new Hata(404, 'Grup bulunamadı. Kodu kontrol et.');
    if (yol === '/' && m === 'GET') return this.json(200, { servis: 'aksi-kayak', kisi: this.kisiler.size });
    if (yol === '/bilgi' && m === 'GET') return this.json(200, this.grupBilgi());
    if (yol === '/ot' && m === 'POST') return this.owntracks(istek, simdi);
    if (yol === '/telsiz') return this.telsizBaglan(istek, url);
    if (yol === '/katil' && m === 'POST') return this.katil(await this.govde(istek), simdi);
    if (yol === '/aktarim/al' && m === 'POST') return this.aktarimAl(await this.govde(istek), simdi);
    if (yol === '/vapid' && m === 'GET') return this.json(200, { anahtar: (await this.vapidAl()).pub });
    if (yol === '/bildirim' && m === 'POST') {
      const { e } = await this.govde(istek);
      const k = this.kuyruk[await sha256(String(e || ''))];
      return this.json(200, k || { baslik: 'Snowbud', metin: 'Yeni bildirim' });
    }
    if (this.grup && (yol === '/udid' || yol === '/udid/al' || yol === '/y/udid')) throw new Hata(404, 'Bulunamadı');
    if (yol === '/udid' && m === 'GET') return this.udidProfili(url);
    if (yol === '/udid/al' && m === 'POST') return this.udidAl(istek, url, simdi);
    if (yol.startsWith('/y/')) return this.yonetim(istek, yol, m, simdi);

    // --- katılımcı uçları (X-Kayak: id:anahtar) ---
    const ben = await this.kimlik(istek.headers.get('X-Kayak'));
    if (!ben) throw new Hata(401, 'Kayıt bulunamadı');
    if (yol === '/ben' && m === 'GET') {
      return this.json(200, { durum: ben.durum, ad: ben.ad, renk: ben.renk, tid: ben.tid, gizli: !!ben.gizli, takip: this.takipModu(ben), yonetici: !!ben.yonetici, grup: this.grupBilgi(), bitti: !!this.ayar.bitti, otAyar: this.otAyar(simdi, ben) });
    }
    if (yol === '/apns' && m === 'POST') {
      const g = await this.govde(istek), jeton = String(g.jeton || '').toLowerCase();
      if (!/^[0-9a-f]{32,200}$/.test(jeton)) throw new Hata(400, 'Geçersiz jeton');
      // Gruptan çıkış: bu telefonun jetonunu kaldır, çıkılan grubun bildirimleri artık gelmesin.
      if (g.sil) { ben.apns = (ben.apns || []).filter((x) => x !== jeton); await this.kaydet(ben); return this.json(200, { ok: true }); }
      // Aynı jeton başka kişide kayıtlıysa oradan kaldır (telefon el değiştirdi / gruptan çıkıp girdi).
      for (const k of this.kisiler.values()) if (k.id !== ben.id && (k.apns || []).includes(jeton)) { k.apns = k.apns.filter((x) => x !== jeton); await this.kaydet(k); }
      ben.apns = [jeton, ...(ben.apns || []).filter((x) => x !== jeton)].slice(0, 3); await this.kaydet(ben);
      return this.json(200, { ok: true, apns: !!this.env.APNS_ANAHTAR });
    }
    if (ben.durum !== 'onayli') throw new Hata(403, 'Onay bekleniyor');
    // Aynı kişiyi başka cihaza (uygulama, ikinci telefon) taşımak için 10 dk geçerli, tek kullanımlık kod.
    if (yol === '/aktarim' && m === 'POST') {
      const g = await this.govde(istek);
      if (!g.anahtar || !(await this.kimlik(ben.id + ':' + String(g.anahtar)))) throw new Hata(400, 'Kimlik doğrulanamadı');
      this.aktarimTemizle(simdi);
      const harf = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      const kod = [...rastgele(6)].map((b) => harf[b % harf.length]).join('');
      this.aktarimlar.set(kod, { id: ben.id, anahtar: String(g.anahtar), bitis: simdi + 600000 });
      return this.json(200, { kod, sure: 600 });
    }
    if (yol === '/harita' && m === 'GET') return this.json(200, this.harita(ben, simdi, Number(url.searchParams.get('ms')) || 0, url.searchParams.get('iz'), url.searchParams.get('izle')));
    if (yol === '/mesaj' && m === 'POST') return this.mesajEkle(ben, await this.govde(istek), simdi);
    if (yol === '/mesaj-sil' && m === 'POST') {
      const { id } = await this.govde(istek);
      const x = this.mesajlar.find((y) => y.id === id);
      if (!x) return this.json(200, { ok: true });
      if (x.kimden !== ben.id) throw new Hata(403, 'Yalnız kendi mesajını silebilirsin');
      await this.mesajSil(id, simdi);
      return this.json(200, { ok: true });
    }
    if (yol === '/ses' && m === 'POST') return this.sesEkle(ben, istek, url, simdi);
    if (yol.startsWith('/ses/') && m === 'GET') {
      const id = yol.slice(5);
      const x = this.mesajlar.find((y) => y.id === id && y.ses);
      const veri = x && await this.state.storage.get('ses:' + id);
      if (!veri) throw new Hata(404, 'Ses bulunamadı');
      return new Response(veri, { headers: { 'Content-Type': x.ses.tur, 'Cache-Control': 'private, max-age=86400' } });
    }
    if (yol === '/konum' && m === 'POST') {
      const g = await this.govde(istek);
      // OwnTracks son bir dakikada gönderdiyse web konumu yok sayılır (çift iz olmasın).
      if (ben.son && ben.son.kaynak === 'ot' && simdi - ben.son.tst < 60000) return this.json(200, { ok: true });
      await this.konumYaz(ben, { lat: g.lat, lon: g.lon, acc: g.acc, alt: g.alt, vel: g.vel, tst: simdi, kaynak: 'web' }, simdi);
      return this.json(200, { ok: true });
    }
    if (yol === '/gun' && m === 'GET') {
      const kim = this.kisiler.get(url.searchParams.get('id') || ben.id), gun = url.searchParams.get('gun') || trGun(simdi);
      if (!kim || kim.durum !== 'onayli' || (kim.gizli && kim.id !== ben.id)) throw new Hata(404, 'Kişi bulunamadı');
      const g = await this.gunIzi(kim.id);
      // bas (unix sn): kayıt oturumu — yalnız o andan sonraki noktalar özetlenir.
      const bas = Number(url.searchParams.get('bas')) || 0, n = (g.veri[gun] || []).filter((p) => !bas || p[0] >= bas);
      return this.json(200, { id: kim.id, ad: kim.ad, renk: kim.renk, gun, gunler: Object.keys(g.veri).sort(), noktalar: n, ozet: gunOzet(n) });
    }
    // Kayışlarım: kayıt oturumları ayrı ayrı saklanır (gün izi 3 gün tutulur, kayış ise silinene kadar).
    if (yol === '/kayis' && m === 'POST') {
      const g = await this.govde(istek), son = Math.floor(Number(g.son) || simdi / 1000), bas = Math.max(Math.floor(Number(g.bas) || 0), son - 14 * 3600);
      if (!g.bas || son <= bas) throw new Hata(400, 'Geçersiz kayış süresi');   // unutulan çok uzun kayıt: son 14 saat
      await this.gunYaz(ben.id, simdi);
      const iz = await this.gunIzi(ben.id), n = [];
      for (const gun of Object.keys(iz.veri).sort()) for (const p of iz.veri[gun]) if (p[0] >= bas && p[0] <= son) n.push(p);
      // Telefonun kendi noktaları: uygulama son ~30 sn'yi henüz yollamamış olabilir, kısa kayışlarda sunucuda nokta olmayabilir.
      const sayiMi = (x) => (typeof x === 'number' && isFinite(x) ? x : null), var_ = new Set(n.map((x) => Math.round(x[0])));
      for (const p of (Array.isArray(g.noktalar) ? g.noktalar : []).slice(-3000)) {
        if (!Array.isArray(p)) continue;
        const t = sayiMi(p[0]), la = sayiMi(p[1]), lo = sayiMi(p[2]);
        if (t == null || la == null || lo == null || t < bas || t > son || Math.abs(la) > 90 || Math.abs(lo) > 180) continue;
        const tr = Math.round(t); if (var_.has(tr) || var_.has(tr - 1) || var_.has(tr + 1)) continue;
        var_.add(tr); const al = sayiMi(p[3]), vl = sayiMi(p[4]); n.push([tr, la, lo, al != null && al >= -500 && al <= 9000 ? al : null, vl != null && vl >= 0 && vl <= 400 ? vl : null]);
      }
      n.sort((a, b) => a[0] - b[0]);
      if (!n.length) throw new Hata(400, 'Bu kayışta konum alınamadı (GPS açık mı?)');
      const noktalar = n.length > 3000 ? n.filter((_, i) => i % Math.ceil(n.length / 3000) === 0) : n;
      const { kosular, ...ozet } = gunOzet(noktalar), id = hex(rastgele(6));
      await this.state.storage.put('r:' + ben.id + ':' + id, noktalar);
      const liste = [{ id, bas, son, ozet }, ...(ben.kayislar || [])];
      for (const eski of liste.slice(40)) await this.state.storage.delete('r:' + ben.id + ':' + eski.id);
      ben.kayislar = liste.slice(0, 40); await this.kaydet(ben);
      return this.json(200, { id, bas, son, ozet });
    }
    if (yol === '/kayislar' && m === 'GET') return this.json(200, { liste: ben.kayislar || [] });
    if (yol === '/kayis' && m === 'GET') {
      const id = String(url.searchParams.get('id') || ''), k = (ben.kayislar || []).find((x) => x.id === id);
      if (!k) throw new Hata(404, 'Kayış bulunamadı');
      const n = (await this.state.storage.get('r:' + ben.id + ':' + id)) || [];
      return this.json(200, { id, bas: k.bas, son: k.son, ad: ben.ad, renk: ben.renk, noktalar: n, ozet: gunOzet(n) });
    }
    if (yol === '/kayis-sil' && m === 'POST') {
      const { id } = await this.govde(istek);
      ben.kayislar = (ben.kayislar || []).filter((x) => x.id !== id); await this.kaydet(ben);
      await this.state.storage.delete('r:' + ben.id + ':' + String(id || ''));
      return this.json(200, { ok: true });
    }
    if (yol === '/ozetler' && m === 'GET') {
      const gun = url.searchParams.get('gun') || trGun(simdi), liste = [];
      for (const k of this.kisiler.values()) {
        if (k.durum !== 'onayli' || (k.gizli && k.id !== ben.id)) continue;
        const n = (await this.gunIzi(k.id)).veri[gun];
        if (!n || n.length < 2) continue;
        const { kosular, ...ozet } = gunOzet(n);
        liste.push({ id: k.id, ad: k.ad, renk: k.renk, ozet });
      }
      return this.json(200, { gun, liste });
    }
    if (yol === '/takip' && m === 'POST') {
      const { mod } = await this.govde(istek);
      if (!['kayit', 'guvenli', 'gizli'].includes(mod)) throw new Hata(400, 'Takip modu');
      ben.gizli = mod === 'gizli'; if (mod !== 'gizli') ben.takip = mod;
      await this.kaydet(ben);
      return this.json(200, { takip: this.takipModu(ben), otAyar: this.otAyar(simdi, ben, !!ben.uygulama) });
    }
    if (yol === '/gizle' && m === 'POST') {
      ben.gizli = !!(await this.govde(istek)).gizli; await this.kaydet(ben);
      return this.json(200, { gizli: ben.gizli });
    }
    if (yol === '/olay' && m === 'POST') return this.olayEkle(ben, await this.govde(istek), simdi);
    if (yol === '/olay-kapat' && m === 'POST') {
      const { id } = await this.govde(istek);
      const o = this.olaylar.find((x) => x.id === id);
      if (o && o.kimden === ben.id) { this.olaylar = this.olaylar.filter((x) => x.id !== id); await this.state.storage.put('olaylar', this.olaylar); }
      return this.json(200, { ok: true });
    }
    if (yol === '/bildirim-test' && m === 'POST') {
      const ileti = { baslik: '🔔 Snowbud', metin: 'Test bildirimi: bildirimler çalışıyor ✓', etiket: 'test', url: '/snowboard/' };
      const apns = await this.apnsGonder(ben, ileti);
      if (!(ben.push || []).length && !apns) {
        // Web bildirimi ve APNs yok (Android uygulaması, eski iPhone sürümü): uygulama kuyruğundan alır.
        ben.bekleyenBildirim = [...(ben.bekleyenBildirim || []), { ...ileti, zaman: Date.now() }].slice(-5); await this.kaydet(ben);
        return this.json(200, { ok: true, cihaz: 0, kuyruk: true, tani: this.apnsHata || '' });
      }
      if ((ben.push || []).length) await this.gonder([...ben.push], ileti);
      return this.json(200, { ok: true, cihaz: (ben.push || []).length + (apns ? 1 : 0) });
    }
    if (yol === '/push' && m === 'POST') {
      const { sub } = await this.govde(istek);
      if (!sub || !/^https:\/\//.test(sub.endpoint || '')) throw new Hata(400, 'Geçersiz abonelik');
      ben.push = [sub.endpoint, ...(ben.push || []).filter((e) => e !== sub.endpoint)].slice(0, 3);
      await this.kaydet(ben);
      return this.json(200, { ok: true });
    }
    throw new Hata(404, 'Bulunamadı');
  }

  aktarimTemizle(simdi) {
    if (!this.aktarimlar) this.aktarimlar = new Map();
    for (const [k, v] of this.aktarimlar) if (v.bitis < simdi) this.aktarimlar.delete(k);
  }

  async aktarimAl(g, simdi) {
    this.aktarimTemizle(simdi);
    // Kaba deneme koruması: 10 dakikada en fazla 20 yanlış kod.
    if (!this.aktarimHata || this.aktarimHata.bas < simdi - 600000) this.aktarimHata = { bas: simdi, sayi: 0 };
    if (this.aktarimHata.sayi >= 20) throw new Hata(429, 'Çok fazla deneme, biraz sonra tekrar dene');
    const kod = String(g.kod || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const a = this.aktarimlar.get(kod);
    const k = a && this.kisiler.get(a.id);
    if (!a || !k) { this.aktarimHata.sayi++; throw new Hata(404, 'Kod geçersiz ya da süresi doldu'); }
    this.aktarimlar.delete(kod);
    return this.json(200, { id: k.id, anahtar: a.anahtar, ad: k.ad, durum: k.durum, yonetici: !!k.yonetici });
  }

  async kimlik(baslik) {
    const [id, anahtar] = String(baslik || '').split(':');
    const k = id && this.kisiler.get(id);
    if (!k || !anahtar) return null;
    const h = await sha256(anahtar);
    // Aynı kişinin başka cihazları (aynı adla yeniden giriş) ek anahtarla girer.
    return k.anahtarHash === h || (k.ekAnahtar || []).includes(h) ? k : null;
  }

  // ---------- katılım ----------
  async katil(g, simdi) {
    if (this.ayar.bitti) throw new Hata(403, 'Takip şu an kapalı');
    let ad = String(g.ad || '').replace(/\s+/g, ' ').trim().slice(0, 24);
    if (ad.length < 2) throw new Hata(400, 'Adını yaz');
    if (this.grup && !this.grup.onayGerekli) {
      // Açık grup: davet kodunu bilen doğrudan girer.
      // Aynı ad varsa sayfa "Bu sen misin?" diye sorar: evet → aynı kişi olarak (ek cihaz anahtarıyla, yöneticilik korunur) girer,
      // eski cihazı da çalışmaya devam eder ve ona "yeni cihazdan giriş" bildirimi gider; hayır → sonuna sayı eklenmiş yeni kişi.
      const ayni = [...this.kisiler.values()].find((k) => adAnahtar(k.ad) === adAnahtar(ad));
      if (ayni && g.ayni !== true && g.ayni !== false) throw new Hata(409, 'AYNI_AD');
      if (ayni && g.ayni === true) {
        const anahtar = b64url(rastgele(18));
        ayni.ekAnahtar = [await sha256(anahtar), ...(ayni.ekAnahtar || [])].slice(0, 4);
        await this.kaydet(ayni);
        if ((ayni.push || []).length) await this.gonder([...ayni.push], { baslik: 'Snowbud', metin: ayni.ad + ' adıyla yeni bir cihazdan giriş yapıldı. Sen değilsen grup yöneticisine haber ver.', etiket: 'giris', url: '/snowboard/' });
        return this.json(200, { id: ayni.id, anahtar, ad: ayni.ad, durum: ayni.durum, yonetici: !!ayni.yonetici });
      }
      if (this.kisiler.size >= EN_FAZLA_KISI) throw new Hata(429, 'Grup dolu');
      const adlar = new Set([...this.kisiler.values()].map((k) => adAnahtar(k.ad)));
      let aday = ad, i = 2;
      while (adlar.has(adAnahtar(aday))) aday = ad + ' ' + i++;
      const anahtar = b64url(rastgele(18));
      const k = await this.yeniKisi(aday, anahtar, 'onayli', simdi);
      return this.json(201, { id: k.id, anahtar, ad: k.ad, durum: 'onayli' });
    }
    // Daha önce onaylanmış isim: onay beklemeden girer. Aynı adla kayıt varsa o kayıt bu cihaza geçer
    // (yeni anahtar; eski cihazdaki OwnTracks bir sonraki gönderimde sessize alınır).
    if (this.onayliAdlar.includes(adAnahtar(ad))) {
      const anahtar = b64url(rastgele(18));
      const eski = [...this.kisiler.values()].find((k) => adAnahtar(k.ad) === adAnahtar(ad));
      if (eski) {
        eski.anahtarHash = await sha256(anahtar); eski.durum = 'onayli'; eski.otImza = null; eski.push = [];
        await this.kaydet(eski);
        return this.json(200, { id: eski.id, anahtar, ad: eski.ad, durum: 'onayli' });
      }
      const k = await this.yeniKisi(ad, anahtar, 'onayli', simdi);
      return this.json(201, { id: k.id, anahtar, ad: k.ad, durum: 'onayli' });
    }
    if (this.kisiler.size >= EN_FAZLA_KISI) throw new Hata(429, 'Grup dolu');
    const adlar = new Set([...this.kisiler.values()].map((k) => k.ad.toLocaleLowerCase('tr')));
    let aday = ad, i = 2;
    while (adlar.has(aday.toLocaleLowerCase('tr'))) aday = ad + ' ' + i++;
    ad = aday;
    const anahtar = b64url(rastgele(18));
    const k = await this.yeniKisi(ad, anahtar, 'bekliyor', simdi);
    await this.yoneticiyeBildir({ baslik: 'Kayak: yeni katılım', metin: ad + ' onay bekliyor', etiket: 'katilim', url: '/snowboard/#yonetim' });
    return this.json(201, { id: k.id, anahtar, ad, durum: 'bekliyor' });
  }

  async yeniKisi(ad, anahtar, durum, simdi) {
    const id = hex(rastgele(6));
    const kullanilan = new Set([...this.kisiler.values()].map((k) => k.renk));
    const renk = RENKLER.find((r) => !kullanilan.has(r)) || RENKLER[this.kisiler.size % RENKLER.length];
    const parca = ad.split(' ').filter(Boolean);
    const tid = ((parca[0] || '?')[0] + ((parca[1] || parca[0] || '?')[parca[1] ? 0 : 1] || '')).toLocaleUpperCase('tr');
    const k = { id, ad, anahtarHash: await sha256(anahtar), durum, renk, tid, kayit: simdi, gizli: false, son: null, iz: [], push: [] };
    this.kisiler.set(id, k); await this.kaydet(k);
    return k;
  }

  // ---------- OwnTracks ----------
  istenenMod(simdi, k) {
    if (this.ayar.bitti) return -1;
    // Gizli kişi: uygulama GPS'i tamamen kapatır; OwnTracks seyreğe iner (sessizde komut alamaz, geri açılamaz).
    if (k && k.gizli) return k.uygulama ? -1 : 1;
    if (this.sayac.n > KOTA_SIGORTA) return 1;
    const d = trDakika(simdi), a = saatDakika(this.ayar.acilis), b = saatDakika(this.ayar.kapanis);
    return a != null && b != null && d >= a && d < b ? 2 : 1;
  }
  // Takip modu (kişi seçer): "kayit" kayarken sık nokta (uygulama telefonda toplar, 15 sn'de bir toplu yollar),
  // "guvenli" seyrek nokta (yalnız nerede olduğunu bulmak için), "gizli" GPS kapalı.
  takipModu(k) { return k && k.gizli ? 'gizli' : (k && k.takip === 'kayit' ? 'kayit' : 'guvenli'); }
  otAyar(simdi, k, uygulama) {
    const mod = this.istenenMod(simdi, k), t = this.takipModu(k);
    if (t === 'kayit' && mod === 2 && this.sayac.n <= KOTA_SIGORTA) {
      const a = uygulama ? { monitoring: 2, locatorInterval: 15, locatorDisplacement: 5 } : { monitoring: 2, locatorInterval: 15, locatorDisplacement: 15 };
      return uygulama ? { ...a, kayakTakip: 'kayit', kayakSaatDisi: false } : a;
    }
    // Lift saatleri dışında, yalnız bunu anlayan yeni uygulamada (gizli, bitmiş ya da kota aşımı değilse): seyrek mod yerine
    // düşük doğrulukla 2 dk / 200 m, iz kopmaz. kayakSaatDisi: uygulama Kayıt GPS'ini ve düşme algılamayı kapalı tutar.
    if (uygulama && k && k.saatDisi && mod === 1 && !k.gizli && !this.ayar.bitti && this.sayac.n <= KOTA_SIGORTA)
      return { monitoring: 2, locatorInterval: Math.max(this.ayar.aralik, 120), locatorDisplacement: Math.max(this.ayar.mesafe, 200), kayakTakip: t, kayakSaatDisi: true };
    const a = { monitoring: mod, locatorInterval: Math.max(this.ayar.aralik, 60), locatorDisplacement: Math.max(this.ayar.mesafe, 100) };
    return uygulama ? { ...a, kayakTakip: t, kayakSaatDisi: false } : a;
  }
  async owntracks(istek, simdi) {
    const sessiz = [{ _type: 'cmd', action: 'setConfiguration', configuration: { _type: 'configuration', monitoring: -1 } }];
    let ben = null;
    const yetki = istek.headers.get('Authorization') || '';
    if (yetki.startsWith('Basic ')) {
      try { const [u, p] = atob(yetki.slice(6)).split(':'); ben = await this.kimlik(u + ':' + p); } catch { }
    }
    // Silinmiş/bilinmeyen cihaz ya da bitmiş takip: 200 + sessiz moda al (hata dönersek OwnTracks kuyruğa alıp tekrar dener).
    if (!ben || ben.durum !== 'onayli' || this.ayar.bitti) return this.json(200, sessiz);
    let g = null; try { g = await istek.json(); } catch { }
    const uygulama = istek.headers.get('X-Kayak-Uygulama') === '1';
    if (uygulama !== !!ben.uygulama) { ben.uygulama = uygulama; await this.kaydet(ben); }
    // Yeni uygulama sürümü "saat dışı" ayarını anlar; eski sürümlere lift saatleri dışında seyrek mod gitmeye devam eder.
    const saatDisi = istek.headers.get('X-Kayak-Saat-Disi') === '1';
    if (saatDisi !== !!ben.saatDisi) { ben.saatDisi = saatDisi; await this.kaydet(ben); }
    // Uygulama "kayıt" modunda noktaları toplu gönderir: { _type: 'toplu', noktalar: [ {lat, lon, tst, acc, vel, alt}, ... ] }
    if (g && g._type === 'toplu' && Array.isArray(g.noktalar)) {
      for (const p of g.noktalar.slice(-3000)) {
        if (!Number.isFinite(p.lat) || !Number.isFinite(p.lon)) continue;
        const tst = Number.isFinite(p.tst) ? Math.min(p.tst * 1000, simdi) : simdi;
        await this.konumYaz(ben, { lat: p.lat, lon: p.lon, acc: p.acc, batt: g.batt, vel: p.vel, alt: p.alt, tst, kaynak: 'ot' }, simdi, true);
      }
      await this.kaydet(ben); await this.gunYaz(ben.id, simdi);
    }
    if (g && g._type === 'location' && Number.isFinite(g.lat) && Number.isFinite(g.lon)) {
      const tst = Number.isFinite(g.tst) ? Math.min(g.tst * 1000, simdi) : simdi;
      await this.konumYaz(ben, { lat: g.lat, lon: g.lon, acc: g.acc, batt: g.batt, vel: g.vel, alt: g.alt, tst, kaynak: 'ot' }, simdi);
    }
    const cevap = [];
    // Kayak iOS uygulaması: bekleyen bildirimler konum cevabıyla gider (uygulama yerel bildirim gösterir).
    if (uygulama && (ben.bekleyenBildirim || []).length) {
      for (const b of ben.bekleyenBildirim) if (simdi - b.zaman < 3600000) cevap.push({ _type: 'kayak-bildirim', baslik: b.baslik, metin: b.metin, etiket: b.etiket, acil: !!b.acil });
      ben.bekleyenBildirim = []; await this.kaydet(ben);
    }
    const oa = this.otAyar(simdi, ben, uygulama), imza = oa.monitoring + '/' + oa.locatorInterval + '/' + oa.locatorDisplacement + '/' + (oa.kayakTakip || '') + (oa.kayakSaatDisi ? '/sd' : '');
    if (ben.otImza !== imza) {
      ben.otImza = imza; await this.kaydet(ben);
      cevap.push({ _type: 'cmd', action: 'setConfiguration', configuration: { _type: 'configuration', ...oa } });
    }
    return this.json(200, cevap);
  }

  async konumYaz(ben, n, simdi, toplu) {
    const lat = sayi(n.lat, -90, 90), lon = sayi(n.lon, -180, 180);
    if (lat == null || lon == null) throw new Hata(400, 'Geçersiz konum');
    const yeni = { lat: +lat.toFixed(6), lon: +lon.toFixed(6), tst: n.tst, kaynak: n.kaynak };
    if (sayi(n.acc, 0, 1e5) != null) yeni.acc = Math.round(n.acc);
    if (sayi(n.batt, 0, 100) != null) yeni.batt = Math.round(n.batt);
    else if (ben.son && ben.son.batt != null && simdi - ben.son.tst < 3600000) yeni.batt = ben.son.batt;
    if (sayi(n.vel, 0, 400) != null) yeni.vel = Math.round(n.vel);
    if (sayi(n.alt, -500, 9000) != null) yeni.alt = Math.round(n.alt);
    // Gecikmeli gelen (kuyruktan) nokta yalnız ize eklenir, son konumu geri almaz.
    if (!ben.son || yeni.tst >= ben.son.tst) ben.son = yeni;
    // 4. alan 1: nokta Güvenli (seyrek) modda geldi — haritada kesikli çizilir.
    // Gizliyken ize nokta eklenmez (gizliden çıkınca geriye dönük görünmesin).
    // İz kaydederken 15 sn'de bir noktaya seyreltilir: 60 dk ≈ 240 nokta, 400 sınırına sığar.
    // Noktanın sıklığı gerçek ayara göre işaretlenir: hızlı gönderim (≤15 sn) değilse seyrek → kesikli.
    if (!ben.gizli) {
      const oa = this.otAyar(simdi, ben, !!ben.uygulama);
      const nokta = [yeni.lat, yeni.lon, yeni.tst]; if (!(oa.monitoring === 2 && oa.locatorInterval <= 15)) nokta.push(1);
      let t0 = -Infinity;
      ben.iz = [...(ben.iz || []), nokta].filter((p) => simdi - p[2] < IZ_SURE).sort((a, b) => a[2] - b[2])
        .filter((p) => (p[2] - t0 >= 15000 ? (t0 = p[2], true) : false)).slice(-400);
    }
    if (!toplu) await this.kaydet(ben);
    if (yeni.acc == null || yeni.acc <= 60) await this.gunEkle(ben.id, [Math.round(yeni.tst / 1000), yeni.lat, yeni.lon, yeni.alt ?? null, yeni.vel ?? null], simdi, toplu);
  }

  // ---------- gün izi (gün özeti için; telefonda değil, grubun nesnesinde; son 3 gün) ----------
  async gunIzi(id) {
    if (!this.gunler) this.gunler = new Map();
    if (!this.gunler.has(id)) this.gunler.set(id, { veri: (await this.state.storage.get('g:' + id)) || {}, yazilmamis: 0, yazim: Date.now() });
    return this.gunler.get(id);
  }
  async gunYaz(id, simdi) { const g = await this.gunIzi(id); await this.state.storage.put('g:' + id, g.veri); g.yazilmamis = 0; g.yazim = simdi; }
  async gunEkle(id, p, simdi, toplu) {
    const g = await this.gunIzi(id), gun = trGun(p[0] * 1000);
    const liste = g.veri[gun] || (g.veri[gun] = []);
    if (liste.length >= 9000) return;
    if (liste.length && p[0] <= liste[liste.length - 1][0]) { if (liste.some((x) => x[0] === p[0])) return; liste.push(p); liste.sort((a, b) => a[0] - b[0]); }
    else liste.push(p);
    for (const k of Object.keys(g.veri)) if (k < trGun(simdi - 3 * 86400000)) delete g.veri[k];
    // Yazma kotasını korumak için 6 noktada ya da 4 dakikada bir kaydedilir.
    if (toplu) { g.yazilmamis++; return; }
    if (++g.yazilmamis >= 6 || simdi - g.yazim > 240000) { await this.state.storage.put('g:' + id, g.veri); g.yazilmamis = 0; g.yazim = simdi; }
  }

  // izDk: "15" | "30" | "60" ise herkese o süre; yoksa otomatik (Güvenli'deki kişi 60 dk, Kayıt'taki 15 dk).
  // izle: izi tam süresiyle istenen kişi kimliği ya da "tum"; diğerlerine yalnız son 15 dk gider (lift kuyruğu tahmini için).
  harita(ben, simdi, ms, izDk, izle) {
    const sabit = [15, 30, 60].includes(Number(izDk)) ? Number(izDk) * 60000 : 0;
    const kisiler = [];
    for (const k of this.kisiler.values()) {
      if (k.durum !== 'onayli' || (k.gizli && k.id !== ben.id)) continue;
      let t0 = 0; // kayıt modundaki sık noktalar haritaya 15 sn'de bir seyreltilir
      const tamSure = sabit || (this.takipModu(k) === 'kayit' ? 900000 : IZ_SURE), sure = izle === 'tum' || izle === k.id ? tamSure : 900000;
      kisiler.push({ id: k.id, ad: k.ad, renk: k.renk, tid: k.tid, yonetici: !!k.yonetici, gizli: !!k.gizli, takip: this.takipModu(k), son: k.son, tl: k.telsiz && k.telsiz.length ? k.telsiz : undefined, izDk: tamSure / 60000, iz: (k.iz || []).filter((p) => simdi - p[2] < sure && (p[2] - t0 >= 15000 ? (t0 = p[2], true) : false)) });
    }
    this.olaylar = this.olaylar.filter((o) => simdi - o.zaman < 3 * 3600000);
    this.mesajlar = this.mesajlar.filter((x) => simdi - x.zaman < 24 * 3600000);
    return { simdi, ben: ben.id, grup: this.grupBilgi(), kisiler, olaylar: this.olaylar, bitti: !!this.ayar.bitti, mesajlar: this.mesajlar.filter((x) => x.zaman > ms), silinen: this.silinen.map((x) => x.id) };
  }

  async olayEkle(ben, g, simdi) {
    const tur = g.tur === 'acil' ? 'acil' : 'bulusma';
    const lat = sayi(g.lat, -90, 90), lon = sayi(g.lon, -180, 180);
    if (lat == null || lon == null) throw new Hata(400, 'Konum yok');
    const not = String(g.not || '').trim().slice(0, 80);
    const son = this.olaylar.filter((o) => o.kimden === ben.id && simdi - o.zaman < 30000);
    if (son.length) throw new Hata(429, 'Biraz bekle');
    const o = { id: hex(rastgele(5)), tur, kimden: ben.id, ad: ben.ad, renk: ben.renk, lat, lon, not, zaman: simdi };
    // Kişinin aynı türden eski olayı yenisiyle değişir.
    this.olaylar = [...this.olaylar.filter((x) => !(x.kimden === ben.id && x.tur === tur)), o].slice(-20);
    await this.state.storage.put('olaylar', this.olaylar);
    const ileti = tur === 'acil'
      ? { baslik: '🚨 ACİL: ' + ben.ad, metin: (not || 'Yardım istiyor') + ' — konumu görmek için dokun', etiket: 'acil-' + ben.id, url: '/snowboard/#olay=' + o.id, acil: true }
      : { baslik: '📍 ' + ben.ad + ': Buluşalım', metin: not || 'Haritada buluşma noktası işaretlendi', etiket: 'bulusma-' + ben.id, url: '/snowboard/#olay=' + o.id };
    const uclar = [];
    for (const k of this.kisiler.values()) if (k.durum === 'onayli' && k.id !== ben.id) uclar.push(...(k.push || []));
    if (tur === 'acil') uclar.push(...this.yPush);
    await this.gonder([...new Set(uclar)], ileti);
    await this.uygulamaKuyrugu(ben.id, ileti);
    return this.json(201, o);
  }

  // Uygulama kullananlara bekleyen bildirim (bir sonraki konum gönderiminde teslim edilir).
  async uygulamaKuyrugu(haric, ileti) {
    for (const k of this.kisiler.values()) {
      if (k.durum !== 'onayli' || k.id === haric || !k.uygulama) continue;
      if (await this.apnsGonder(k, ileti)) continue;
      const liste = (k.bekleyenBildirim || []).filter((b) => !(ileti.etiket === 'sohbet' && b.etiket === 'sohbet'));
      k.bekleyenBildirim = [...liste, { ...ileti, zaman: Date.now() }].slice(-5);
      await this.kaydet(k);
    }
  }

  // ---------- sohbet ----------
  async mesajEkle(ben, g, simdi) {
    const metin = String(g.metin || '').replace(/\s+/g, ' ').trim().slice(0, 300);
    if (!metin) throw new Hata(400, 'Mesaj boş');
    if (this.mesajlar.some((x) => x.kimden === ben.id && simdi - x.zaman < 1500)) throw new Hata(429, 'Biraz bekle');
    const o = { id: hex(rastgele(5)), kimden: ben.id, ad: ben.ad, renk: ben.renk, tid: ben.tid, metin, zaman: simdi };
    const lat = sayi(g.lat, -90, 90), lon = sayi(g.lon, -180, 180);
    if (lat != null && lon != null) { o.lat = +lat.toFixed(6); o.lon = +lon.toFixed(6); }
    await this.mesajKaydet(o, simdi);
    await this.sohbetBildir(ben, (o.lat != null ? '📍 ' : '') + metin);
    return this.json(201, o);
  }

  async mesajSil(id, simdi) {
    const x = this.mesajlar.find((y) => y.id === id);
    if (!x) return;
    if (x.ses) await this.state.storage.delete('ses:' + id);
    this.mesajlar = this.mesajlar.filter((y) => y.id !== id);
    this.silinen = [...this.silinen.filter((y) => simdi - y.zaman < 24 * 3600000), { id, zaman: simdi }].slice(-300);
    await this.state.storage.put('mesajlar', this.mesajlar); await this.state.storage.put('silinen', this.silinen);
  }

  async mesajKaydet(o, simdi) {
    const hepsi = [...this.mesajlar, o], kalan = hepsi.filter((x) => simdi - x.zaman < 24 * 3600000).slice(-200);
    const kalanId = new Set(kalan.map((x) => x.id));
    for (const x of hepsi) if (x.ses && !kalanId.has(x.id)) await this.state.storage.delete('ses:' + x.id);
    this.mesajlar = kalan;
    await this.state.storage.put('mesajlar', this.mesajlar);
  }

  // Herkese tek bildirim etiketi: yeni mesaj eskisinin üzerine yazılır. Kişinin tüm cihazlarına + yönetici aboneliklerine.
  async sohbetBildir(ben, metin) {
    const uclar = [];
    for (const k of this.kisiler.values()) if (k.durum === 'onayli' && k.id !== ben.id) uclar.push(...(k.push || []).slice(0, 2)); // istek başına 50 alt istek sınırı: kişi başı en yeni 2 cihaz
    const kendi = new Set(ben.push || []);
    for (const e of this.yPush) if (!kendi.has(e)) uclar.push(e);
    const ileti = { baslik: '💬 ' + ben.ad, metin, etiket: 'sohbet', url: '/snowboard/#sohbet' };
    await this.gonder([...new Set(uclar)], ileti);
    await this.uygulamaKuyrugu(ben.id, ileti);
  }

  // Bas-konuş: en fazla ~15 sn ses (gövde ham ses verisi). 24 saat saklanır.
  async sesEkle(ben, istek, url, simdi) {
    const tur = (istek.headers.get('Content-Type') || '').split(';')[0].trim();
    if (!/^audio\/(mp4|webm|ogg|aac|mpeg)$/.test(tur)) throw new Hata(415, 'Desteklenmeyen ses türü');
    const veri = await istek.arrayBuffer();
    if (veri.byteLength < 500) throw new Hata(400, 'Kayıt çok kısa');
    if (veri.byteLength > 400000) throw new Hata(413, 'Kayıt çok uzun');
    if (this.mesajlar.some((x) => x.kimden === ben.id && simdi - x.zaman < 1500)) throw new Hata(429, 'Biraz bekle');
    const sure = Math.max(1, Math.min(30, Math.round((Number(url.searchParams.get('sure')) || 0) / 1000)));
    const o = { id: hex(rastgele(5)), kimden: ben.id, ad: ben.ad, renk: ben.renk, tid: ben.tid, metin: '🎤 Sesli mesaj', ses: { tur, sure }, zaman: simdi };
    await this.state.storage.put('ses:' + o.id, veri);
    await this.mesajKaydet(o, simdi);
    await this.sohbetBildir(ben, '🎤 Sesli mesaj (' + sure + ' sn)');
    return this.json(201, o);
  }

  // ---------- iPhone cihaz kimliği (UDID) toplama: Ad Hoc profil için ----------
  // iPhone bir "Profile Service" yapılandırmasıyla UDID'ini /udid/al'a gönderir; 301 ile sonuç sayfasına döner.
  udidProfili(url) {
    const ad = String(url.searchParams.get('ad') || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    const esc = (t) => t.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
    const hedef = url.origin + '/udid/al?ad=' + encodeURIComponent(ad);
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>PayloadContent</key><dict>
<key>URL</key><string>${esc(hedef)}</string>
<key>DeviceAttributes</key><array><string>UDID</string><string>PRODUCT</string><string>VERSION</string><string>DEVICE_NAME</string></array>
</dict>
<key>PayloadOrganization</key><string>Aksi</string>
<key>PayloadDisplayName</key><string>Aksi Kayak – cihaz kaydı</string>
<key>PayloadDescription</key><string>Yalnız cihaz kimliğini (UDID) Kayak uygulamasının kurulumu için Taylan'a iletir. Telefona hiçbir şey kurmaz.</string>
<key>PayloadVersion</key><integer>1</integer>
<key>PayloadUUID</key><string>${crypto.randomUUID().toUpperCase()}</string>
<key>PayloadIdentifier</key><string>systems.aksi.kayak.udid</string>
<key>PayloadType</key><string>Profile Service</string>
</dict></plist>`;
    return new Response(xml, { headers: { 'Content-Type': 'application/x-apple-aspen-config', 'Content-Disposition': 'attachment; filename="aksi-kayak-cihaz.mobileconfig"' } });
  }

  async udidAl(istek, url, simdi) {
    const ham = new TextDecoder('latin1').decode(await istek.arrayBuffer());
    const a = ham.indexOf('<?xml'), z = ham.indexOf('</plist>');
    const deger = (k) => { const r = new RegExp('<key>' + k + '</key>\\s*<string>([^<]*)</string>').exec(ham.slice(a, z)); return r ? r[1].trim() : ''; };
    const udid = a >= 0 && z > a ? deger('UDID') : '';
    const sonuc = 'https://aksi.systems/Aksi/kayak-yukle/udid.html';
    if (!/^[0-9A-Fa-f-]{24,48}$/.test(udid)) return Response.redirect(sonuc + '?hata=1', 301);
    const ad = String(url.searchParams.get('ad') || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    const kayit = { udid, ad, model: deger('PRODUCT'), surum: deger('VERSION'), cihazAdi: deger('DEVICE_NAME').slice(0, 60), zaman: simdi };
    this.udidler = [kayit, ...this.udidler.filter((x) => x.udid !== udid)].slice(0, 100);
    await this.state.storage.put('udidler', this.udidler);
    await this.yoneticiyeBildir({ baslik: 'Kayak: yeni iPhone kaydı', metin: (ad || kayit.cihazAdi || 'Bir cihaz') + ' (' + kayit.model + ')', etiket: 'udid', url: '/snowboard/#yonetim' });
    return Response.redirect(sonuc + '?tamam=1&ad=' + encodeURIComponent(ad) + '&model=' + encodeURIComponent(kayit.model), 301);
  }

  grupBilgi() {
    // merkez: grubun kayak merkezi (haritada açılış yeri ve önerilen indirme). Eski ana grup Sarıkamış.
    const merkez = this.ayar.merkez || (this.grup ? null : 'sarikamis');
    return this.grup ? { kod: this.grup.kod, ad: this.grup.ad, onayGerekli: !!this.grup.onayGerekli, merkez } : { kod: null, ad: 'Sarıkamış', onayGerekli: true, merkez };
  }

  // ---------- iç uçlar (yalnız worker'dan; dışarıdan /ic/ yolları engelli) ----------
  async ic(istek, yol, simdi) {
    if (yol === '/ic/vapid') return this.json(200, await this.vapidAl());
    const g = await this.govde(istek);
    if (yol === '/ic/kod-al') { // 'dizin' nesnesi
      const gun = trGun(simdi);
      if (this.grupGun.gun !== gun) this.grupGun = { gun, n: 0 };
      if (++this.grupGun.n > 50) throw new Hata(429, 'Bugün çok grup kuruldu, yarın dene');
      await this.state.storage.put('grup-gun', this.grupGun);
      const ga = String(g.grupAd || '').replace(/\s+/g, ' ').trim().slice(0, 30);
      if (ga.length < 2) throw new Hata(400, 'Grup adını yaz');
      const varolan = new Set(this.gruplar.map((x) => x.kod));
      let kod;
      do { kod = [...rastgele(6)].map((b) => KOD_HARF[b % KOD_HARF.length]).join(''); } while (varolan.has(kod));
      this.gruplar = [...this.gruplar, { kod, ad: ga, kurulum: simdi }].slice(-2000);
      await this.state.storage.put('gruplar', this.gruplar);
      return this.json(200, { kod });
    }
    if (yol === '/ic/kur') { // yeni grubun kendi nesnesi
      if (this.grup) throw new Hata(409, 'Grup zaten var');
      const ga = String(g.grupAd || '').replace(/\s+/g, ' ').trim().slice(0, 30);
      const ad = String(g.ad || '').replace(/\s+/g, ' ').trim().slice(0, 24);
      if (ga.length < 2 || ad.length < 2) throw new Hata(400, 'Grup adını ve adını yaz');
      this.grup = { kod: g.kod, ad: ga, onayGerekli: false, kurulum: simdi };
      await this.state.storage.put('grup', this.grup);
      this.ayar = { ...VARSAYILAN_AYAR }; await this.state.storage.put('ayar', this.ayar);
      const anahtar = b64url(rastgele(18));
      const k = await this.yeniKisi(ad, anahtar, 'onayli', simdi);
      k.yonetici = true; await this.kaydet(k);
      return this.json(201, { kod: g.kod, grup: this.grupBilgi(), id: k.id, anahtar, ad: k.ad, durum: 'onayli', yonetici: true });
    }
    throw new Hata(404, 'Bulunamadı');
  }

  // ---------- yönetim ----------
  async yonetici(istek) {
    const kisi = await this.kimlik(istek.headers.get('X-Kayak'));
    if (kisi && kisi.yonetici && kisi.durum === 'onayli') return true;
    if (this.grup) return false; // gruplarda Aksi girişi geçmez
    const t = (istek.headers.get('Authorization') || '').replace(/^Bearer\s+/, '');
    if (!t || /^[0-9a-f]{8}\./.test(t)) return false; // yalnız ana ev belirteci
    const h = await sha256(t), o = this.yoneticiOnbellek.get(h);
    if (o && Date.now() - o.z < 10 * 60000) return o.ok;
    let ok = false;
    try {
      const c = await fetch(HESAP + '/ben', { headers: { Authorization: 'Bearer ' + t } });
      if (c.ok) { const v = await c.json(); ok = !!(v.kullanici && v.kullanici.rol === 'yonetici'); }
      else if (c.status >= 500) throw new Error('hesap servisi');
    } catch { if (o) return o.ok; throw new Hata(503, 'Aksi hesap servisine ulaşılamadı'); }
    this.yoneticiOnbellek.set(h, { ok, z: Date.now() });
    return ok;
  }

  async yonetim(istek, yol, m, simdi) {
    if (!(await this.yonetici(istek))) throw new Hata(401, this.grup ? 'Bu işlem yalnız grup yöneticisine açık' : 'Yönetici girişi gerekli (Aksi)');
    if (yol === '/y/liste' && m === 'GET') {
      const kisiler = [...this.kisiler.values()].map((k) => ({ id: k.id, ad: k.ad, durum: k.durum, yonetici: !!k.yonetici, uygulama: !!k.uygulama, renk: k.renk, tid: k.tid, kayit: k.kayit, gizli: !!k.gizli, son: k.son, bildirim: (k.push || []).length > 0 }));
      return this.json(200, { grup: this.grupBilgi(), kisiler, onayliAdlar: this.onayliAdlar.length, ayar: this.ayar, istekBugun: this.sayac.n, sigorta: KOTA_SIGORTA, mod: this.istenenMod(simdi) });
    }
    if (yol === '/y/udid' && m === 'GET') return this.json(200, { udidler: this.udidler });
    if (m !== 'POST') throw new Hata(404, 'Bulunamadı');
    const g = await this.govde(istek);
    if (yol === '/y/udid-sil') { this.udidler = this.udidler.filter((x) => x.udid !== g.udid); await this.state.storage.put('udidler', this.udidler); return this.json(200, { ok: true }); }
    if (yol === '/y/onay') {
      const k = this.kisiler.get(g.id); if (!k) throw new Hata(404, 'Kişi yok');
      k.durum = 'onayli'; await this.kaydet(k);
      if (!this.onayliAdlar.includes(adAnahtar(k.ad))) { this.onayliAdlar.push(adAnahtar(k.ad)); await this.state.storage.put('onayli-adlar', this.onayliAdlar); }
      return this.json(200, { ok: true });
    }
    if (yol === '/y/sil') {
      const silinen = this.kisiler.get(g.id);
      if (!silinen) throw new Hata(404, 'Kişi yok');
      this.onayliAdlar = this.onayliAdlar.filter((a) => a !== adAnahtar(silinen.ad)); await this.state.storage.put('onayli-adlar', this.onayliAdlar);
      for (const r of silinen.kayislar || []) await this.state.storage.delete('r:' + g.id + ':' + r.id);
      this.kisiler.delete(g.id); await this.state.storage.delete('k:' + g.id);
      this.olaylar = this.olaylar.filter((o) => o.kimden !== g.id); await this.state.storage.put('olaylar', this.olaylar);
      return this.json(200, { ok: true });
    }
    if (yol === '/y/yonetici') {
      const k = this.kisiler.get(g.id); if (!k || k.durum !== 'onayli') throw new Hata(404, 'Kişi yok');
      if (!g.deger && [...this.kisiler.values()].filter((x) => x.yonetici).length <= 1 && k.yonetici) throw new Hata(400, 'Grupta en az bir yönetici kalmalı');
      k.yonetici = !!g.deger; await this.kaydet(k);
      return this.json(200, { ok: true });
    }
    if (yol === '/y/mesaj-sil') { await this.mesajSil(String(g.id || ''), simdi); return this.json(200, { ok: true }); }
    if (yol === '/y/olay-kapat') {
      this.olaylar = this.olaylar.filter((x) => x.id !== g.id); await this.state.storage.put('olaylar', this.olaylar);
      return this.json(200, { ok: true });
    }
    if (yol === '/y/ayar') {
      const a = { ...this.ayar };
      if (g.acilis != null) { if (saatDakika(g.acilis) == null) throw new Hata(400, 'Açılış saati'); a.acilis = g.acilis; }
      if (g.kapanis != null) { if (saatDakika(g.kapanis) == null) throw new Hata(400, 'Kapanış saati'); a.kapanis = g.kapanis; }
      if (g.aralik != null) { const v = sayi(g.aralik, 5, 600); if (v == null) throw new Hata(400, 'Aralık 5–600 sn'); a.aralik = Math.round(v); }
      if (g.mesafe != null) { const v = sayi(g.mesafe, 10, 1000); if (v == null) throw new Hata(400, 'Mesafe 10–1000 m'); a.mesafe = Math.round(v); }
      if ('bitis' in g) a.bitis = g.bitis ? sayi(g.bitis, simdi - 86400000, simdi + 400 * 86400000) : null;
      if ('bitti' in g) a.bitti = !!g.bitti;
      if ('merkez' in g) { if (g.merkez && !/^[a-z0-9-]{2,30}$/.test(g.merkez)) throw new Hata(400, 'Kayak merkezi'); a.merkez = g.merkez || null; }
      if (this.grup && (g.grupAd != null || g.onayGerekli != null)) {
        if (g.grupAd != null) { const ga = String(g.grupAd).replace(/\s+/g, ' ').trim().slice(0, 30); if (ga.length < 2) throw new Hata(400, 'Grup adı'); this.grup.ad = ga; }
        if (g.onayGerekli != null) this.grup.onayGerekli = !!g.onayGerekli;
        await this.state.storage.put('grup', this.grup);
      }
      if (a.bitis && a.bitis > simdi && g.bitti !== true) a.bitti = false;
      this.ayar = a; await this.state.storage.put('ayar', a);
      return this.json(200, { ayar: a, mod: this.istenenMod(simdi) });
    }
    if (yol === '/y/sifirla') {
      if (g.onay !== 'SİL') throw new Hata(400, 'Onay metni eksik');
      for (const k of this.kisiler.values()) for (const r of k.kayislar || []) await this.state.storage.delete('r:' + k.id + ':' + r.id);
      for (const id of this.kisiler.keys()) await this.state.storage.delete('k:' + id);
      for (const x of this.mesajlar) if (x.ses) await this.state.storage.delete('ses:' + x.id);
      this.kisiler.clear(); this.olaylar = []; this.kuyruk = {}; this.mesajlar = []; this.silinen = []; await this.state.storage.put('mesajlar', []); await this.state.storage.put('silinen', []);
      await this.state.storage.put('olaylar', []); await this.state.storage.put('kuyruk', {});
      this.ayar = { ...this.ayar, bitti: true }; await this.state.storage.put('ayar', this.ayar);
      return this.json(200, { ok: true });
    }
    if (yol === '/y/push') {
      const sub = g.sub;
      if (!sub || !/^https:\/\//.test(sub.endpoint || '')) throw new Hata(400, 'Geçersiz abonelik');
      this.yPush = [sub.endpoint, ...this.yPush.filter((e) => e !== sub.endpoint)].slice(0, 4);
      await this.state.storage.put('ypush', this.yPush);
      return this.json(200, { ok: true });
    }
    throw new Hata(404, 'Bulunamadı');
  }

  // ---------- Web Push (içeriksiz, VAPID) ----------
  async vapidAl() {
    if (this.vapid) return this.vapid;
    if (this.grup) {
      const c = await this.env.KAYAK.get(this.env.KAYAK.idFromName('kayak')).fetch(icIstek('/ic/vapid'));
      this.vapid = await c.json();
      return this.vapid;
    }
    const c = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    this.vapid = { pub: b64url(await crypto.subtle.exportKey('raw', c.publicKey)), ozel: await crypto.subtle.exportKey('jwk', c.privateKey) };
    await this.state.storage.put('vapid', this.vapid);
    return this.vapid;
  }
  // ---------- APNs (iPhone uygulaması, anlık) ----------
  // Gizliler (Cloudflare → Workers → aksi → Settings → Variables and Secrets): APNS_ANAHTAR (.p8 içeriği), APNS_ANAHTAR_ID, APNS_TAKIM.
  // APNS_ANAHTAR_ID virgülle birden çok kimlik alabilir; Apple'ın kabul ettiği kimlik hatırlanır.
  apnsKimlikler() { const l = String(this.env.APNS_ANAHTAR_ID || '').split(',').map((x) => x.trim()).filter(Boolean); return this._apnsKid ? [this._apnsKid, ...l.filter((x) => x !== this._apnsKid)] : l; }
  async apnsJwt(kid) {
    const e = this.env;
    kid = kid || this.apnsKimlikler()[0];
    if (!e.APNS_ANAHTAR || !kid || !e.APNS_TAKIM) return null;
    this._apnsJwtler = this._apnsJwtler || {};
    const onb = this._apnsJwtler[kid];
    if (onb && Date.now() - onb.t < 40 * 60000) return onb.j;
    const pem = String(e.APNS_ANAHTAR).replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
    const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
    const anahtar = await crypto.subtle.importKey('pkcs8', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    const enc = (o) => b64url(new TextEncoder().encode(JSON.stringify(o)));
    const govde = enc({ alg: 'ES256', kid }) + '.' + enc({ iss: e.APNS_TAKIM, iat: Math.floor(Date.now() / 1000) });
    const imza = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, anahtar, new TextEncoder().encode(govde));
    this._apnsJwtler[kid] = { t: Date.now(), j: govde + '.' + b64url(imza) };
    return this._apnsJwtler[kid].j;
  }
  // Kişinin iPhone uygulamasına anlık bildirim; en az bir cihaza gittiyse true.
  async apnsGonder(k, ileti) {
    const jetonlar = (k.apns || []).slice(0, 1); // en yeni cihaz (istek başına alt istek sınırı)
    this.apnsHata = '';
    if (!jetonlar.length) { this.apnsHata = 'jeton yok (telefon kaydı sunucuya ulaşmamış)'; return false; }
    if (!this.apnsKimlikler().length || !this.env.APNS_ANAHTAR) { this.apnsHata = 'sunucuda APNs ayarı eksik'; return false; }
    const konu = this.env.APNS_KONU || 'systems.aksi.kayak';
    const yuk = JSON.stringify({ aps: { alert: { title: ileti.baslik, body: ileti.metin }, sound: ileti.acil ? 'siren.wav' : 'default', 'thread-id': ileti.etiket || 'snowbud', ...(ileti.acil ? { 'interruption-level': 'time-sensitive' } : {}) }, etiket: ileti.etiket || '' });
    let gitti = false; const olu = [];
    for (const j of jetonlar) for (const kid of this.apnsKimlikler()) {
      let jwt; try { jwt = await this.apnsJwt(kid); } catch (e) { this.apnsHata = 'anahtar okunamadı: ' + e.message; break; }
      try {
        const c = await fetch('https://api.push.apple.com/3/device/' + j, { method: 'POST', body: yuk, headers: { authorization: 'bearer ' + jwt, 'apns-topic': konu, 'apns-push-type': 'alert', 'apns-priority': '10', 'apns-expiration': String(Math.floor(Date.now() / 1000) + 3600), ...(ileti.etiket === 'sohbet' ? { 'apns-collapse-id': 'sohbet' } : {}) } });
        if (c.ok) { gitti = true; this._apnsKid = kid; break; }
        else { const t = await c.text(); this.apnsHata = 'Apple ' + c.status + ' ' + t.slice(0, 80) + ' [' + kid + ']'; if (/InvalidProviderToken/.test(t)) continue; if (c.status === 410 || /BadDeviceToken|Unregistered|DeviceTokenNotForTopic/.test(t)) olu.push(j); else console.error('apns', c.status, t); break; }
      } catch (e) { console.error('apns', e); break; }
    }
    if (olu.length) { k.apns = (k.apns || []).filter((x) => !olu.includes(x)); await this.kaydet(k); }
    return gitti;
  }

  async yoneticiyeBildir(ileti) { if (this.yPush.length) await this.gonder(this.yPush, ileti); }
  async gonder(uclar, ileti) {
    if (!uclar.length) return;
    uclar = uclar.slice(0, 28); // Workers ücretsiz planda istek başına 50 alt istek sınırı (kalanı APNs için)
    const v = await this.vapidAl();
    const anahtar = await crypto.subtle.importKey('jwk', v.ozel, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    const imzalar = {};
    const jwt = async (aud) => {
      if (imzalar[aud]) return imzalar[aud];
      const enc = (o) => b64url(new TextEncoder().encode(JSON.stringify(o)));
      const govde = enc({ typ: 'JWT', alg: 'ES256' }) + '.' + enc({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'https://aksi.systems/snowboard/' });
      const imza = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, anahtar, new TextEncoder().encode(govde));
      return (imzalar[aud] = govde + '.' + b64url(imza));
    };
    const olu = new Set();
    await Promise.all(uclar.map(async (uc) => {
      try {
        this.kuyruk[await sha256(uc)] = { ...ileti, zaman: Date.now() };
        const c = await fetch(uc, { method: 'POST', headers: { TTL: '3600', Urgency: ileti.acil ? 'high' : 'normal', Authorization: 'vapid t=' + (await jwt(new URL(uc).origin)) + ', k=' + v.pub, 'Content-Length': '0' } });
        if (c.status === 404 || c.status === 410) olu.add(uc);
      } catch (e) { console.error('push', e); }
    }));
    if (olu.size) {
      this.yPush = this.yPush.filter((e) => !olu.has(e)); await this.state.storage.put('ypush', this.yPush);
      for (const k of this.kisiler.values()) if ((k.push || []).some((e) => olu.has(e))) { k.push = k.push.filter((e) => !olu.has(e)); await this.kaydet(k); }
      for (const e of olu) delete this.kuyruk[await sha256(e)];
    }
    await this.state.storage.put('kuyruk', this.kuyruk);
  }
}
