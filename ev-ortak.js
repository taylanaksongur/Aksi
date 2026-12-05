/* Sihirbazla kurulan evler için ortak kod: hesap istekleri, plan çizimi.
   kurulum.html ve ev-plan.html kullanır. Taylan'ın kendi paneli (akilli-ev) bunu kullanmaz. */
(function () {
  'use strict';
  // Sunucu ve oturum anahtarı hesap.js'ten (önce o yüklenir): ana ekran, paneller ve sihirbaz aynı girişi paylaşır.
  const SUNUCU = window.hesap.SUNUCU, OTURUM = window.hesap.oturumAnahtari;
  // Kamera servisi: oturum belirteci gönderildiği için yalnız Taylan'ın Worker'ları ya da yerel deneme kabul edilir.
  const KAMERA = (k => /^(https:\/\/[a-z0-9-]+\.aksongur\.workers\.dev|http:\/\/(127\.0\.0\.1|localhost)(:\d{2,5})?)$/.test(k || '') ? k : 'https://imou-kamera.aksongur.workers.dev')(new URLSearchParams(location.search).get('kamera'));
  const ls = { al: k => { try { return localStorage.getItem(k); } catch { return null; } },
    koy: (k, v) => { try { localStorage.setItem(k, v); } catch { } }, sil: k => { try { localStorage.removeItem(k); } catch { } } };

  async function istek(m, yol, govde) {
    const h = {}; const t = ls.al(OTURUM);
    if (t) h.Authorization = 'Bearer ' + t;
    if (govde !== undefined) h['Content-Type'] = 'application/json';
    let r;
    try { r = await fetch(SUNUCU + yol, { method: m, headers: h, body: govde === undefined ? undefined : JSON.stringify(govde), cache: 'no-store', signal: AbortSignal.timeout(12000) }); }
    catch { throw Object.assign(new Error('Sunucuya ulaşılamadı'), { ag: true }); }
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 && t && !/^\/(giris|kurulum)$/.test(yol)) { ls.sil(OTURUM); dispatchEvent(new Event('aksi-cikis')); }
    if (!r.ok) throw Object.assign(new Error(j.hata || 'Hata ' + r.status), { durum: r.status, ek: j });
    return j;
  }
  async function kamera(yol) {
    const r = await fetch(KAMERA + yol, { headers: { Authorization: 'Bearer ' + ls.al(OTURUM) }, cache: 'no-store' });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || 'Kamera servisi hata verdi'), { durum: r.status });
    return j;
  }
  const oturumAc = j => { ls.koy(OTURUM, j.token); window.hesap.ben().catch(() => {}); return j.kullanici; };

  // Plan: { katlar:[{ad, odalar:[{ad,x,y,w,h}]}], cihazlar:{id:{kat,x,y,ad?}}, tekne:{ad,liman,lat,lon} }
  // Koordinatlar ızgara hücresi (G x H).
  const G = 24, H = 16;
  const bosPlan = () => ({ katlar: [{ ad: 'Zemin kat', odalar: [] }], cihazlar: {}, tekne: {} });
  const isik = c => /light|switch|plug|outlet/i.test(c.tur || '') || typeof c.acik === 'boolean';
  const simge = c => /light/i.test(c.tur) ? '💡' : /plug|outlet/i.test(c.tur) ? '🔌' : /switch/i.test(c.tur) ? '🔘'
    : /curtain/i.test(c.tur) ? '🪟' : /sensor|motion|presence/i.test(c.tur) || c.hareket !== null && c.hareket !== undefined ? '👁'
    : /thermo|temperature/i.test(c.tur) || c.sicaklik != null ? '🌡' : /tv|lg:|dt:/i.test(c.tur + c.id) ? '📺' : '⚙️';
  const odaBul = (kat, x, y) => (kat.odalar || []).find(o => x >= o.x && x <= o.x + o.w && y >= o.y && y <= o.y + o.h);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* SVG plan. secenek: {cihazlar:[...], yerler, katNo, cizgiler:true, secili} */
  function planSvg(kat, s = {}) {
    const acikOdalar = new Set();
    for (const [id, y] of Object.entries(s.yerler || {})) {
      if (y.kat !== s.katNo) continue;
      const c = (s.cihazlar || []).find(c => c.id === id);
      const o = odaBul(kat, y.x, y.y);
      if (c && c.acik && /light/i.test(c.tur || 'light') && o) acikOdalar.add(o);
    }
    // Panelde (ızgara yokken) görünüm odaların kapladığı alana kırpılır
    let vb = `0 0 ${G} ${H}`, oran = '';
    const od = kat.odalar || [];
    if (!s.cizgiler && od.length) {
      const x0 = Math.min(...od.map(o => o.x)) - .5, y0 = Math.min(...od.map(o => o.y)) - .5;
      const x1 = Math.max(...od.map(o => o.x + o.w)) + .5, y1 = Math.max(...od.map(o => o.y + o.h)) + .5;
      vb = `${x0} ${y0} ${x1 - x0} ${y1 - y0}`; oran = ` style="aspect-ratio:${(x1 - x0).toFixed(2)}/${(y1 - y0).toFixed(2)}"`;
    }
    let svg = `<svg viewBox="${vb}" class="plan"${oran} preserveAspectRatio="xMidYMid meet">`;
    if (s.cizgiler) for (let x = 0; x <= G; x++) for (let y = 0; y <= H; y++) svg += `<circle cx="${x}" cy="${y}" r=".05" class="nokta"/>`;
    (kat.odalar || []).forEach((o, i) => {
      svg += `<g class="oda${acikOdalar.has(o) ? ' yanik' : ''}${s.secili === i ? ' secili' : ''}" data-oda="${i}">`
        + `<rect x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}" rx=".25"/>`
        + `<text x="${o.x + .35}" y="${o.y + .8}">${esc(o.ad)}</text></g>`;
    });
    for (const [id, y] of Object.entries(s.yerler || {})) {
      if (y.kat !== s.katNo) continue;
      const c = (s.cihazlar || []).find(c => c.id === id) || { id, ad: y.ad, tur: '' };
      svg += `<g class="cihaz${c.acik ? ' acik' : ''}${c.cevrimici === false ? ' kopuk' : ''}" data-cihaz="${esc(id)}">`
        + `<circle cx="${y.x}" cy="${y.y}" r=".62"/><text x="${y.x}" y="${y.y + .22}" text-anchor="middle">${simge(c)}</text></g>`;
    }
    return svg + '</svg>';
  }
  /* SVG koordinatına çevir (ızgaraya yuvarlamadan) */
  function svgNokta(svg, e) {
    const p = svg.createSVGPoint(); p.x = e.clientX; p.y = e.clientY;
    const m = p.matrixTransform(svg.getScreenCTM().inverse());
    return { x: Math.max(0, Math.min(G, m.x)), y: Math.max(0, Math.min(H, m.y)) };
  }

  window.aksiEv = { SUNUCU, OTURUM, KAMERA, kamera, istek, oturumAc, oturumVar: () => !!ls.al(OTURUM), cikis: () => { istek('POST', '/cikis').catch(() => {}); ls.sil(OTURUM); },
    G, H, bosPlan, planSvg, svgNokta, odaBul, simge, isik, esc };
})();
