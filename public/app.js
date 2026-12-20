/* Sohbet — istemci. Kayıt/giriş + gerçek zamanlı mesajlaşma (WebSocket). */
'use strict';

const $ = s => document.querySelector(s);
const api = (yol, govde) => fetch(yol, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(govde || {}) }).then(r => r.json().then(d => ({ ok: r.ok, d })));
const kucuk = s => String(s || '').toLocaleLowerCase('tr');
const dmId = (a, b) => 'dm:' + [kucuk(a), kucuk(b)].sort().join('|');
const kacar = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const saat = z => new Date(z).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
function renk(ad) { let h = 0; for (const c of ad) h = (h * 31 + c.charCodeAt(0)) % 360; return 'hsl(' + h + ',45%,45%)'; }
function bas(ad) { return (ad || '?').trim().charAt(0).toLocaleUpperCase('tr'); }
function toast(t) { const e = $('#toast'); e.textContent = t; e.hidden = false; clearTimeout(e._z); e._z = setTimeout(() => e.hidden = true, 2600); }

// ---------------------------------------------------------------- durum
const S = {
  token: localStorage.getItem('sohbet_token') || null,
  ben: null,
  ws: null,
  odalar: [],            // grup odaları [{id,ad,tip}]
  kisiler: [],           // çevrimiçi kullanıcı adları
  aktif: null,           // { odaId, gonderRef, ad, tip }
  cache: {},             // odaId -> [mesaj]
  okunmamis: {},         // odaId -> sayı
  sonMetin: {},          // odaId -> son mesaj önizleme
  dmGecmisi: [],         // DM yaptığım kişiler (çevrimdışı olsa da listede kalsın)
  yaziyorZaman: 0
};

// ---------------------------------------------------------------- kayıt / giriş akışı
function goster(hangi) {
  for (const f of ['formGiris', 'formKayit', 'formDogrula', 'formSifirlaIste', 'formSifirlaOnay']) $('#' + f).hidden = (f !== hangi);
  for (const h of ['gHata', 'kHata', 'dHata', 'sHata', 'sOHata']) $('#' + h).hidden = true;
}
$('#kayitGec').onclick = e => { e.preventDefault(); goster('formKayit'); };
$('#girisGec').onclick = e => { e.preventDefault(); goster('formGiris'); };
$('#dGeri').onclick = e => { e.preventDefault(); goster('formGiris'); };

// parolamı unuttum
let sifirlaEposta = null;
$('#sifreUnuttum').onclick = e => { e.preventDefault(); $('#sAd').value = $('#gAd').value; goster('formSifirlaIste'); };
$('#sGeri').onclick = e => { e.preventDefault(); goster('formGiris'); };
$('#sGeri2').onclick = e => { e.preventDefault(); goster('formGiris'); };
$('#formSifirlaIste').onsubmit = async e => {
  e.preventDefault();
  sifirlaEposta = $('#sAd').value;
  const { ok, d } = await api('/api/sifirla-iste', { ad: sifirlaEposta });
  if (!ok) { const h = $('#sHata'); h.textContent = d.hata || 'İstek başarısız.'; h.hidden = false; return; }
  $('#sAciklama').textContent = d.gercekEposta
    ? 'Hesabın varsa e-postana 6 haneli bir kod gönderdik. Kodu ve yeni parolanı gir.'
    : 'Geliştirme modu: kod sunucu konsolunda/log\'da görünüyor. Kodu ve yeni parolanı gir.';
  goster('formSifirlaOnay');
};
$('#sKodYenile').onclick = async e => { e.preventDefault(); await api('/api/sifirla-iste', { ad: sifirlaEposta }); toast('Kod tekrar gönderildi.'); };
$('#formSifirlaOnay').onsubmit = async e => {
  e.preventDefault();
  const { ok, d } = await api('/api/sifirla-onayla', { ad: sifirlaEposta, kod: $('#sKod').value, yeniParola: $('#sYeni').value });
  if (!ok) { const h = $('#sOHata'); h.textContent = d.hata || 'Sıfırlama başarısız.'; h.hidden = false; return; }
  toast('Parolan güncellendi, şimdi giriş yapabilirsin.');
  $('#gAd').value = sifirlaEposta; $('#gParola').value = '';
  goster('formGiris');
};

