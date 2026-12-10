/* Aksi YouTube aracısı (ev bilgisayarı). YouTube canlı yayınını yt-dlp ile alır, ffmpeg ile yeniden kodlamadan
   fMP4 HLS'e çevirir; Canlı yayın sayfası Canvas, tanıma ve sesle açar. Cloudflare tüneli yayin.aksi.systems → 127.0.0.1:4431.
   Yalnız Aksi ana evinin oturumu kabul edilir (hesap servisi /ben). Yayın adresi tahmin edilemez, 45 sn izlenmezse kapanır.
   Başlatma: node yayin.js  (Windows açılışında yayin-baslat.vbs çalıştırır) */
'use strict';
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const { spawn, execFile } = require('child_process');

const PORT = 4431, KOK = path.join(os.tmpdir(), 'aksi-yayin'), BOS_SURE = 45000;
const HESAP = 'https://aksi-hesap.aksongur.workers.dev/ben';
const KAYNAKLAR = ['https://aksi.systems', 'https://taylanaksongur.github.io'];
const PAKET = path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Packages');
const DENEME = process.argv.includes('--deneme');   // yalnız bu bilgisayardan, tünelsiz istekte oturum sorulmaz
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

function bul(ad) {   // winget sürüm klasörü değişebilir: her açılışta ara
  const ara = (d, n) => { if (n > 4) return null; let l; try { l = fs.readdirSync(d, { withFileTypes: true }); } catch { return null; }
    for (const e of l) if (e.isFile() && e.name.toLowerCase() === ad) return path.join(d, e.name);
    for (const e of l) if (e.isDirectory()) { const r = ara(path.join(d, e.name), n + 1); if (r) return r; } return null; };
  return ara(PAKET, 0) || ad;
}
const YTDLP = bul('yt-dlp.exe'), FFMPEG = bul('ffmpeg.exe'), CLOUDFLARED = 'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe';

/* ---- oturum denetimi (10 dk önbellek) ---- */
const izinli = new Map(), red = new Map();
async function oturumGecerli(auth) {
  if (!/^Bearer [\w.-]{10,400}$/.test(auth || '')) return false;
  const oz = crypto.createHash('sha256').update(auth).digest('hex'), o = izinli.get(oz);
  if (o && o > Date.now()) return true;
  if ((red.get(oz) || 0) > Date.now()) return false;
  try { const r = await fetch(HESAP, { headers: { Authorization: auth }, signal: AbortSignal.timeout(8000) });
    if (r.ok) { izinli.set(oz, Date.now() + 150000); return true; }
    if (r.status === 401 || r.status === 403) { red.set(oz, Date.now() + 30000); return false; } } catch (e) { log('hesap servisine ulaşılamadı', e.message); }
  return false;
}

/* ---- YouTube adresi ---- */
function ytAdres(s) {
  let u; try { u = new URL(String(s).trim()); } catch { return /^[\w-]{11}$/.test(s) ? 'https://www.youtube.com/watch?v=' + s : null; }
  if (!/^(www\.|m\.)?(youtube\.com|youtu\.be)$/i.test(u.hostname)) return null;
  const id = u.hostname.toLowerCase().endsWith('youtu.be') ? u.pathname.slice(1, 12)
    : u.searchParams.get('v') || (u.pathname.match(/^\/(?:live|shorts|embed)\/([\w-]{11})/) || [])[1];
  if (id && /^[\w-]{11}$/.test(id)) return 'https://www.youtube.com/watch?v=' + id;
  if (/^\/@[\w.-]+\/live$/i.test(u.pathname)) return 'https://www.youtube.com' + u.pathname;   // kanalın canlı sayfası
  return null;
}

