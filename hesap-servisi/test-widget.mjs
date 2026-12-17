// Widget eşleştirme testi: node test-widget.mjs worker.js (miniflare; köprü sahte, gerçek cihaza komut gitmez)
import { Miniflare, Response } from 'miniflare';
const giden = [];
const CIHAZ = [{ id: 'a:1', ad: 'Salon · 1', tur: 'switch', acik: true, cevrimici: true }, { id: 'a:2', ad: 'Salon · 2', tur: 'switch', acik: false, cevrimici: true },
  { id: 'lg:tv', ad: 'TV', tur: 'tv', acik: true, ses: 12, sessiz: false }, { id: 'dt:stb', ad: 'Digiturk', tur: 'tv', acik: null }, { id: 'cosa:1', ad: 'Termostat', tur: 'thermostat', acik: true },
  { id: 'merossh:x:1', ad: 'Sintine', tur: 'waterLeakDetector', hub: 'Tekne hub', alarmTur: 'su', alarm: false, cevrimici: true, acik: null },
  { id: 'merossh:y:1', ad: 'Mutfak duman', tur: 'smokeDetector', hub: 'Ev hub', alarmTur: 'duman', alarm: true, cevrimici: true, acik: null }];
let kopruAcik = true;
const mf = new Miniflare({ modules: true, scriptPath: process.argv[2], compatibilityDate: '2026-01-01', durableObjects: { HESAP: { className: 'HesapDeposu', useSQLite: true } },
  outboundService: async r => { giden.push([r.method, new URL(r.url).pathname]); if (!kopruAcik) return new Response('{}', { status: 502 });
    return new Response(JSON.stringify(r.url.endsWith('/cihazlar') ? { cihazlar: CIHAZ } : { ok: true }), { headers: { 'Content-Type': 'application/json' } }); } });
let n = 0, h = 0;
async function q(m, yol, b, t, ip = '1.1.1.1') { const r = await mf.dispatchFetch('http://x' + yol, { method: m, headers: { ...(t && { Authorization: 'Bearer ' + t }), 'CF-Connecting-IP': ip }, body: b && JSON.stringify(b) }); return [r.status, await r.json()]; }
function bekle(ad, r, s) { n++; if (r[0] !== s) { h++; console.log('HATA', ad, r); } return r[1]; }
function dogru(ad, x) { n++; if (!x) { h++; console.log('HATA', ad); } }
const A = bekle('kurulum', await q('POST', '/kurulum', { ad: 'T', kullanici: 'taylan', sifre: 'sifre12345' }), 201).token;
bekle('kopru', await q('POST', '/kopru/kayit', { ad: 'ihost', url: 'https://a.example.com', anahtar: 'k'.repeat(20) }), 200);
bekle('aksesuar', await q('PUT', '/ayarlar/ortak/ev', { veri: { ayarlar: { 'aksongur-aksesuarlar': { zaman: 1, deger: JSON.stringify({ q: { name: 'Avize', kind: 'pendant', room: 'yatak', floor: 2, extId: 'a:1' } }) } } } }, A), 200);
bekle('aile ekle', await q('POST', '/kullanicilar', { ad: 'B', kullanici: 'bora', sifre: 'baska12345', rol: 'aile', alanlar: ['ev'] }, A), 201);
const B = bekle('aile giris', await q('POST', '/giris', { kullanici: 'bora', sifre: 'baska12345' }), 200).token;
dogru('eski durum ayni', JSON.stringify((await q('GET', '/durum'))[1]) === '{"kurulu":true}');
dogru('belirtecsiz', (await q('GET', '/durum?widget=ev'))[1].bagli === false);
const W = bekle('kod', await q('POST', '/widget/kod', { ad: 'Ev' }), 201), w = W.belirtec;
dogru('kod bicimi', /^[A-Z2-9]{6}$/.test(W.kod));
dogru('onaysiz bekler', (await q('GET', '/durum?widget=ev', null, w))[1].bekliyor === true);
bekle('onaysiz komut', await q('POST', '/kopru/ihost/cihaz/a:1', { acik: false }, w), 401);
bekle('aile onaylayamaz', await q('POST', '/widgetlar/onay', { kod: W.kod }, B), 403);
bekle('widget kendini onaylayamaz', await q('POST', '/widgetlar/onay', { kod: W.kod }, w), 401);
bekle('yanlis kod', await q('POST', '/widgetlar/onay', { kod: 'AAAAAA' }, A), 404);
bekle('onay', await q('POST', '/widgetlar/onay', { kod: W.kod.toLowerCase() }, A), 200);
bekle('kod tek kullanimlik', await q('POST', '/widgetlar/onay', { kod: W.kod }, A), 404);
const d = bekle('durum', await q('GET', '/durum?widget=ev', null, w), 200);
dogru('icerik', d.kopru && d.cihazlar.length === 4 && d.cihazlar[0].ad === 'Avize' && d.cihazlar[0].oda === 'Yatak odası' && d.cihazlar[0].kat === 2 && d.cihazlar[0].tur === 'isik' && d.tekne.length === 1 && d.uyari[0] === 'Mutfak duman' && !d.cihazlar.some(c => c.id.startsWith('cosa')));
bekle('komut', await q('POST', '/kopru/ihost/cihaz/a:1', { acik: false }, w), 200);
dogru('komut koprude', giden.at(-1).join() === 'POST,/cihaz/a:1');
const ben = bekle('ben', await q('GET', '/ben', null, w), 200); dogru('rol kisitli', ben.kullanici.rol === 'aile');
for (const [m, y] of [['GET', '/kullanicilar'], ['GET', '/ayarlar/ortak/ev'], ['PUT', '/ayarlar/ortak/ev'], ['GET', '/ayarlar/kisisel'], ['POST', '/sifre'], ['GET', '/widgetlar'], ['POST', '/kopru/ihost/lg/giris'], ['POST', '/kopru/ihost/yeniden-baslat'],
  ['GET', '/kopru/ihost/adres'], ['DELETE', '/kopru/ihost'], ['GET', '/kopru/kamera/live'], ['POST', '/gruplar'], ['GET', '/gizli/imou'], ['POST', '/kopru/ihost/cihaz/a/../../eslestir']]) {
  const r = await q(m, y, m === 'GET' ? null : {}, w); dogru('yasak ' + m + ' ' + y + ' → ' + r[0], r[0] === 403); }
kopruAcik = false; dogru('kopru kapali', (await q('GET', '/durum?widget=ev', null, w))[1].kopru === false); kopruAcik = true;
const l = bekle('liste', await q('GET', '/widgetlar', null, A), 200).widgetlar; dogru('1 widget', l.length === 1 && !JSON.stringify(l).includes(w));
bekle('kaldir', await q('DELETE', '/widgetlar/' + l[0].id, null, A), 200);
dogru('kaldirilan kopar', (await q('GET', '/durum?widget=ev', null, w))[1].bagli === false);
const W2 = bekle('kod2', await q('POST', '/widget/kod', { ad: 'Tekne' }), 201); bekle('onay2', await q('POST', '/widgetlar/onay', { kod: W2.kod }, A), 200);
bekle('sifre degis', await q('POST', '/sifre', { eski: 'sifre12345', yeni: 'sifre123456' }, A), 200);
dogru('sifre degisince widget kopar', (await q('GET', '/durum?widget=tekne', null, W2.belirtec))[1].bagli === false);
let son; for (let i = 0; i < 12; i++) son = await q('POST', '/widget/kod', { ad: 'Ev' }, null, '9.9.9.9'); bekle('hiz siniri', son, 429);
console.log(`${n - h}/${n} gecti`); await mf.dispose();