let bekleyenEposta = null;   // doğrulama için

$('#formKayit').onsubmit = async e => {
  e.preventDefault();
  const govde = { ad: $('#kAd').value, telefon: $('#kTelefon').value, eposta: $('#kEposta').value, parola: $('#kParola').value };
  const { ok, d } = await api('/api/kayit', govde);
  if (!ok) { const h = $('#kHata'); h.textContent = d.hata || 'Kayıt başarısız.'; h.hidden = false; return; }
  bekleyenEposta = govde.eposta;
  $('#dAciklama').textContent = d.gercekEposta
    ? govde.eposta + ' adresine 6 haneli bir kod gönderdik.'
    : 'Geliştirme modu: kod sunucu konsolunda görünüyor (gerçek e-posta gönderimi henüz kapalı). ' + govde.eposta + ' için kodu oradan girin.';
  goster('formDogrula');
};

$('#formDogrula').onsubmit = async e => {
  e.preventDefault();
  const { ok, d } = await api('/api/dogrula', { eposta: bekleyenEposta, kod: $('#dKod').value });
  if (!ok) { const h = $('#dHata'); h.textContent = d.hata || 'Doğrulama başarısız.'; h.hidden = false; return; }
  girisTamam(d.token, d.ben);
};
$('#kodYenile').onclick = async e => { e.preventDefault(); await api('/api/kod-yenile', { eposta: bekleyenEposta }); toast('Yeni kod gönderildi.'); };

$('#formGiris').onsubmit = async e => {
  e.preventDefault();
  const { ok, d } = await api('/api/giris', { ad: $('#gAd').value, parola: $('#gParola').value });
  if (!ok) {
    if (d.dogrulamaGerekli) { bekleyenEposta = $('#gAd').value; $('#dAciklama').textContent = 'Hesabınız doğrulanmamış. Kod için “Kodu tekrar gönder”e dokunun.'; goster('formDogrula'); return; }
    const h = $('#gHata'); h.textContent = d.hata || 'Giriş başarısız.'; h.hidden = false; return;
  }
  girisTamam(d.token, d.ben);
};

function girisTamam(token, ben) {
  S.token = token; S.ben = ben;
  localStorage.setItem('sohbet_token', token);
  $('#kapak').hidden = true; $('#uygulama').hidden = false;
  $('#benAd').textContent = ben.ad;
  $('#benAvatar').textContent = bas(ben.ad); $('#benAvatar').style.background = renk(ben.ad);
  $('#yonetimLink').hidden = ben.rol !== 'yonetici';
  baglan();
}

$('#cikis').onclick = () => {
  localStorage.removeItem('sohbet_token');
  if (S.ws) { S.ws.onclose = null; S.ws.close(); }
  location.reload();
};

// ---------------------------------------------------------------- WebSocket
function baglan() {
  const url = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host;
  const ws = new WebSocket(url); S.ws = ws;
  ws.onopen = () => ws.send(JSON.stringify({ t: 'oturum', token: S.token }));
  ws.onmessage = ev => { let m; try { m = JSON.parse(ev.data); } catch (e) { return; } mesajIsle(m); };
  ws.onclose = () => { durum('bağlantı koptu…', false); setTimeout(() => { if (S.token) baglan(); }, 2000); };
  ws.onerror = () => {};
}
function durum(t, acik) { const e = $('#baglantiDurum'); e.textContent = t; e.classList.toggle('acik', !!acik); }
function yolla(nesne) { if (S.ws && S.ws.readyState === 1) S.ws.send(JSON.stringify(nesne)); }