/* ---- yayın oturumları ---- */
const yayinlar = new Map();   // anahtar (yt adresi) → {jeton, dizin, ff, son, hazir}
const jetonla = new Map();    // jeton → yayın
function kapat(y, neden) {
  if (y.bitti) return; y.bitti = true; log('kapandı', y.adres, neden || '');
  try { y.ff && y.ff.kill(); } catch {} yayinlar.delete(y.adres); jetonla.delete(y.jeton);
  setTimeout(() => fs.rm(y.dizin, { recursive: true, force: true }, () => {}), 3000);
}
setInterval(() => { for (const y of yayinlar.values()) if (y.acik && Date.now() - y.son > BOS_SURE) kapat(y, 'izleyen yok'); }, 10000);

function adresleriAl(adres) {
  return new Promise((ok, red) => execFile(YTDLP, ['-g', '--no-warnings', '--no-playlist', '-f', 'bv*[height<=720][vcodec^=avc1]+ba/b[height<=720]/b', adres],
    { timeout: 40000, windowsHide: true }, (e, out, err) => {
      const l = String(out || '').split(/\r?\n/).filter(x => /^https:\/\//.test(x));
      if (e || !l.length) return red(new Error((String(err || '').match(/ERROR: (.*)/) || [])[1] || 'Yayın adresi alınamadı'));
      ok(l);
    }));
}

async function baslat(adres) {
  const y = { adres, jeton: crypto.randomBytes(18).toString('base64url'), son: Date.now(), bitti: false };
  y.dizin = path.join(KOK, y.jeton); fs.mkdirSync(y.dizin, { recursive: true });
  yayinlar.set(adres, y); jetonla.set(y.jeton, y);
  y.hazir = (async () => {
    const l = await adresleriAl(adres);
    if (y.bitti) throw new Error('Yayın kapandı');
    const g = [];
    for (const u of l) g.push('-reconnect', '1', '-reconnect_streamed', '1', '-live_start_index', '-2', '-i', u);
    const harita = l.length > 1 ? ['-map', '0:v:0', '-map', '1:a:0'] : ['-map', '0:v:0', '-map', '0:a:0?'];
    y.ff = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', ...g, ...harita, '-c', 'copy', '-bsf:a', 'aac_adtstoasc',
      '-f', 'hls', '-hls_time', '4', '-hls_list_size', '5', '-hls_segment_type', 'fmp4', '-hls_fmp4_init_filename', 'init.mp4',
      '-hls_flags', 'delete_segments+independent_segments+omit_endlist', '-hls_segment_filename', 'p%05d.m4s', 's.m3u8'],
      { windowsHide: true, cwd: y.dizin });   /* init.mp4 çalışma klasörüne yazılır */
    y.ff.stderr.on('data', d => log('ffmpeg', String(d).trim().slice(0, 300)));
    y.ff.on('exit', k => kapat(y, 'ffmpeg çıktı ' + k));
    const bas = Date.now();   // en az iki parça olunca hazır say
    while (Date.now() - bas < 30000) {
      if (y.bitti) throw new Error('Yayın açılamadı');
      try { if ((fs.readFileSync(path.join(y.dizin, 's.m3u8'), 'utf8').match(/\.m4s/g) || []).length >= 2) { y.acik = true; return; } } catch {}
      await new Promise(r => setTimeout(r, 500));
    }
    throw new Error('Yayın 30 sn içinde başlamadı');
  })();
  y.hazir.catch(e => kapat(y, e.message));
  log('açılıyor', adres);
  return y;
}

