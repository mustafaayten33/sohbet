// Sohbet sunucusu — hesap (kayıt + e-posta doğrulama + giriş), gerçek zamanlı
// mesajlaşma (WebSocket) ve yönetim paneli API'si. Grup odaları herkese açık
// yayınlanır; birebir (DM) mesajlar yalnızca iki tarafa gider. Veriler JSON'da tutulur.
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const eposta = require('./eposta');

const PORT = process.env.PORT || 8080;
const GENEL = path.join(__dirname, '..', 'public');
const VERI = path.join(__dirname, 'veri');
const DOSYA = path.join(VERI, 'veri.json');

const GECMIS_SINIR = 200;
const VARSAYILAN_ODALAR = ['Genel', 'Sohbet', 'Teknoloji', 'Oyun'];
const KOD_SURE = 15 * 60 * 1000;          // doğrulama kodu geçerlilik süresi
const TOKEN_SURE = 7 * 24 * 60 * 60 * 1000;

// Yönetici e-postası: bu adresle doğrulanan hesap "yönetici" olur ve panele erişir.
let YONETICI_EPOSTA = '9293054@gmail.com';
try { const y = JSON.parse(fs.readFileSync(path.join(VERI, 'yonetici.json'), 'utf8')); if (y.eposta) YONETICI_EPOSTA = y.eposta; } catch (e) {}

// ---------------------------------------------------------------- durum
let veri = { kullanicilar: {}, odalar: {}, mesajlar: {} };
const cevrimici = new Map();     // ad(küçük) -> ws
const oturumlar = new Map();     // token -> { ad, rol, bitis }
let kirli = false;

// ---------------------------------------------------------------- şifreleme (at-rest)
// Tüm veri dosyası (mesajlar dahil) diskte AES-256-GCM ile şifreli tutulur.
const ANAHTAR_DOSYA = path.join(VERI, 'anahtar.json');
const SIFRE_ONEK = 'SOHBET-SIFRELI-v1:';
function anahtarAl() {
  try { const a = JSON.parse(fs.readFileSync(ANAHTAR_DOSYA, 'utf8')); if (a && a.anahtar) return Buffer.from(a.anahtar, 'hex'); } catch (e) {}
  const yeni = crypto.randomBytes(32);
  try { fs.mkdirSync(VERI, { recursive: true }); fs.writeFileSync(ANAHTAR_DOSYA, JSON.stringify({ anahtar: yeni.toString('hex') }), 'utf8'); } catch (e) {}
  return yeni;
}
const SIFRE_ANAHTAR = anahtarAl();
function sifrele(duz) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', SIFRE_ANAHTAR, iv);
  const ct = Buffer.concat([c.update(duz, 'utf8'), c.final()]);
  return SIFRE_ONEK + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
}
function coz(ham) {
  if (!ham || !ham.startsWith(SIFRE_ONEK)) return ham; // eski düz metin veri → olduğu gibi
  const b = Buffer.from(ham.slice(SIFRE_ONEK.length), 'base64');
  const iv = b.slice(0, 12), tag = b.slice(12, 28), ct = b.slice(28);
  const d = crypto.createDecipheriv('aes-256-gcm', SIFRE_ANAHTAR, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(ct), d.final()]).toString('utf8');
}

// ---------------------------------------------------------------- kalıcılık
function yukle() {
  try {
    const d = JSON.parse(coz(fs.readFileSync(DOSYA, 'utf8')));
    veri = { kullanicilar: d.kullanicilar || {}, odalar: d.odalar || {}, mesajlar: d.mesajlar || {} };
  } catch (e) { veri = { kullanicilar: {}, odalar: {}, mesajlar: {} }; }
  for (const ad of VARSAYILAN_ODALAR) {
    const id = 'grup:' + kucuk(ad);
    if (!veri.odalar[id]) veri.odalar[id] = { id, ad, tip: 'grup' };
    if (!veri.mesajlar[id]) veri.mesajlar[id] = [];
  }
}
function kaydet() {
  if (!kirli) return;
  kirli = false;
  try { fs.mkdirSync(VERI, { recursive: true }); fs.writeFileSync(DOSYA, sifrele(JSON.stringify(veri)), 'utf8'); }
  catch (e) { console.error('kaydetme hatası:', e.message); }
}
setInterval(kaydet, 4000);

