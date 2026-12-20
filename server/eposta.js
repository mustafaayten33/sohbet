// E-posta gönderimi. Gerçek gönderim için server/veri/eposta-ayar.json dosyası
// oluşturulur (SMTP bilgileri). Dosya yoksa "geliştirme modu" çalışır: doğrulama
// kodları konsola ve server/veri/gonderilen-kodlar.log dosyasına yazılır.
//
// eposta-ayar.json örneği:
// { "host": "smtp.gmail.com", "port": 587, "secure": false,
//   "user": "adresiniz@gmail.com", "pass": "uygulama-sifresi", "from": "Sohbet <adresiniz@gmail.com>" }
'use strict';

const fs = require('fs');
const path = require('path');
const LOG = path.join(__dirname, 'veri', 'gonderilen-kodlar.log');

let smtp = null;
try { smtp = JSON.parse(fs.readFileSync(path.join(__dirname, 'veri', 'eposta-ayar.json'), 'utf8')); } catch (e) { smtp = null; }
// Ortam değişkenleri (Render/sunucu) — dosya yoksa bunlar kullanılır. Canlı yayında
// gizli dosya bulunmadığından SMTP ayarları buradan verilir.
if (!smtp && process.env.SMTP_HOST) {
  smtp = {
    host: process.env.SMTP_HOST,
    port: parseInt(process.env.SMTP_PORT || '587', 10),
    secure: String(process.env.SMTP_SECURE).toLowerCase() === 'true',
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
    from: process.env.SMTP_FROM || process.env.SMTP_USER
  };
}

async function gonder(adres, konu, metin) {
  if (smtp && smtp.host) {
    try {
      const nodemailer = require('nodemailer');
      const t = nodemailer.createTransport({
        host: smtp.host, port: smtp.port || 587, secure: !!smtp.secure,
        auth: { user: smtp.user, pass: smtp.pass }
      });
      await t.sendMail({ from: smtp.from || smtp.user, to: adres, subject: konu, text: metin });
      return true;
    } catch (e) {
      console.error('SMTP gönderim hatası:', e.message, '(geliştirme moduna düşülüyor)');
    }
  }
  const satir = '[' + new Date().toISOString() + '] -> ' + adres + ' | ' + konu + ' | ' + metin;
  console.log('\n=== E-POSTA (geliştirme modu — gerçek gönderim kapalı) ===\n' + satir + '\n');
  try { fs.mkdirSync(path.dirname(LOG), { recursive: true }); fs.appendFileSync(LOG, satir + '\n'); } catch (e) {}
  return false;
}

module.exports = { gonder, gercekMi: () => !!(smtp && smtp.host) };