function mesajIsle(m) {
  switch (m.t) {
    case 'hazir':
      S.ben = m.ben; S.odalar = m.odalar; S.kisiler = m.cevrimici;
      $('#benAd').textContent = m.ben.ad;
      $('#benAvatar').textContent = bas(m.ben.ad); $('#benAvatar').style.background = renk(m.ben.ad);
      $('#yonetimLink').hidden = m.ben.rol !== 'yonetici';
      durum('çevrimiçi', true);
      yanCiz();
      if (!S.aktif && S.odalar[0]) odaSec(S.odalar[0].id, S.odalar[0].ad, 'grup');
      break;
    case 'odalar': S.odalar = m.liste; yanCiz(); break;
    case 'cevrimici': S.kisiler = m.liste; $('#cevrimiciSayi').textContent = m.liste.length; yanCiz(); break;
    case 'gecmis':
      S.cache[m.odaId] = m.mesajlar || [];
      if (S.aktif && S.aktif.odaId === m.odaId) mesajlariCiz();
      break;
    case 'mesaj': gelenMesaj(m.odaId, m.mesaj); break;
    case 'sistem': if (S.aktif) sistemEkle(m.metin); break;
    case 'duyuru': toast('📢 ' + m.metin); if (S.aktif) sistemEkle('📢 Duyuru: ' + m.metin); break;
    case 'yaziyor': yaziyorIsle(m); break;
    case 'mesajSil':
      if (S.cache[m.odaId]) S.cache[m.odaId] = S.cache[m.odaId].filter(x => x.id !== m.mesajId);
      if (S.aktif && S.aktif.odaId === m.odaId) mesajlariCiz();
      break;
    case 'odaTemizlendi':
      S.cache[m.odaId] = []; if (S.aktif && S.aktif.odaId === m.odaId) mesajlariCiz();
      break;
    case 'odaAcildi': odaSecId(m.oda); break;
    case 'cikisZorla': toast(m.metin || 'Oturum kapatıldı.'); localStorage.removeItem('sohbet_token'); setTimeout(() => location.reload(), 1200); break;
    case 'hata':
      if (m.kod === 'oturum') { localStorage.removeItem('sohbet_token'); location.reload(); }
      else toast(m.metin || 'Hata');
      break;
  }
}

function gelenMesaj(odaId, mesaj) {
  (S.cache[odaId] = S.cache[odaId] || []).push(mesaj);
  S.sonMetin[odaId] = (mesaj.ad === S.ben.ad ? 'Siz: ' : '') + mesaj.metin;
  if (odaId.startsWith('dm:') && !S.dmGecmisi.find(x => x.odaId === odaId)) {
    const karsi = mesaj.ad === S.ben.ad ? odaKarsiAd(odaId) : mesaj.ad;
    if (karsi) S.dmGecmisi.push({ odaId, ad: karsi });
  }
  if (S.aktif && S.aktif.odaId === odaId) { balonEkle(mesaj); kaydir(); }
  else { S.okunmamis[odaId] = (S.okunmamis[odaId] || 0) + 1; yanCiz(); }
}
function odaKarsiAd(odaId) {
  const p = odaId.slice(3).split('|'); const benK = kucuk(S.ben.ad);
  const o = p.find(x => x !== benK); return o || null;
}