// ---------------------------------------------------------------- yardımcılar
const kucuk = s => String(s || '').toLocaleLowerCase('tr');
function dmId(a, b) { const i = [kucuk(a), kucuk(b)].sort(); return 'dm:' + i[0] + '|' + i[1]; }
function temizle(s, uzunluk) {
  s = String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  return s.length > uzunluk ? s.slice(0, uzunluk) : s;
}
function gonder(ws, nesne) { if (ws && ws.readyState === 1) { try { ws.send(JSON.stringify(nesne)); } catch (e) {} } }
function hepsineYayinla(nesne) {
  const s = JSON.stringify(nesne);
  for (const ws of cevrimici.values()) if (ws.readyState === 1) { try { ws.send(s); } catch (e) {} }
}
function cevrimiciListe() {
  return Array.from(cevrimici.values()).map(ws => ws.kullanici && ws.kullanici.ad).filter(Boolean)
    .sort((a, b) => a.localeCompare(b, 'tr'));
}
function grupOdalari() { return Object.values(veri.odalar).filter(o => o.tip === 'grup').map(o => ({ id: o.id, ad: o.ad, tip: 'grup' })); }
function gecmisEkle(odaId, mesaj) {
  if (!veri.mesajlar[odaId]) veri.mesajlar[odaId] = [];
  veri.mesajlar[odaId].push(mesaj);
  if (veri.mesajlar[odaId].length > GECMIS_SINIR) veri.mesajlar[odaId] = veri.mesajlar[odaId].slice(-GECMIS_SINIR);
  kirli = true;
}

// ---------------------------------------------------------------- kimlik / parola
function parolaHashle(parola) {
  const tuz = crypto.randomBytes(16).toString('hex');
  const h = crypto.scryptSync(parola, tuz, 64).toString('hex');
  return tuz + ':' + h;
}
function parolaDogrula(parola, saklanan) {
  if (!saklanan || saklanan.indexOf(':') < 0) return false;
  const [tuz, h] = saklanan.split(':');
  const deneme = crypto.scryptSync(parola, tuz, 64);
  const asil = Buffer.from(h, 'hex');
  return deneme.length === asil.length && crypto.timingSafeEqual(deneme, asil);
}
function kodUret() { return String(Math.floor(100000 + Math.random() * 900000)); }
function tokenUret(ad, rol) {
  const token = crypto.randomBytes(24).toString('hex');
  oturumlar.set(token, { ad, rol, bitis: Date.now() + TOKEN_SURE });
  return token;
}
function tokenCoz(token) {
  const o = oturumlar.get(token);
  if (!o) return null;
  if (o.bitis < Date.now()) { oturumlar.delete(token); return null; }
  return o;
}
const epostaGecerli = e => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e);
const telefonGecerli = t => /^[+()\d\s-]{7,20}$/.test(t);

function kullaniciBul(adVeyaEposta) {
  const k = kucuk(adVeyaEposta);
  if (veri.kullanicilar[k]) return veri.kullanicilar[k];
  return Object.values(veri.kullanicilar).find(u => kucuk(u.eposta) === k) || null;
}
function guvenliKullanici(u) {
  return { ad: u.ad, telefon: u.telefon, eposta: u.eposta, dogrulandi: !!u.dogrulandi,
    rol: u.rol || 'kullanici', engelli: !!u.engelli, olusturma: u.olusturma,
    cevrimici: cevrimici.has(kucuk(u.ad)) };
}

// ---------------------------------------------------------------- HTTP API
function govdeOku(istek) {
  return new Promise(res => {
    let v = ''; istek.on('data', p => { v += p; if (v.length > 1e6) istek.destroy(); });
    istek.on('end', () => { try { res(JSON.parse(v || '{}')); } catch (e) { res({}); } });
    istek.on('error', () => res({}));
  });
}
function jsonCevap(cevap, kod, nesne) {
  const s = JSON.stringify(nesne);
  cevap.writeHead(kod, { 'Content-Type': 'application/json; charset=utf-8' });
  cevap.end(s);
}

