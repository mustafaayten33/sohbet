/* Sohbet — yönetim paneli istemcisi. */
'use strict';
const $ = s => document.querySelector(s);
const api = (yol, govde) => fetch(yol, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(govde || {}) }).then(r => r.json().then(d => ({ ok: r.ok, d })));
const kacar = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const tarih = z => z ? new Date(z).toLocaleString('tr-TR') : '—';
function toast(t) { const e = $('#toast'); e.textContent = t; e.hidden = false; clearTimeout(e._z); e._z = setTimeout(() => e.hidden = true, 2600); }

let token = localStorage.getItem('sohbet_yonetici_token') || null;
let yenileZaman = null;

$('#formYGiris').onsubmit = async e => {
  e.preventDefault();
  const { ok, d } = await api('/api/giris', { ad: $('#yAd').value, parola: $('#yParola').value });
  const h = $('#yHata');
  if (!ok) { h.textContent = d.hata || 'Giriş başarısız.'; h.hidden = false; return; }
  if (!d.ben || d.ben.rol !== 'yonetici') { h.textContent = 'Bu hesap yönetici değil.'; h.hidden = false; return; }
  token = d.token; localStorage.setItem('sohbet_yonetici_token', token);
  panelAc();
};

function panelAc() {
  $('#yGiris').hidden = true; $('#yPanel').hidden = false;
  durum();
  clearInterval(yenileZaman);
  yenileZaman = setInterval(durum, 8000);
}

$('#yCikis').onclick = () => { localStorage.removeItem('sohbet_yonetici_token'); clearInterval(yenileZaman); location.reload(); };
$('#yenile').onclick = () => durum();

async function durum() {
  const { ok, d } = await api('/api/yonetim/durum', { token });
  if (!ok) { if (d.hata === 'Yetkisiz.') { localStorage.removeItem('sohbet_yonetici_token'); location.reload(); } return; }
  $('#yoneticiBilgi').textContent = 'Yönetici: ' + d.yoneticiEposta + ' • ' + d.cevrimici.length + ' çevrimiçi';
  kullanicilariCiz(d.kullanicilar);
  odalariCiz(d.odalar);
  mesajlariCiz(d.sonMesajlar);
}

function kullanicilariCiz(liste) {
  $('#kullaniciSayi').textContent = liste.length;
  const g = $('#kullaniciTablo tbody');
  g.innerHTML = liste.map(u => {
    const rozet = u.rol === 'yonetici' ? '<span class="etiket yon-etiket">yönetici</span>' : '';
    const durum = [
      u.cevrimici ? '<span class="etiket yesil">çevrimiçi</span>' : '<span class="etiket gri">çevrimdışı</span>',
      u.dogrulandi ? '' : '<span class="etiket sari">doğrulanmadı</span>',
      u.engelli ? '<span class="etiket kirmizi">engelli</span>' : ''
    ].join(' ');
    const islem = u.rol === 'yonetici' ? '—' :
      '<button class="mini" data-engel="' + kacar(u.ad) + '" data-deger="' + (u.engelli ? '0' : '1') + '">' + (u.engelli ? 'Engeli kaldır' : 'Engelle') + '</button>' +
      '<button class="mini kirmizi-dugme" data-sil="' + kacar(u.ad) + '">Sil</button>';
    return '<tr><td><b>' + kacar(u.ad) + '</b> ' + rozet + '<div class="kucuk">' + tarih(u.olusturma) + '</div></td>' +
      '<td>' + kacar(u.eposta) + '</td><td>' + kacar(u.telefon) + '</td><td>' + durum + '</td><td class="islem">' + islem + '</td></tr>';
  }).join('') || '<tr><td colspan="5" class="kucuk">Henüz kullanıcı yok.</td></tr>';
}

function odalariCiz(liste) {
  $('#odaSayi').textContent = liste.length;
  $('#odaListe').innerHTML = liste.map(o => {
    const tip = o.tip === 'grup' ? 'grup' : 'birebir';
    const islem = '<button class="mini" data-temizle="' + kacar(o.id) + '">Temizle</button>' +
      (o.tip === 'grup' ? '<button class="mini kirmizi-dugme" data-odasil="' + kacar(o.id) + '">Sil</button>' : '');
    return '<div class="liste-satir"><div><b>' + kacar(o.ad) + '</b> <span class="etiket gri">' + tip + '</span>' +
      '<div class="kucuk">' + o.mesajSayisi + ' mesaj</div></div><div class="islem">' + islem + '</div></div>';
  }).join('') || '<div class="kucuk">Oda yok.</div>';
}

function mesajlariCiz(liste) {
  $('#mesajListe').innerHTML = liste.map(m =>
    '<div class="liste-satir"><div><b>' + kacar(m.ad) + '</b> <span class="etiket gri">' + kacar(m.oda) + '</span>' +
    '<div>' + kacar(m.metin) + '</div><div class="kucuk">' + tarih(m.zaman) + '</div></div>' +
    '<div class="islem"><button class="mini kirmizi-dugme" data-msil="' + kacar(m.id) + '" data-moda="' + kacar(m.odaId) + '">Sil</button></div></div>'
  ).join('') || '<div class="kucuk">Mesaj yok.</div>';
}

// işlemler (olay devri)
document.body.addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.sil) { if (confirm(b.dataset.sil + ' kullanıcısı silinsin mi?')) { await api('/api/yonetim/kullanici-sil', { token, ad: b.dataset.sil }); toast('Kullanıcı silindi.'); durum(); } }
  else if (b.dataset.engel) { await api('/api/yonetim/kullanici-engel', { token, ad: b.dataset.engel, engelli: b.dataset.deger === '1' }); durum(); }
  else if (b.dataset.odasil) { if (confirm('Oda silinsin mi?')) { await api('/api/yonetim/oda-sil', { token, odaId: b.dataset.odasil }); toast('Oda silindi.'); durum(); } }
  else if (b.dataset.temizle) { if (confirm('Oda mesajları temizlensin mi?')) { await api('/api/yonetim/oda-temizle', { token, odaId: b.dataset.temizle }); toast('Oda temizlendi.'); durum(); } }
  else if (b.dataset.msil) { await api('/api/yonetim/mesaj-sil', { token, odaId: b.dataset.moda, mesajId: b.dataset.msil }); durum(); }
});

$('#duyuruGonder').onclick = async () => {
  const metin = $('#duyuruMetin').value.trim(); if (!metin) return;
  await api('/api/yonetim/duyuru', { token, metin });
  $('#duyuruMetin').value = ''; toast('Duyuru gönderildi.');
};

// başlangıç
if (token) panelAc(); else $('#yGiris').hidden = false;