// ---------------------------------------------------------------- kenar çubuğu
function yanCiz() {
  const ara = kucuk($('#ara').value);
  // Odalar
  const odH = S.odalar.filter(o => kucuk(o.ad).includes(ara)).map(o => satirHtml(o.id, o.ad, 'grup')).join('');
  $('#odalar').innerHTML = odH || '<div class="satir-son" style="padding:8px 16px">Oda yok</div>';
  // Çevrimiçi kişiler (kendim hariç) + çevrimdışı DM geçmişi
  $('#cevrimiciSayi').textContent = S.kisiler.length;
  const set = new Set();
  const kisiler = [];
  for (const ad of S.kisiler) { if (kucuk(ad) === kucuk(S.ben.ad)) continue; set.add(kucuk(ad)); kisiler.push({ ad, acik: true }); }
  for (const d of S.dmGecmisi) { if (!set.has(kucuk(d.ad))) { set.add(kucuk(d.ad)); kisiler.push({ ad: d.ad, acik: false }); } }
  $('#kisiler').innerHTML = kisiler.filter(k => kucuk(k.ad).includes(ara))
    .map(k => satirHtml(dmId(S.ben.ad, k.ad), k.ad, 'dm', k.acik)).join('')
    || '<div class="satir-son" style="padding:8px 16px">Kimse yok</div>';
}
function satirHtml(odaId, ad, tip, acik) {
  const aktif = S.aktif && S.aktif.odaId === odaId ? ' aktif' : '';
  const ok = S.okunmamis[odaId] || 0;
  const son = S.sonMetin[odaId] || (tip === 'grup' ? 'Grup sohbeti' : 'Sohbeti başlat');
  const nokta = (tip === 'dm' && acik) ? '<span class="nokta"></span>' : '';
  return '<div class="satir' + aktif + '" data-oda="' + kacar(odaId) + '" data-ad="' + kacar(ad) + '" data-tip="' + tip + '">'
    + '<div class="avatar" style="background:' + (tip === 'grup' ? 'var(--yesil2)' : renk(ad)) + '">' + (tip === 'grup' ? '#' : kacar(bas(ad))) + '</div>'
    + '<div class="satir-orta"><div class="satir-ad"><span>' + kacar(ad) + '</span>' + (ok ? '<span class="rozet">' + ok + '</span>' : '') + '</div>'
    + '<div class="satir-son">' + nokta + ' ' + kacar(son) + '</div></div></div>';
}
$('#yanListe').addEventListener('click', e => {
  const s = e.target.closest('.satir'); if (!s) return;
  odaSec(s.dataset.oda, s.dataset.ad, s.dataset.tip);
});
$('#ara').addEventListener('input', yanCiz);

// ---------------------------------------------------------------- oda seçimi
function odaSecId(id) { const o = S.odalar.find(x => x.id === id); if (o) odaSec(o.id, o.ad, 'grup'); }
function odaSec(odaId, ad, tip) {
  let gonderRef;
  if (tip === 'grup') gonderRef = odaId;
  else { gonderRef = 'dm:' + ad; odaId = dmId(S.ben.ad, ad); }
  S.aktif = { odaId, gonderRef, ad, tip };
  S.okunmamis[odaId] = 0;
  $('#odaAd').textContent = ad;
  $('#odaAlt').textContent = tip === 'grup' ? 'Herkese açık oda' : (S.kisiler.some(x => kucuk(x) === kucuk(ad)) ? 'çevrimiçi' : 'çevrimdışı');
  $('#odaAvatar').textContent = tip === 'grup' ? '#' : bas(ad);
  $('#odaAvatar').style.background = tip === 'grup' ? 'var(--yesil2)' : renk(ad);
  $('#yaziyorCubuk').hidden = true;
  $('#uygulama').classList.add('sohbette');
  yanCiz();
  if (S.cache[odaId]) mesajlariCiz(); else { $('#mesajlar').innerHTML = ''; yolla({ t: 'gecmis', oda: gonderRef }); }
  setTimeout(() => $('#metin').focus(), 50);
}
$('#geriDugme').onclick = () => $('#uygulama').classList.remove('sohbette');