async function apiIsle(istek, cevap, yol) {
  const g = await govdeOku(istek);

  if (yol === '/api/kayit') {
    const ad = temizle(g.ad, 24), telefon = temizle(g.telefon, 20), posta = temizle(g.eposta, 80), parola = String(g.parola || '');
    if (ad.length < 2) return jsonCevap(cevap, 400, { hata: 'En az 2 karakterlik bir kullanıcı adı girin.' });
    if (!telefonGecerli(telefon)) return jsonCevap(cevap, 400, { hata: 'Geçerli bir telefon numarası girin.' });
    if (!epostaGecerli(posta)) return jsonCevap(cevap, 400, { hata: 'Geçerli bir e-posta adresi girin.' });
    if (parola.length < 6) return jsonCevap(cevap, 400, { hata: 'Parola en az 6 karakter olmalı.' });
    if (veri.kullanicilar[kucuk(ad)]) return jsonCevap(cevap, 409, { hata: 'Bu kullanıcı adı alınmış.' });
    if (Object.values(veri.kullanicilar).some(u => kucuk(u.eposta) === kucuk(posta)))
      return jsonCevap(cevap, 409, { hata: 'Bu e-posta ile zaten bir hesap var.' });
    const kod = kodUret();
    veri.kullanicilar[kucuk(ad)] = {
      ad, telefon, eposta: posta, parolaHash: parolaHashle(parola),
      dogrulandi: false, kod, kodBitis: Date.now() + KOD_SURE,
      olusturma: Date.now(), rol: kucuk(posta) === kucuk(YONETICI_EPOSTA) ? 'yonetici' : 'kullanici', engelli: false
    };
    kirli = true;
    await eposta.gonder(posta, 'BioSohbet doğrulama kodunuz', 'Doğrulama kodunuz: ' + kod + '\nKod 15 dakika geçerlidir.');
    return jsonCevap(cevap, 200, { ok: true, dogrulamaGerekli: true, gercekEposta: eposta.gercekMi() });
  }

  if (yol === '/api/dogrula') {
    const u = kullaniciBul(g.eposta || g.ad);
    const kod = temizle(g.kod, 6);
    if (!u) return jsonCevap(cevap, 404, { hata: 'Hesap bulunamadı.' });
    if (u.dogrulandi) return jsonCevap(cevap, 200, { ok: true, zaten: true });
    if (!u.kod || u.kod !== kod) return jsonCevap(cevap, 400, { hata: 'Kod hatalı.' });
    if (u.kodBitis < Date.now()) return jsonCevap(cevap, 400, { hata: 'Kodun süresi doldu, yeni kod isteyin.' });
    u.dogrulandi = true; u.kod = null; kirli = true;
    const token = tokenUret(u.ad, u.rol);
    return jsonCevap(cevap, 200, { ok: true, token, ben: { ad: u.ad, rol: u.rol } });
  }

  if (yol === '/api/kod-yenile') {
    const u = kullaniciBul(g.eposta || g.ad);
    if (!u || u.dogrulandi) return jsonCevap(cevap, 400, { hata: 'Geçersiz istek.' });
    u.kod = kodUret(); u.kodBitis = Date.now() + KOD_SURE; kirli = true;
    await eposta.gonder(u.eposta, 'BioSohbet doğrulama kodunuz', 'Yeni doğrulama kodunuz: ' + u.kod + '\nKod 15 dakika geçerlidir.');
    return jsonCevap(cevap, 200, { ok: true });
  }

  if (yol === '/api/giris') {
    const u = kullaniciBul(g.ad);
    if (!u || !parolaDogrula(String(g.parola || ''), u.parolaHash)) return jsonCevap(cevap, 401, { hata: 'Kullanıcı adı veya parola hatalı.' });
    if (u.engelli) return jsonCevap(cevap, 403, { hata: 'Bu hesap engellenmiş.' });
    if (!u.dogrulandi) return jsonCevap(cevap, 403, { hata: 'Önce e-posta adresinizi doğrulayın.', dogrulamaGerekli: true });
    const token = tokenUret(u.ad, u.rol);
    return jsonCevap(cevap, 200, { ok: true, token, ben: { ad: u.ad, rol: u.rol } });
  }

  if (yol === '/api/parola-degistir') {
    const o = tokenCoz(g.token);
    if (!o) return jsonCevap(cevap, 401, { hata: 'Oturum geçersiz, yeniden giriş yapın.' });
    const u = veri.kullanicilar[kucuk(o.ad)];
    if (!u) return jsonCevap(cevap, 404, { hata: 'Hesap bulunamadı.' });
    if (!parolaDogrula(String(g.eskiParola || ''), u.parolaHash)) return jsonCevap(cevap, 403, { hata: 'Mevcut parola hatalı.' });
    const yeni = String(g.yeniParola || '');
    if (yeni.length < 6) return jsonCevap(cevap, 400, { hata: 'Yeni parola en az 6 karakter olmalı.' });
    u.parolaHash = parolaHashle(yeni); kirli = true;
    return jsonCevap(cevap, 200, { ok: true });
  }

  if (yol === '/api/sifirla-iste') {
    const u = kullaniciBul(g.eposta || g.ad);
    // Hesabı ifşa etmemek için her durumda ok döneriz; yalnızca doğrulanmış hesaba kod gider.
    if (u && u.dogrulandi) {
      u.sifirlamaKod = kodUret(); u.sifirlamaBitis = Date.now() + KOD_SURE; kirli = true;
      await eposta.gonder(u.eposta, 'BioSohbet parola sıfırlama kodu',
        'Parola sıfırlama kodunuz: ' + u.sifirlamaKod + '\nKod 15 dakika geçerlidir.\nBu isteği siz yapmadıysanız e-postayı yok sayın.');
    }
    return jsonCevap(cevap, 200, { ok: true, gercekEposta: eposta.gercekMi() });
  }

  if (yol === '/api/sifirla-onayla') {
    const u = kullaniciBul(g.eposta || g.ad);
    const kod = temizle(g.kod, 6), yeni = String(g.yeniParola || '');
    if (!u || !u.sifirlamaKod) return jsonCevap(cevap, 400, { hata: 'Önce sıfırlama kodu isteyin.' });
    if (u.sifirlamaKod !== kod) return jsonCevap(cevap, 400, { hata: 'Kod hatalı.' });
    if (u.sifirlamaBitis < Date.now()) return jsonCevap(cevap, 400, { hata: 'Kodun süresi doldu, yeni kod isteyin.' });
    if (yeni.length < 6) return jsonCevap(cevap, 400, { hata: 'Yeni parola en az 6 karakter olmalı.' });
    u.parolaHash = parolaHashle(yeni); u.sifirlamaKod = null; u.sifirlamaBitis = null; kirli = true;
    return jsonCevap(cevap, 200, { ok: true });
  }

  // ---- yönetim paneli API'leri (yönetici token'ı gerekir)
  if (yol.startsWith('/api/yonetim/')) {
    const o = tokenCoz(g.token);
    if (!o || o.rol !== 'yonetici') return jsonCevap(cevap, 403, { hata: 'Yetkisiz.' });

    if (yol === '/api/yonetim/durum') {
      const kullanicilar = Object.values(veri.kullanicilar).map(guvenliKullanici)
        .sort((a, b) => (b.olusturma || 0) - (a.olusturma || 0));
      const odalar = Object.values(veri.odalar).map(r => ({ id: r.id, ad: r.ad, tip: r.tip,
        uyeler: r.uyeler || null, mesajSayisi: (veri.mesajlar[r.id] || []).length }));
      const sonMesajlar = [];
      for (const [odaId, liste] of Object.entries(veri.mesajlar))
        for (const m of liste.slice(-20)) sonMesajlar.push({ odaId, oda: (veri.odalar[odaId] || {}).ad || odaId, id: m.id, ad: m.ad, metin: m.metin, zaman: m.zaman });
      sonMesajlar.sort((a, b) => b.zaman - a.zaman);
      return jsonCevap(cevap, 200, { ok: true, kullanicilar, odalar, sonMesajlar: sonMesajlar.slice(0, 100),
        cevrimici: cevrimiciListe(), yoneticiEposta: YONETICI_EPOSTA });
    }
    if (yol === '/api/yonetim/kullanici-sil') {
      const u = kullaniciBul(g.ad);
      if (u && kucuk(u.eposta) !== kucuk(YONETICI_EPOSTA)) {
        delete veri.kullanicilar[kucuk(u.ad)]; kirli = true;
        const ws = cevrimici.get(kucuk(u.ad)); if (ws) { gonder(ws, { t: 'cikisZorla', metin: 'Hesabınız silindi.' }); ws.close(); }
      }
      return jsonCevap(cevap, 200, { ok: true });
    }
    if (yol === '/api/yonetim/kullanici-engel') {
      const u = kullaniciBul(g.ad);
      if (u && kucuk(u.eposta) !== kucuk(YONETICI_EPOSTA)) {
        u.engelli = !!g.engelli; kirli = true;
        if (u.engelli) { const ws = cevrimici.get(kucuk(u.ad)); if (ws) { gonder(ws, { t: 'cikisZorla', metin: 'Hesabınız engellendi.' }); ws.close(); } }
      }
      return jsonCevap(cevap, 200, { ok: true });
    }
    if (yol === '/api/yonetim/oda-sil') {
      const id = g.odaId;
      if (veri.odalar[id] && veri.odalar[id].tip === 'grup' && !VARSAYILAN_ODALAR.map(a => 'grup:' + kucuk(a)).includes(id)) {
        delete veri.odalar[id]; delete veri.mesajlar[id]; kirli = true;
        hepsineYayinla({ t: 'odalar', liste: grupOdalari() });
      }
      return jsonCevap(cevap, 200, { ok: true });
    }
    if (yol === '/api/yonetim/oda-temizle') {
      if (veri.mesajlar[g.odaId]) { veri.mesajlar[g.odaId] = []; kirli = true; hepsineYayinla({ t: 'odaTemizlendi', odaId: g.odaId }); }
      return jsonCevap(cevap, 200, { ok: true });
    }
    if (yol === '/api/yonetim/mesaj-sil') {
      const liste = veri.mesajlar[g.odaId];
      if (liste) { veri.mesajlar[g.odaId] = liste.filter(m => m.id !== g.mesajId); kirli = true; hepsineYayinla({ t: 'mesajSil', odaId: g.odaId, mesajId: g.mesajId }); }
      return jsonCevap(cevap, 200, { ok: true });
    }
    if (yol === '/api/yonetim/duyuru') {
      const metin = temizle(g.metin, 500);
      if (metin) hepsineYayinla({ t: 'duyuru', metin });
      return jsonCevap(cevap, 200, { ok: true });
    }
  }

  return jsonCevap(cevap, 404, { hata: 'Bilinmeyen uç.' });
}

