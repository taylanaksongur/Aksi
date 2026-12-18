// App Store Connect API ile adı verilen profili indirir (base64 .mobileprovision -> dosya).
// Kullanım: node asc-profil.mjs "Snowbud TF" cikis.mobileprovision   (ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY ortamda)
import crypto from 'node:crypto';
import fs from 'node:fs';
const [ad, cikis] = process.argv.slice(2);
const { ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY } = process.env;
if (!ASC_KEY_ID || !ASC_ISSUER_ID || !ASC_KEY) { console.error('ASC gizlileri yok'); process.exit(2); }
const b64u = (b) => Buffer.from(b).toString('base64url');
const simdi = Math.floor(Date.now() / 1000);
const govde = b64u(JSON.stringify({ alg: 'ES256', kid: ASC_KEY_ID, typ: 'JWT' })) + '.' + b64u(JSON.stringify({ iss: ASC_ISSUER_ID, iat: simdi, exp: simdi + 1200, aud: 'appstoreconnect-v1' }));
const imza = crypto.sign('sha256', Buffer.from(govde), { key: ASC_KEY, dsaEncoding: 'ieee-p1363' });
const jwt = govde + '.' + b64u(imza);
const url = 'https://api.appstoreconnect.apple.com/v1/profiles?filter[name]=' + encodeURIComponent(ad) + '&filter[profileState]=ACTIVE&limit=5';
const c = await fetch(url, { headers: { Authorization: 'Bearer ' + jwt } });
if (!c.ok) { console.error('ASC', c.status, (await c.text()).slice(0, 300)); process.exit(1); }
const v = await c.json();
const p = (v.data || []).sort((a, b) => String(b.attributes.expirationDate).localeCompare(String(a.attributes.expirationDate)))[0];
if (!p) { console.error('Profil bulunamadı:', ad); process.exit(1); }
fs.writeFileSync(cikis, Buffer.from(p.attributes.profileContent, 'base64'));
console.log('Profil indirildi:', ad, p.attributes.expirationDate);
