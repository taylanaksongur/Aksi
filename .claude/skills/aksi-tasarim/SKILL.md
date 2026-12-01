---
name: aksi-tasarim
description: Aksi, akilli-ev ve Tekne-panel sayfaları için puanlı tasarım ve kalite incelemesi. "critique" (UX eleştirisi), "audit" (erişilebilirlik, performans, ekran uyumu denetimi), "polish" (son rötuş) ve "adapt" (telefon/tablet uyumu) istendiğinde ya da ergonomi değerlendirici bir güncellemeyi incelerken kullan.
---

# Aksi tasarım incelemesi

impeccable (pbakaus/impeccable, Apache-2.0) yönteminin Aksi'ye uyarlanmış, **yalnız metin** hâli. impeccable'ın program indiren başlatıcısı (`scripts/impeccable`), dosya düzenleyince kendiliğinden çalışan kancaları (hooks) ve `.impeccable/` kayıt klasörü **bilerek alınmadı**. Başvuru dosyaları özgün metindir; aşağıdaki çeviri kuralına göre oku.

## Komutlar

| Komut | Ne yapar | Oku |
|---|---|---|
| critique `<sayfa>` | Puanlı UX eleştirisi (Nielsen sezgiselleri, bilişsel yük, persona testleri) | `reference/critique.md`, `reference/critique-rubric.md` |
| audit `<sayfa>` | Teknik kalite: erişilebilirlik, performans, tema, ekran uyumu, kötü kalıplar; P0–P3 | `reference/audit.md`, `reference/ux-kurallari.md` |
| polish `<sayfa>` | Yayın öncesi son rötuş listesi | `reference/polish.md`, `reference/craft-floor.md` |
| adapt `<sayfa>` | Telefon dikey/yatay, tablet dikey/yatay uyumu | `reference/adapt.md` |

`<sayfa>`: `index.html` (Aksi ana ekranı), `cihaz-ekle.html`, ya da diğer depolarda `akilli-ev/index.html`, `Tekne-panel/index.html`.

## Başvuru dosyalarını çevirme kuralı

Başvuru dosyaları impeccable'ın kendi aracını varsayar. Aksi'de:
- `{{scripts_path}}/impeccable detect`, `shot`, `live-server`, `critique-storage`, `audit-storage`, `context` → **çalıştırma**. Yerine `scripts/ekran.py` ile ekran görüntüsü al ve kodu kendin oku. "Assessment B" (dedektör) adımı = ekran görüntüleri + `reference/ux-kurallari.md` taraması.
- `.impeccable/…` dosyalarına yazma; rapor sohbette verilir. Reddedilen öneriler `degerlendirme-gecmisi.md`'ye yazılır (CLAUDE.md güncelleme akışı 6. adım).
- `{{available_commands}}` = critique, audit, polish, adapt. `{{command_prefix}}` boş.
- PRODUCT.md / DESIGN.md yerine CLAUDE.md'deki **Ortak kurallar** (renkler, yazı tipleri, cihazlar) ürün ve tasarım bağlamıdır.
- Alt ajan (Task) çağırma zorunluluğu yok; kota için tek bağlamda çalış, raporun başına "⚠️ DEGRADED" yazma.

## Aksi'ye özel ölçütler (her komutta)

- Cihazlar: iPhone (390×844 dikey, 844×390 yatay), tablet (820×1180 dikey, 1180×820 yatay), tam ekran ana ekran uygulaması. Tablet evde ve teknede sabit ekran olarak uzaktan okunur.
- En az 44 px dokunma alanı, 16 px kenar boşluğu, `env(safe-area-inset-*)`, yatay kaydırma yok.
- Renk ve yazı yalnız CLAUDE.md tokenları; yeni renk önermeden önce mevcutla çöz.
- **‹ Aksi** geri düğmesi her panelde kalır.
- Canlı sistem: denemeler gerçek ışıkları açıp kapatmaz; `scripts/ekran.py` sahte köprü/hesap verisiyle çalışır.
- Arayüz dili Türkçe, cümle düzeni; büyük harf ve harf aralıklı etiket kullanma.

## Ekran görüntüsü

```bash
python3 .claude/skills/aksi-tasarim/scripts/ekran.py <depo-kökü> <sayfa> [çıktı-klasörü]
# ör. python3 .claude/skills/aksi-tasarim/scripts/ekran.py . index.html /tmp/ekran
```
Dört boyutta (telefon dikey/yatay, tablet dikey/yatay) görüntü alır; sahte yönetici oturumu ve örnek ev cihazlarıyla açar. Görüntüleri Read ile incele.

## Rapor biçimi (CLAUDE.md akışıyla uyumlu)

1. Bir satır genel puan (critique: /40 Nielsen toplamı; audit: /20).
2. Numaralı öneri tablosu: **No | Öncelik (P0–P3) | Öneri | Hangi komut**. Kısa, Türkçe, her satır tek iş.
3. Hiçbir öneri onaysız uygulanmaz; Taylan onayladığı numaraları söyler.
4. Son satır: hangi numaraları yapalım sorusu.