// ---------------------------------------------------------------- HTTP (statik + api)
const TURLER = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json'
};
const http_sunucu = http.createServer((istek, cevap) => {
  const yol = decodeURIComponent(istek.url.split('?')[0]);
  if (yol.startsWith('/api/')) {
    if (istek.method !== 'POST') return jsonCevap(cevap, 405, { hata: 'POST kullanın.' });
    apiIsle(istek, cevap, yol).catch(e => jsonCevap(cevap, 500, { hata: 'Sunucu hatası.' }));
    return;
  }
  let dosyaYolu = yol === '/' ? '/index.html' : yol;
  const tamYol = path.join(GENEL, path.normalize(dosyaYolu).replace(/^(\.\.[\/\\])+/, ''));
  if (!tamYol.startsWith(GENEL)) { cevap.writeHead(403); cevap.end('yasak'); return; }
  fs.readFile(tamYol, (hata, icerik) => {
    if (hata) { cevap.writeHead(404); cevap.end('bulunamadı'); return; }
    cevap.writeHead(200, { 'Content-Type': TURLER[path.extname(tamYol)] || 'application/octet-stream' });
    cevap.end(icerik);
  });
});

// ---------------------------------------------------------------- WebSocket (sohbet)
const wss = new WebSocketServer({ server: http_sunucu });
wss.on('connection', ws => {
  ws.kullanici = null;
  ws.sonMesaj = 0;

  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw.toString()); } catch (e) { return; }
    if (!m || typeof m.t !== 'string') return;

    if (m.t === 'oturum') {
      const o = tokenCoz(m.token);
      if (!o) { gonder(ws, { t: 'hata', kod: 'oturum', metin: 'Oturum geçersiz, yeniden giriş yapın.' }); return; }
      const u = veri.kullanicilar[kucuk(o.ad)];
      if (!u || u.engelli) { gonder(ws, { t: 'hata', kod: 'oturum', metin: 'Hesap kullanılamıyor.' }); return; }
      // aynı hesabın eski bağlantısını kapat
      const eski = cevrimici.get(kucuk(o.ad)); if (eski && eski !== ws) { gonder(eski, { t: 'cikisZorla', metin: 'Hesabınıza başka yerden girildi.' }); eski.close(); }
      ws.kullanici = { ad: u.ad, rol: u.rol };
      cevrimici.set(kucuk(u.ad), ws);
      gonder(ws, { t: 'hazir', ben: ws.kullanici, odalar: grupOdalari(), cevrimici: cevrimiciListe() });
      hepsineYayinla({ t: 'cevrimici', liste: cevrimiciListe() });
      hepsineYayinla({ t: 'sistem', metin: u.ad + ' sohbete katıldı' });
      return;
    }

    if (!ws.kullanici) { gonder(ws, { t: 'hata', metin: 'Önce giriş yapın.' }); return; }
    const ben = ws.kullanici.ad;

    if (m.t === 'gecmis') {
      const odaId = cozumleOda(m.oda, ben); if (!odaId) return;
      gonder(ws, { t: 'gecmis', oda: m.oda, odaId, mesajlar: veri.mesajlar[odaId] || [] });
      return;
    }
    if (m.t === 'odaOlustur') {
      const ad = temizle(m.ad, 24); if (ad.length < 2) return;
      const id = 'grup:' + kucuk(ad);
      if (!veri.odalar[id]) { veri.odalar[id] = { id, ad, tip: 'grup' }; veri.mesajlar[id] = veri.mesajlar[id] || []; kirli = true; }
      hepsineYayinla({ t: 'odalar', liste: grupOdalari() });
      gonder(ws, { t: 'odaAcildi', oda: id });
      return;
    }
    if (m.t === 'mesaj') {
      const now = Date.now();
      if (now - ws.sonMesaj < 300) return;
      ws.sonMesaj = now;
      const metin = temizle(m.metin, 2000); if (!metin) return;
      const odaId = cozumleOda(m.oda, ben); if (!odaId) return;
      const mesaj = { id: crypto.randomUUID(), ad: ben, metin, zaman: now };
      gecmisEkle(odaId, mesaj);
      const paket = { t: 'mesaj', oda: m.oda, odaId, mesaj };
      if (veri.odalar[odaId] && veri.odalar[odaId].tip === 'dm') {
        const [a, b] = veri.odalar[odaId].uyeler;
        gonder(cevrimici.get(kucuk(a)), paket);
        if (kucuk(a) !== kucuk(b)) gonder(cevrimici.get(kucuk(b)), paket);
      } else hepsineYayinla(paket);
      return;
    }
    if (m.t === 'yaziyor') {
      const odaId = cozumleOda(m.oda, ben); if (!odaId) return;
      const paket = { t: 'yaziyor', oda: m.oda, odaId, ad: ben, durum: !!m.durum };
      if (veri.odalar[odaId] && veri.odalar[odaId].tip === 'dm') {
        const diger = veri.odalar[odaId].uyeler.find(x => kucuk(x) !== kucuk(ben));
        gonder(cevrimici.get(kucuk(diger)), paket);
      } else for (const o of cevrimici.values()) if (o !== ws) gonder(o, paket);
      return;
    }
  });

  ws.on('close', () => {
    if (ws.kullanici && cevrimici.get(kucuk(ws.kullanici.ad)) === ws) {
      cevrimici.delete(kucuk(ws.kullanici.ad));
      hepsineYayinla({ t: 'cevrimici', liste: cevrimiciListe() });
      hepsineYayinla({ t: 'sistem', metin: ws.kullanici.ad + ' ayrıldı' });
    }
  });
  ws.on('error', () => {});
});

