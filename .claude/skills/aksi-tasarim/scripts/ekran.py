"""Aksi sayfalarının ekran görüntüsü: sahte yönetici oturumu ve sahte ev köprüsüyle, 4 boyutta.
Kullanım: python3 ekran.py <depo-kökü> <sayfa> [çıktı-klasörü]
Gerçek hesap servisine ya da iHost'a istek gitmez (workers.dev istekleri yakalanır). Playwright gerekir:
  pip install playwright --break-system-packages && python3 -m playwright install chromium"""
import asyncio, json, os, sys, threading, http.server, functools
from playwright.async_api import async_playwright

KOK = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else '.')
SAYFA = sys.argv[2] if len(sys.argv) > 2 else 'index.html'
CIKTI = sys.argv[3] if len(sys.argv) > 3 else '/tmp/aksi-ekran'
BOYUT = [('telefon-dikey', 390, 844), ('telefon-yatay', 844, 390), ('tablet-dikey', 820, 1180), ('tablet-yatay', 1180, 820)]

CIHAZ = {"cihazlar": [
    {"id": "SN1:1", "ad": "Salon", "tur": "switch", "cevrimici": True, "acik": True},
    {"id": "SN1:2", "ad": "Mutfak", "tur": "switch", "cevrimici": True, "acik": False},
    {"id": "SN2:1", "ad": "Çocuk odası", "tur": "switch", "cevrimici": True, "acik": True},
    {"id": "SN9", "ad": "Hareket sensörü", "tur": "motion", "cevrimici": True, "hareket": False}],
    "lg": {"ip": None, "bagli": False}, "cosa": {"bagli": False, "cihaz": 0}, "meross": {"bagli": False, "cihaz": 0}}
KULLANICI = {"ad": "Taylan", "kullanici": "taylan", "rol": "yonetici", "alanlar": ["ev", "tekne"]}

async def yol(r):
    u = r.request.url
    if 'workers.dev' not in u:
        return await r.continue_()
    if '/kopru/ihost/cihazlar' in u: return await r.fulfill(json=CIHAZ)
    if '/ben' in u: return await r.fulfill(json={"kullanici": KULLANICI})
    if '/ayarlar/ortak/' in u: return await r.fulfill(json={"veri": None, "surum": 0})
    return await r.fulfill(json={})

def sunucu():
    class Sessiz(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a): pass
    h = functools.partial(Sessiz, directory=KOK)
    s = http.server.ThreadingHTTPServer(('127.0.0.1', 0), h)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return s

async def main():
    os.makedirs(CIKTI, exist_ok=True)
    s = sunucu(); adres = f'http://127.0.0.1:{s.server_address[1]}/{SAYFA}'
    async with async_playwright() as p:
        b = await p.chromium.launch()
        for ad, w, h in BOYUT:
            ctx = await b.new_context(viewport={'width': w, 'height': h}, device_scale_factor=2, has_touch=True)
            await ctx.route('**/*', yol)
            await ctx.add_init_script(f"localStorage.setItem('aksi-oturum','x'.repeat(30));"
                                      f"localStorage.setItem('aksi-hesap',JSON.stringify({{kullanici:{json.dumps(KULLANICI)}}}));")
            pg = await ctx.new_page(); hatalar = []
            pg.on('pageerror', lambda e: hatalar.append(str(e)))
            await pg.goto(adres); await pg.wait_for_timeout(1800)
            yol_ = os.path.join(CIKTI, f'{ad}.png')
            await pg.screenshot(path=yol_, full_page=True)
            print(yol_, ('HATA: ' + ' | '.join(hatalar)) if hatalar else '')
            await ctx.close()
        await b.close()
    s.shutdown()

asyncio.run(main())
