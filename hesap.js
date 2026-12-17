/* Aksi hesap istemcisi. Aksi, ev paneli ve tekne paneli aynı dosyayı kullanır:
     <script src="/Aksi/hesap.js"></script>
   Üç sayfa aynı kaynakta (taylanaksongur.github.io) olduğu için oturum belirteci ortaktır, tek giriş yeter.
   Şifre hiçbir yerde saklanmaz. localStorage'da yalnızca belirteç ve son bilinen kullanıcı/ayarlar durur,
   böylece ağ yokken sayfa son bilinen durumla açılır.

   Kısa API (hepsi Promise döner):
     hesap.durum()                      → {kurulu}
     hesap.kurulum({ad, kullanici, sifre}), hesap.giris(kullanici, sifre) → kullanici
     hesap.ben()                        → {kullanici, cevrimdisi}
     hesap.cikis()
     hesap.sifreDegistir(eski, yeni)    → POST /sifre. Yanlış eski şifre (403) oturumu kapatmaz; 401 oturumu kapatır:
                                          HesapHatasi {durum, eskiYanlis: true, message: 'Mevcut şifre yanlış'}
     hesap.kisisel.oku() / yaz(veri) / ayarla({anahtar: deger}) / esitle()
       Kişisel veride "_zaman" {anahtar: ms} alanı ayrılmıştır: ayarla() her anahtara yerel zaman damgası koyar,
       çakışmada (409) sunucudaki değer daha yeniyse bekleyen eski değer atılır.
     hesap.ortak.oku(alan) / yaz(alan, veri, surum)          alan: ev | tekne | aksi
     hesap.kullanicilar.liste() / ekle(k) / duzenle(id, degisiklik) / sil(id)
   Eşzamanlı: hesap.oturumVar(), hesap.kullanici(), hesap.alanVar('ev'), hesap.koru('ev')
   Olay: window 'aksi-oturum-kapandi' (401 geldiğinde; belirteç silinmiştir, giriş ekranı gösterilmeli).
   Hata: HesapHatasi {durum, message, bekle (429'da saniye), ag (sunucuya ulaşılamadı)}. */
