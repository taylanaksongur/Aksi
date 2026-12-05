import { Miniflare } from 'miniflare';
const mf = new Miniflare({ modules:true, scriptPath: process.argv[2], compatibilityDate:'2026-01-01', durableObjects:{HESAP:{className:'HesapDeposu',useSQLite:true}} });
let n=0,h=0;
async function q(m,yol,b,t){const r=await mf.dispatchFetch('http://x'+yol,{method:m,headers:{...(t&&{Authorization:'Bearer '+t}),'X-Grup':'aksi'},body:b&&JSON.stringify(b)});return [r.status,await r.json()];}
function bekle(ad,r,s){n++; if(r[0]!==s){h++;console.log('HATA',ad,r)} return r[1];}
const A=bekle('ana kurulum',await q('POST','/kurulum',{ad:'T',kullanici:'taylan',sifre:'sifre12345'}),201).token;
const g=bekle('grup ac',await q('POST','/gruplar',{},A),201);
bekle('davetsiz',await q('POST','/kurulum',{grup:g.grup,ad:'B',kullanici:'bora',sifre:'baska12345'}),403);
const B=bekle('davetli',await q('POST','/kurulum',{grup:g.grup,davet:g.davet,ad:'B',kullanici:'bora',sifre:'baska12345'}),201).token;
bekle('uydurma grup',await q('POST','/kurulum',{grup:'deadbeef',ad:'X',kullanici:'xxx',sifre:'baska12345'}),401);
bekle('uydurma onek',await q('GET','/ben',null,'deadbeef.'+'a'.repeat(40)),401);
bekle('B giris',await q('POST','/giris',{kullanici:'bora',sifre:'baska12345'}),200);
bekle('B sifresi anada gecmez',await q('POST','/giris',{kullanici:'taylan',sifre:'baska12345'}),401);
bekle('A ortak yaz',await q('PUT','/ayarlar/ortak/ev',{veri:{gizli:1}},A),200);
const o=bekle('B ortak oku',await q('GET','/ayarlar/ortak/ev',null,B),200); n++; if(o.veri!==null){h++;console.log('SIZINTI',o)}
bekle('B grup acamaz',await q('POST','/gruplar',{},B),403);
bekle('B eski denetleyicide red',await q('GET','/ben',null,B),403);
bekle('B kendi koprusunde',await q('GET','/ben?grup='+g.grup,null,B),200);
bekle('A, B koprusunde red',await q('GET','/ben?grup='+g.grup,null,A),403);
bekle('A eski yol',await q('GET','/ben',null,A),200);
bekle('onek degistirme',await q('GET','/ben',null,B.split('.')[1]),401);
const k={ad:'ihost',url:'https://a.example.com',anahtar:'k'.repeat(20)};
bekle('A kopru',await q('POST','/kopru/kayit',k),200);
bekle('B kopru A yi gormez',await q('GET','/kopru/ihost/adres',null,B),404);
bekle('B kopru izinsiz',await q('POST','/kopru/kayit',{...k,grup:g.grup}),403);
const i=bekle('izin',await q('POST','/kopru-izni',{ad:'ihost'},B),201);
bekle('B kopru izinli',await q('POST','/kopru/kayit',{...k,url:'https://b.example.com',grup:g.grup,izin:i.izin}),200);
const a=bekle('A adres',await q('GET','/kopru/ihost/adres',null,A),200); n++; if(a.url!==k.url){h++;console.log('karisti',a)}

bekle('ayni ad ana ile cakisir',await q('POST','/kurulum',{grup:g.grup,ad:'x',kullanici:'taylan',sifre:'baska12345'}),409);
const g2=bekle('grup2',await q('POST','/gruplar',{},A),201);
bekle('ana adi alinmis',await q('POST','/kurulum',{grup:g2.grup,davet:g2.davet,ad:'C',kullanici:'taylan',sifre:'baska12345'}),409);
const C=bekle('C kurulum',await q('POST','/kurulum',{grup:g2.grup,davet:g2.davet,ad:'C',kullanici:'ali',sifre:'baska12345'}),201).token;
bekle('C @siz giris',await q('POST','/giris',{kullanici:'ali',sifre:'baska12345'}),200);
bekle('C plan yaz',await q('PUT','/ayarlar/ortak/plan',{veri:{katlar:[]}},C),200);
const pa=bekle('A plan bos',await q('GET','/ayarlar/ortak/plan',null,A),200); n++; if(pa.veri!==null){h++;console.log('plan sizdi')}
bekle('C ali2 ekle',await q('POST','/kullanicilar',{ad:'E',kullanici:'ayse',sifre:'baska12345',rol:'aile',alanlar:['ev']},C),201);
bekle('A ayse alamaz',await q('POST','/kullanicilar',{ad:'E',kullanici:'ayse',sifre:'baska12345',rol:'aile',alanlar:['ev']},A),409);
bekle('ayse giris',await q('POST','/giris',{kullanici:'ayse',sifre:'baska12345'}),200);
console.log(`${n-h}/${n} gecti`); await mf.dispose();