function cozumleOda(oda, ben) {
  if (!oda) return null;
  if (oda.startsWith('dm:')) {
    const karsi = oda.slice(3);
    if (!karsi || kucuk(karsi) === kucuk(ben)) return null;
    const id = dmId(ben, karsi);
    if (!veri.odalar[id]) { veri.odalar[id] = { id, ad: karsi, tip: 'dm', uyeler: [ben, karsi] }; veri.mesajlar[id] = veri.mesajlar[id] || []; kirli = true; }
    return id;
  }
  if (oda.startsWith('grup:')) return veri.odalar[oda] ? oda : null;
  const id = 'grup:' + kucuk(oda);
  return veri.odalar[id] ? id : null;
}

// ---------------------------------------------------------------- başlat
yukle();
http_sunucu.listen(PORT, () => {
  console.log('BioSohbet sunucusu çalışıyor → http://localhost:' + PORT);
  console.log('Yönetici e-postası:', YONETICI_EPOSTA, '(bu adresle doğrulanan hesap yönetici olur)');
  console.log('E-posta gönderimi:', eposta.gercekMi() ? 'gerçek (SMTP)' : 'geliştirme modu (kod konsola yazılır)');
  console.log('Veri şifreleme: açık (AES-256-GCM, diskte şifreli saklanır)');
});
process.on('SIGINT', () => { kaydet(); process.exit(0); });
process.on('SIGTERM', () => { kaydet(); process.exit(0); });