(function () {
  'use strict';
  /* Deneme için başka hesap servisi: ?sunucu=<adres> bu cihazda hatırlanır, ?sunucu=canli siler.
     Güvenlik: yalnız Taylan'ın Cloudflare Worker adresleri ve bu bilgisayardaki deneme sunucusu kabul edilir;
     yoksa sahte bir link şifreleri başka sunucuya yollatabilirdi. Deneme oturumu ayrı anahtarda durur. */
  const IZINLI_SUNUCU = /^(https:\/\/[a-z0-9-]+\.aksongur\.workers\.dev|http:\/\/(127\.0\.0\.1|localhost)(:\d{2,5})?)$/;
  const OZEL = (function () {
    try {
      const q = new URLSearchParams(location.search).get('sunucu');
      if (q === 'canli') localStorage.removeItem('aksi-sunucu');
      else if (q && IZINLI_SUNUCU.test(q)) localStorage.setItem('aksi-sunucu', q);
      const k = localStorage.getItem('aksi-sunucu') || '';
      return IZINLI_SUNUCU.test(k) && k !== 'https://aksi-hesap.aksongur.workers.dev' ? k : '';
    } catch { return ''; }
  })();
  const SUNUCU = OZEL || 'https://aksi-hesap.aksongur.workers.dev';
  const AKSI = '/Aksi/';
  const ANAHTAR_OTURUM = OZEL ? 'aksi-test-oturum' : 'aksi-oturum';
  const ANAHTAR_ONBELLEK = OZEL ? 'aksi-test-hesap' : 'aksi-hesap';
  const ANA_EV = 'aksi';
  // Belirteçteki önek evi gösterir ("<evkodu>.…"); öneksiz belirteç ana evdir.
  const grup = () => { const t = ls.al(ANAHTAR_OTURUM) || ''; return /^[0-9a-f]{8}\./.test(t) ? t.slice(0, 8) : ANA_EV; };
  const ZAMAN_ASIMI = 10000;
  const ALANLAR = ['ev', 'tekne'];

  class HesapHatasi extends Error {
    constructor(durum, mesaj, ek) {
      super(mesaj);
      this.name = 'HesapHatasi';
      this.durum = durum;
      Object.assign(this, ek || {});
    }
  }

  // ---------- yerel depo ----------
  const ls = {
    al(k) { try { return localStorage.getItem(k); } catch { return null; } },
    koy(k, v) { try { localStorage.setItem(k, v); } catch { /* özel sekme / dolu */ } },
    sil(k) { try { localStorage.removeItem(k); } catch { } },
  };
  const token = () => ls.al(ANAHTAR_OTURUM);
  function onbellek() {
    try { return JSON.parse(ls.al(ANAHTAR_ONBELLEK)) || {}; } catch { return {}; }
  }
  function onbellegeYaz(degisen) {
    ls.koy(ANAHTAR_ONBELLEK, JSON.stringify(Object.assign(onbellek(), degisen)));
  }
  function oturumuTemizle() {
    /* bu cihazdaki ev izleme bildirimi oturumla birlikte kapanır */
    try { navigator.serviceWorker?.getRegistration('/Aksi/').then(k => k?.pushManager?.getSubscription()).then(a => a?.unsubscribe()).catch(() => { }); } catch { }
    ls.sil(ANAHTAR_OTURUM);
    ls.sil(ANAHTAR_ONBELLEK);
  }
  function oturumAc(yanit) {
    ls.koy(ANAHTAR_OTURUM, yanit.token);
    // Önceki kullanıcının önbelleği yeni kullanıcıya geçmesin.
    ls.koy(ANAHTAR_ONBELLEK, JSON.stringify({ kullanici: yanit.kullanici }));
    return yanit.kullanici;
  }

  // ---------- istek ----------
  async function istek(yontem, yol, govde, secenek = {}) {
    const basliklar = {};
    const t = token();
    if (t) basliklar.Authorization = 'Bearer ' + t;
    if (govde !== undefined) basliklar['Content-Type'] = 'application/json';
    const iptal = new AbortController();
    const sayac = setTimeout(() => iptal.abort(), ZAMAN_ASIMI);
    let r;
    try {
      r = await fetch(SUNUCU + yol, {
        method: yontem,
        headers: basliklar,
        body: govde === undefined ? undefined : JSON.stringify(govde),
        signal: iptal.signal,
        keepalive: !!secenek.keepalive,
        cache: 'no-store',
      });
    } catch (e) {
      throw new HesapHatasi(0, 'Hesap sunucusuna ulaşılamadı', { ag: true });
    } finally {
      clearTimeout(sayac);
    }
    let veri = null;
    try { veri = await r.json(); } catch { veri = null; }
    if (r.ok) return veri || {};
    const mesaj = (veri && veri.hata) || 'Sunucu hatası (' + r.status + ')';
    if (r.status === 401 && t && !secenek.girisIstegi) {
      oturumuTemizle();
      window.dispatchEvent(new CustomEvent('aksi-oturum-kapandi', { detail: { mesaj } }));
    }
    throw new HesapHatasi(r.status, mesaj, veri || {});
  }

  // ---------- oturum ----------

  /* ---------- tema: site ve panel zemin renkleri (kişisel ayar 'tema', üç sayfada geçerli) ----------
     {ad:'lacivert'} varsayılan; {ad:'ozel', renk:'#rrggbb'} seçilen renkten türetilir. Vurgu ve durum renkleri değişmez. */
  const TEMALAR = {
    lacivert: { ad: 'Lacivert', bg: '#0f1430', panel: '#181f45', panel2: '#20295a', line: '#2c3670', off: '#2a3266', isik: '#1a2256', muted: '#8c94c9' },
    acik:     { ad: 'Açık', acik: true, bg: '#eef1f8', panel: '#ffffff', panel2: '#e6eaf4', line: '#cdd4e6', off: '#d3d9e8', isik: '#f8f9fd', muted: '#56608a', fg: '#151a33' },
    gece:     { ad: 'Gece',     bg: '#0e0f13', panel: '#17181e', panel2: '#1f2129', line: '#2c2f3a', off: '#262833', isik: '#1b1c24', muted: '#9a9cab' },
    grafit:   { ad: 'Grafit',   bg: '#15181d', panel: '#1e232a', panel2: '#272d36', line: '#363e4a', off: '#2d343e', isik: '#222830', muted: '#98a2b0' },
    deniz:    { ad: 'Derin deniz', bg: '#0b1a1f', panel: '#12262d', panel2: '#19323b', line: '#24454f', off: '#1e3a43', isik: '#123039', muted: '#8fb3bd' },
    orman:    { ad: 'Orman',    bg: '#0f1a14', panel: '#16241c', panel2: '#1e3026', line: '#2b4235', off: '#24382c', isik: '#18291f', muted: '#98b5a4' },
    mor:      { ad: 'Mor gece', bg: '#1a1230', panel: '#231a42', panel2: '#2d2254', line: '#3d3070', off: '#33285e', isik: '#251a4a', muted: '#a69bd0' },
    bordo:    { ad: 'Bordo',    bg: '#1f0f14', panel: '#2b161d', panel2: '#372029', line: '#4a2c38', off: '#3e2430', isik: '#2e141c', muted: '#c09aa6' },
  };
  function hsl(h, s, l) {   // → #rrggbb
    const f = n => { const k = (n + h / 30) % 12, a = s * Math.min(l, 1 - l); const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); return Math.round(c * 255).toString(16).padStart(2, '0'); };
    return '#' + f(0) + f(8) + f(4);
  }
  function temaRenk(t) {
    if (t && t.ad === 'ozel' && /^#[0-9a-f]{6}$/i.test(t.renk || '')) {
      const [r, g, b] = [1, 3, 5].map(i => parseInt(t.renk.slice(i, i + 2), 16) / 255);
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
      let h = 0; if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h = (h * 60 + 360) % 360;
      const sat = Math.max(0.12, Math.min(0.55, d / (1 - Math.abs(mx + mn - 1) || 1)));
      if ((mx + mn) / 2 > 0.62) return { ad: 'Özel', acik: true, bg: hsl(h, sat * 0.5, 0.94), panel: hsl(h, sat * 0.4, 0.99), panel2: hsl(h, sat * 0.5, 0.9), line: hsl(h, sat * 0.4, 0.82), off: hsl(h, sat * 0.4, 0.85), isik: hsl(h, sat * 0.4, 0.97), muted: hsl(h, 0.22, 0.38), fg: hsl(h, 0.4, 0.12) };
      return { ad: 'Özel', bg: hsl(h, sat, 0.11), panel: hsl(h, sat, 0.165), panel2: hsl(h, sat, 0.22), line: hsl(h, sat * 0.9, 0.3), off: hsl(h, sat * 0.6, 0.23), isik: hsl(h, sat, 0.18), muted: hsl(h, 0.25, 0.68) };
    }
    return TEMALAR[(t && t.ad) || 'lacivert'] || TEMALAR.lacivert;
  }
  let temaSon = '';
  function temaUygula(t) {
    const t0 = t, anahtar = JSON.stringify(t || {}) + document.documentElement.hasAttribute('data-acik-tema');
    if (anahtar === temaSon) return;
    temaSon = anahtar;
    let k = temaRenk(t);
    const html = document.documentElement, kok = html.style;
    /* Açık tema yalnız <html data-acik-tema> diyen sayfalarda; diğerleri (sabit açık renk yazıları olan paneller) koyu kalır */
    if (k.acik && !html.hasAttribute('data-acik-tema')) { k = TEMALAR.gece; t = { ad: 'gece' }; }
    const varsayilan = !t || !t.ad || t.ad === 'lacivert';
    html.classList.toggle('tema-acik', !!k.acik);
    const v = { '--bg': k.bg, '--panel': k.panel, '--panel-2': k.panel2, '--line': k.line, '--off': k.off, '--bg-isik': k.isik, '--muted': k.muted,
      '--fg': k.acik ? k.fg : null, '--ok': k.acik ? '#0e8a58' : null, '--cool': k.acik ? '#0a78b0' : null, '--danger': k.acik ? '#d22d4a' : null };
    kok.colorScheme = k.acik ? 'light' : '';
    for (const a in v) varsayilan || v[a] == null ? kok.removeProperty(a) : kok.setProperty(a, v[a]);
    let st = document.getElementById('aksi-tema-stil');
    if (varsayilan) { if (st) st.remove(); }
    else {
      if (!st) { st = document.createElement('style'); st.id = 'aksi-tema-stil'; (document.head || document.documentElement).appendChild(st); }
      st.textContent = 'body{background:radial-gradient(1200px 700px at 50% 20%,var(--bg-isik) 0%,var(--bg) 60%) fixed,var(--bg)!important}';
    }
    const m = document.querySelector('meta[name=theme-color]'); if (m) m.setAttribute('content', k.bg);
    ls.koy('aksi-tema', JSON.stringify(t0));
  }
  const temaKontrol = () => { const v = (onbellek().kisisel || {}).veri; if (v && v.tema) temaUygula(v.tema); };
  try { temaUygula(JSON.parse(ls.al('aksi-tema') || 'null') || ((onbellek().kisisel || {}).veri || {}).tema); } catch { }

  const hesap = {
    SUNUCU,
    HesapHatasi,
    grup,                                   // 'aksi' = ana ev; diğerleri sihirbazla kurulan evler
    anaEv: () => grup() === ANA_EV,
    oturumAnahtari: ANAHTAR_OTURUM,
    oturumVar: () => !!token(),
    kullanici: () => onbellek().kullanici || null,
    alanVar(alan) {
      const k = hesap.kullanici();
      if (!k) return false;
      return k.rol === 'yonetici' || (k.alanlar || []).includes(alan);
    },
    /* Paneller için: oturum yoksa ya da bu alana yetki yoksa Aksi ana ekranına döner. */
    koru(alan) {
      if (!hesap.oturumVar() || (hesap.kullanici() && !hesap.alanVar(alan))) {
        location.replace(AKSI);
        return false;
      }
      return true;
    },

    durum: () => istek('GET', '/durum'),

    async kurulum({ ad, kullanici, sifre }) {
      return oturumAc(await istek('POST', '/kurulum', { ad, kullanici, sifre }, { girisIstegi: true }));
    },
    async giris(kullanici, sifre) {
      return oturumAc(await istek('POST', '/giris', { kullanici, sifre }, { girisIstegi: true }));
    },

    /* Sunucudan güncel kullanıcıyı alır. Ağ yoksa son bilinen kullanıcıyla döner. */
    async ben() {
      if (!token()) throw new HesapHatasi(401, 'Giriş gerekli');
      try {
        const { kullanici } = await istek('GET', '/ben' + (grup() === ANA_EV ? '' : '?grup=' + grup()));
        onbellegeYaz({ kullanici });
        return { kullanici, cevrimdisi: false };
      } catch (e) {
        const k = hesap.kullanici();
        if (e.ag && k) return { kullanici: k, cevrimdisi: true };
        throw e;
      }
    },

    /* Kendi şifresini değiştirir. /sifre ucunda 403 "yanlış eski şifre" demektir (oturum düşmez); 401 oturumun geçersiz olduğunu gösterir ve normal oturum kapanma akışına girer. */
    async sifreDegistir(eski, yeni) {
      if (!token()) throw new HesapHatasi(401, 'Giriş gerekli');
      let a;
      try {
        a = await istek('POST', '/sifre', { eski, yeni });
      } catch (e) {
        if (e.durum === 403) { e.eskiYanlis = true; e.message = 'Mevcut şifre yanlış'; }
        throw e;
      }
      // Sunucu diğer oturumları kapatıp yeni belirteç verirse bu cihaz açık kalsın.
      if (a && a.token) ls.koy(ANAHTAR_OTURUM, a.token);
      if (a && a.kullanici) onbellegeYaz({ kullanici: a.kullanici });
      return a;
    },

    async cikis() {
      try { if (token()) await istek('POST', '/cikis', {}); } catch { /* ağ yoksa da yerelde kapat */ }
      oturumuTemizle();
    },

    // ---------- tema ----------
    tema: {
      liste: () => Object.entries(TEMALAR).map(([id, t]) => ({ id, ad: t.ad, renk: t })),
      renk: temaRenk,
      simdiki: () => { try { return JSON.parse(ls.al('aksi-tema') || 'null') || { ad: 'lacivert' }; } catch { return { ad: 'lacivert' }; } },
      onizle: temaUygula,
      kaydet(t) { temaUygula(t); return hesap.kisisel.ayarla({ tema: t }).catch(() => { }); },
    },

    // ---------- kişisel ayarlar ----------
    kisisel: {
      onbellek: () => onbellek().kisisel || { veri: null, surum: 0 },
      async oku() {
        try {
          const a = await istek('GET', '/ayarlar/kisisel');
          onbellegeYaz({ kisisel: a }); temaKontrol();
          return Object.assign({ cevrimdisi: false }, a);
        } catch (e) {
          if (e.ag) return Object.assign({ cevrimdisi: true }, hesap.kisisel.onbellek());
          throw e;
        }
      },
      /* Tüm kişisel ayarı yazar. Başka cihaz araya girdiyse 409 hatası fırlar (e.veri, e.surum güncel değerdir). */
      async yaz(veri, secenek = {}) {
        const surum = hesap.kisisel.onbellek().surum;
        const a = await istek('PUT', '/ayarlar/kisisel', { veri, surum }, secenek);
        onbellegeYaz({ kisisel: { veri, surum: a.surum, guncelleme: a.guncelleme } });
        return a;
      },
      /* Birkaç anahtarı değiştirir. Önce yerelde kaydeder; ağ yoksa ya da sayfa kapanırsa
         değişiklik "bekleyen" olarak kalır ve bir sonraki esitle()'de gönderilir. */
      async ayarla(degisen, secenek = {}) {
        const o = onbellek();
        const zaman = Date.now();
        const bekleyen = Object.assign({}, o.bekleyen, degisen);
        const bekleyenZaman = Object.assign({}, o.bekleyenZaman);
        for (const a of Object.keys(degisen)) bekleyenZaman[a] = zaman;
        const k = o.kisisel || { veri: null, surum: 0 };
        k.veri = damgala(Object.assign({}, k.veri, degisen), bekleyenZaman, Object.keys(degisen));
        onbellegeYaz({ kisisel: k, bekleyen, bekleyenZaman });
        return hesap.kisisel.esitle(secenek);
      },
      /* Bekleyen değişiklik varsa gönderir, yoksa sunucudan okur. Çakışmada (409) her bekleyen anahtar için
         damgalar karşılaştırılır: sunucudaki daha yeniyse bekleyen eski değer atılır (gönderilmez),
         değilse sunucunun güncel verisinin üstüne yalnızca o anahtar yazılır. */
      async esitle(secenek = {}) {
        if (!token()) return hesap.kisisel.onbellek();
        if (!onbellek().bekleyen) return hesap.kisisel.oku();
        for (let deneme = 0; deneme < 3; deneme++) {
          const o = onbellek();
          const bekleyen = o.bekleyen, bz = o.bekleyenZaman || {};
          const k = hesap.kisisel.onbellek();
          if (!bekleyen || !Object.keys(bekleyen).length) {
            onbellegeYaz({ bekleyen: null, bekleyenZaman: null });
            return Object.assign({ cevrimdisi: false }, k);
          }
          const veri = damgala(Object.assign({}, k.veri, bekleyen), bz, Object.keys(bekleyen));
          try {
            const a = await istek('PUT', '/ayarlar/kisisel', { veri, surum: k.surum }, secenek);
            // İstek sürerken yeni ayarla() geldiyse onun değişikliği bekleyende kalsın.
            const kalan = kalanBekleyen(bekleyen, bz);
            onbellegeYaz(Object.assign({ kisisel: { veri: Object.assign({}, veri, kalan.bekleyen), surum: a.surum, guncelleme: a.guncelleme } }, kalan)); temaKontrol();
            return { veri, surum: a.surum, guncelleme: a.guncelleme, cevrimdisi: false };
          } catch (e) {
            if (e.durum === 409) { cakismaCoz(e); continue; }
            if (e.ag) return Object.assign({ cevrimdisi: true }, hesap.kisisel.onbellek());
            throw e;
          }
        }
        return hesap.kisisel.oku();
      },
    },

    // ---------- ortak ayarlar (ev | tekne | aksi) ----------
    ortak: {
      async oku(alan) {
        try {
          const a = await istek('GET', '/ayarlar/ortak/' + encodeURIComponent(alan));
          const ortak = Object.assign({}, onbellek().ortak, { [alan]: a });
          onbellegeYaz({ ortak });
          return Object.assign({ cevrimdisi: false }, a);
        } catch (e) {
          const o = (onbellek().ortak || {})[alan];
          if (e.ag && o) return Object.assign({ cevrimdisi: true }, o);
          throw e;
        }
      },
      /* Yalnız yönetici. surum verilirse çakışmada 409 (e.veri, e.surum güncel değer). */
      async yaz(alan, veri, surum) {
        const a = await istek('PUT', '/ayarlar/ortak/' + encodeURIComponent(alan), { veri, surum });
        const ortak = Object.assign({}, onbellek().ortak, { [alan]: { veri, surum: a.surum, guncelleme: a.guncelleme } });
        onbellegeYaz({ ortak });
        return a;
      },
    },

    // ---------- kullanıcılar (yalnız yönetici) ----------
    kullanicilar: {
      liste: async () => (await istek('GET', '/kullanicilar')).kullanicilar || [],
      ekle: async k => (await istek('POST', '/kullanicilar', k)).kullanici,
      duzenle: async (id, d) => (await istek('PATCH', '/kullanicilar/' + encodeURIComponent(id), d)).kullanici,
      sil: id => istek('DELETE', '/kullanicilar/' + encodeURIComponent(id)),
    },

    ALANLAR,
  };

  // ---------- kişisel ayar zaman damgaları ----------
  const zamanAl = (veri, a) => {
    if (!veri) return 0;
    const z = veri._zaman && veri._zaman[a];
    if (typeof z === 'number') return z;
    const d = veri[a];     // eski kayıtlar: değerin kendi zamanı (ör. sonPanel.zaman)
    return d && typeof d === 'object' && typeof d.zaman === 'number' ? d.zaman : 0;
  };
  function damgala(veri, bz, anahtarlar) {
    const z = Object.assign({}, veri._zaman);
    for (const a of anahtarlar) if (typeof bz[a] === 'number') z[a] = bz[a];
    veri._zaman = z;
    return veri;
  }
  /* Gönderilen bekleyenlerden sonra eklenen/yenilenen anahtarlar */
  function kalanBekleyen(gonderilen, gz) {
    const o = onbellek();
    const b = {}, z = {};
    for (const [a, d] of Object.entries(o.bekleyen || {})) {
      const t = (o.bekleyenZaman || {})[a];
      if (a in gonderilen && t === gz[a]) continue;
      b[a] = d; if (t !== undefined) z[a] = t;
    }
    return Object.keys(b).length ? { bekleyen: b, bekleyenZaman: z } : { bekleyen: null, bekleyenZaman: null };
  }
  /* 409: sunucudaki güncel veriyi al, sunucu tarafı daha yeni olan bekleyenleri at. */
  function cakismaCoz(e) {
    const o = onbellek();
    const sunucu = e.veri || null;
    const b = Object.assign({}, o.bekleyen), bz = Object.assign({}, o.bekleyenZaman);
    for (const a of Object.keys(b)) {
      const yerel = typeof bz[a] === 'number' ? bz[a] : zamanAl(b, a);   // damgasız eski bekleyen
      if (zamanAl(sunucu, a) > yerel) { delete b[a]; delete bz[a]; }
    }
    const bos = !Object.keys(b).length;
    onbellegeYaz({
      kisisel: { veri: sunucu, surum: e.surum, guncelleme: e.guncelleme },
      bekleyen: bos ? null : b,
      bekleyenZaman: bos ? null : bz,
    });
  }

  // Başka bir sekmede / panelde çıkış yapılırsa bu sayfa da haber alsın.
  window.addEventListener('storage', e => {
    if (e.key === ANAHTAR_OTURUM && !e.newValue)
      window.dispatchEvent(new CustomEvent('aksi-oturum-kapandi', { detail: { mesaj: 'Oturum kapatıldı' } }));
  });

  window.hesap = hesap;
})();