/* ---- HTTP ---- */
const TUR = { '.m3u8': 'application/vnd.apple.mpegurl', '.m4s': 'video/iso.segment', '.mp4': 'video/mp4' };
function gonder(res, kod, govde, bas) {
  res.writeHead(kod, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, bas));
  res.end(typeof govde === 'string' || Buffer.isBuffer(govde) ? govde : JSON.stringify(govde));
}
http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'), origin = req.headers.origin;
  const cors = KAYNAKLAR.includes(origin) ? { 'Access-Control-Allow-Origin': origin, 'Vary': 'Origin', 'Access-Control-Allow-Headers': 'Authorization', 'Access-Control-Allow-Methods': 'GET' } : {};
  try {
    if (u.pathname === '/ac') {
      if (req.method === 'OPTIONS') return gonder(res, 204, '', cors);
      const yerelDeneme = DENEME && !req.headers['cf-connecting-ip'] && /^(::ffff:)?127\.0\.0\.1$|^::1$/.test(req.socket.remoteAddress);
      if (!yerelDeneme && !await oturumGecerli(req.headers.authorization)) return gonder(res, 401, { hata: 'Aksi oturumu gerekli' }, cors);
      const adres = ytAdres(u.searchParams.get('u') || '');
      if (!adres) return gonder(res, 400, { hata: 'YouTube adresi değil' }, cors);
      if (!yayinlar.has(adres) && yayinlar.size >= 3) return gonder(res, 429, { hata: 'Aynı anda en çok 3 yayın açılabilir' }, cors);
      const y = yayinlar.get(adres) || await baslat(adres);
      y.son = Date.now();
      try { await y.hazir; } catch (e) { return gonder(res, 502, { hata: e.message }, cors); }
      return gonder(res, 200, { url: '/s/' + y.jeton + '/s.m3u8' }, cors);
    }
    const m = u.pathname.match(/^\/s\/([\w-]{24})\/((?:s\.m3u8)|(?:init\.mp4)|(?:p\d{5}\.m4s))$/);
    if (m && req.method === 'GET') {
      const y = jetonla.get(m[1]); if (!y) return gonder(res, 404, { hata: 'Yayın kapandı' }, { 'Access-Control-Allow-Origin': '*' });
      y.son = Date.now();
      return fs.readFile(path.join(y.dizin, m[2]), (e, b) => e ? gonder(res, 404, { hata: 'yok' }, { 'Access-Control-Allow-Origin': '*' })
        : gonder(res, 200, b, { 'Content-Type': TUR[path.extname(m[2])], 'Access-Control-Allow-Origin': '*', 'Cache-Control': m[2].endsWith('.m3u8') ? 'no-store' : 'max-age=60' }));
    }
    if (u.pathname === '/durum') return gonder(res, 200, { tamam: true, yayin: yayinlar.size }, cors);
    gonder(res, 404, { hata: 'yok' });
  } catch (e) { log('hata', e.message); gonder(res, 500, { hata: 'Sunucu hatası' }, cors); }
}).listen(PORT, '127.0.0.1', () => log('dinliyor', PORT, YTDLP, FFMPEG));

/* ---- Cloudflare tüneli (kullanıcı oturumunda; mevcut ev.aksi.systems hizmetine dokunmaz) ---- */
const TUNEL = path.join(__dirname, 'tunel.yml');
if (fs.existsSync(TUNEL) && !process.argv.includes('--tunelsiz')) {
  /* cloudflared kendini güncellerken dosya kısa süre yok olabilir: hata da kapanış gibi sayılır, 10 sn sonra yeniden denenir */
  const ac = () => { let bitti = false; const tekrar = (n) => { if (bitti) return; bitti = true; log('tünel kapandı', n, '— 10 sn sonra yeniden'); setTimeout(ac, 10000); };
    const t = spawn(CLOUDFLARED, ['tunnel', '--no-autoupdate', '--config', TUNEL, 'run'], { windowsHide: true });
    t.on('error', e => tekrar(e.code || e.message)); t.on('exit', k => tekrar(k)); };
  ac();
}
fs.rmSync(KOK, { recursive: true, force: true });
/* beklenmeyen bir hata aracıyı düşürmesin: kaydet ve devam et */
process.on('uncaughtException', e => log('beklenmeyen hata', e && e.message));
process.on('unhandledRejection', e => log('beklenmeyen hata', e && e.message));
/* YouTube değiştikçe yt-dlp güncellenmeli: her açılışta sessizce güncelle */
execFile('winget', ['upgrade', '--id', 'yt-dlp.yt-dlp', '-e', '--silent', '--accept-source-agreements', '--accept-package-agreements', '--disable-interactivity'], { windowsHide: true, timeout: 300000 }, () => {});