// ---------------------------------------------------------------- mesaj çizimi
function mesajlariCiz() {
  const k = $('#mesajlar'); k.innerHTML = '';
  for (const m of (S.cache[S.aktif.odaId] || [])) balonEkle(m);
  kaydir();
}
function balonEkle(m) {
  const ben = m.ad === S.ben.ad;
  const d = document.createElement('div');
  d.className = 'balon' + (ben ? ' ben' : '');
  d.dataset.id = m.id;
  const kim = (!ben && S.aktif.tip === 'grup') ? '<div class="kim" style="color:' + renk(m.ad) + '">' + kacar(m.ad) + '</div>' : '';
  d.innerHTML = kim + '<span class="metin">' + kacar(m.metin) + '</span><span class="zaman">' + saat(m.zaman) + '</span>';
  $('#mesajlar').appendChild(d);
}
function sistemEkle(t) { const d = document.createElement('div'); d.className = 'sistem'; d.textContent = t; $('#mesajlar').appendChild(d); kaydir(); }
function kaydir() { const k = $('#mesajlar'); k.scrollTop = k.scrollHeight; }

// ---------------------------------------------------------------- gönderme + yazıyor
$('#girdi').onsubmit = e => {
  e.preventDefault();
  const metin = $('#metin').value.trim();
  if (!metin || !S.aktif) return;
  yolla({ t: 'mesaj', oda: S.aktif.gonderRef, metin });
  $('#metin').value = '';
  yolla({ t: 'yaziyor', oda: S.aktif.gonderRef, durum: false });
};
$('#metin').addEventListener('input', () => {
  if (!S.aktif) return;
  const now = Date.now();
  if (now - S.yaziyorZaman > 1200) { S.yaziyorZaman = now; yolla({ t: 'yaziyor', oda: S.aktif.gonderRef, durum: true }); }
  clearTimeout(S._yz); S._yz = setTimeout(() => yolla({ t: 'yaziyor', oda: S.aktif.gonderRef, durum: false }), 1500);
});
let yaziyorlar = {};
function yaziyorIsle(m) {
  if (!S.aktif || m.odaId !== S.aktif.odaId || m.ad === S.ben.ad) return;
  if (m.durum) yaziyorlar[m.ad] = Date.now(); else delete yaziyorlar[m.ad];
  const adlar = Object.keys(yaziyorlar);
  const c = $('#yaziyorCubuk');
  if (adlar.length) { c.textContent = adlar.join(', ') + (adlar.length > 1 ? ' yazıyor…' : ' yazıyor…'); c.hidden = false; }
  else c.hidden = true;
}
setInterval(() => { const n = Date.now(); let d = false; for (const a in yaziyorlar) if (n - yaziyorlar[a] > 4000) { delete yaziyorlar[a]; d = true; } if (d) yaziyorIsle({ odaId: S.aktif && S.aktif.odaId, ad: '', durum: false }); }, 2000);

// ---------------------------------------------------------------- yeni oda
$('#yeniOda').onclick = () => {
  const ad = prompt('Yeni oda adı:');
  if (ad && ad.trim()) yolla({ t: 'odaOlustur', ad: ad.trim() });
};

// ---------------------------------------------------------------- parola değiştirme
$('#parolaDegistir').onclick = () => { $('#pHata').hidden = true; $('#formParola').reset(); $('#parolaModal').hidden = false; setTimeout(() => $('#pEski').focus(), 50); };
$('#pIptal').onclick = () => { $('#parolaModal').hidden = true; };
$('#parolaModal').addEventListener('click', e => { if (e.target.id === 'parolaModal') $('#parolaModal').hidden = true; });
$('#formParola').onsubmit = async e => {
  e.preventDefault();
  const h = $('#pHata'); h.hidden = true;
  const eski = $('#pEski').value, yeni = $('#pYeni').value, yeni2 = $('#pYeni2').value;
  if (yeni.length < 6) { h.textContent = 'Yeni parola en az 6 karakter olmalı.'; h.hidden = false; return; }
  if (yeni !== yeni2) { h.textContent = 'Yeni parolalar eşleşmiyor.'; h.hidden = false; return; }
  const { ok, d } = await api('/api/parola-degistir', { token: S.token, eskiParola: eski, yeniParola: yeni });
  if (!ok) { h.textContent = d.hata || 'Parola değiştirilemedi.'; h.hidden = false; return; }
  $('#parolaModal').hidden = true; toast('Parola güncellendi.');
};

// ---------------------------------------------------------------- emoji seçici
const EMOJILER = ('😀 😄 😁 😆 😂 🤣 😊 🙂 😉 😍 🥰 😘 😎 🤩 🥳 😇 🤔 🤨 😐 😏 😮 😯 😢 😭 😤 😠 😡 🥺 😳 😱 🤯 😴 🤗 🤭 🙄 😬 😌 😋 😛 😜 🤪 🤤 👍 👎 👏 🙌 🙏 👌 ✌️ 🤞 💪 👋 🤝 ✋ ❤️ 🧡 💛 💚 💙 💜 🖤 🤍 💔 💯 🔥 ✨ ⭐ 🎉 🎊 🎁 🏆 ⚡ 💡 ✅ ❌ ❓ ❗ 💬 👀 🌹 🌸 🌞 🌙 ☕ 🍕 🍔 🎂 🍺 ⚽ 🚗 ✈️ 📱 💻 🎵 🎮').split(' ');
function emojiEkle(em) {
  const m = $('#metin'); const s = m.selectionStart == null ? m.value.length : m.selectionStart; const e = m.selectionEnd == null ? m.value.length : m.selectionEnd;
  m.value = m.value.slice(0, s) + em + m.value.slice(e);
  const p = s + em.length; m.setSelectionRange(p, p); m.focus();
}
(function kurEmoji() {
  const p = $('#emojiPanel');
  p.innerHTML = EMOJILER.map(e => '<button type="button" class="emoji">' + e + '</button>').join('');
  p.addEventListener('click', ev => { const b = ev.target.closest('.emoji'); if (b) emojiEkle(b.textContent); });
})();
$('#emojiDugme').onclick = ev => { ev.stopPropagation(); $('#emojiPanel').hidden = !$('#emojiPanel').hidden; };
document.addEventListener('click', e => { if (!e.target.closest('#emojiPanel') && e.target.id !== 'emojiDugme') $('#emojiPanel').hidden = true; });

// ---------------------------------------------------------------- ekran görüntüsü koruması
let koruma = localStorage.getItem('sohbet_koruma') !== '0';   // varsayılan: açık
function korumaUygula() {
  const b = $('#korumaDugme');
  b.style.opacity = koruma ? '1' : '0.4';
  b.title = 'Ekran görüntüsü koruması: ' + (koruma ? 'açık' : 'kapalı');
  if (!koruma) document.body.classList.remove('gizli');
}
$('#korumaDugme').onclick = () => { koruma = !koruma; localStorage.setItem('sohbet_koruma', koruma ? '1' : '0'); korumaUygula(); toast('Ekran görüntüsü koruması ' + (koruma ? 'açıldı 🛡️' : 'kapatıldı')); };
function gizle(g) { if (koruma) document.body.classList.toggle('gizli', g); }
window.addEventListener('blur', () => gizle(true));
window.addEventListener('focus', () => gizle(false));
document.addEventListener('visibilitychange', () => gizle(document.hidden));
document.addEventListener('contextmenu', e => { if (koruma && e.target.closest('#sohbet')) e.preventDefault(); });
document.addEventListener('keyup', e => {
  if (koruma && e.key === 'PrintScreen') {
    try { navigator.clipboard.writeText(' '); } catch (x) {}
    document.body.classList.add('gizli'); setTimeout(() => document.body.classList.remove('gizli'), 1200);
    toast('🛡️ Ekran görüntüsü koruması etkin.');
  }
});
korumaUygula();

// ---------------------------------------------------------------- başlangıç
if (S.token) { $('#kapak').hidden = true; $('#uygulama').hidden = false; durum('bağlanıyor…', false); baglan(); }
else goster('formGiris');

// PWA service worker
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
