# BioSohbet — Çapraz Platform Gerçek Zamanlı Sohbet

Tek bir web/PWA arayüzü + Node.js WebSocket sunucusu. **Windows, Mac, Android ve iPhone**'da
(tarayıcıdan veya "ana ekrana ekle" ile uygulama gibi) aynı anda çalışır. Tek Node süreci
yaklaşık **1000 eşzamanlı kullanıcıyı** rahat taşır.

## Özellikler
- **Kayıt**: kullanıcı adı + **telefon** + **e-posta** + parola
- **E-posta doğrulama**: 6 haneli kod (SMTP ayarlanınca gerçek e-posta; ayarlanmadan konsola yazılır)
- **Giriş** (parola `scrypt` ile saklanır)
- **Gerçek zamanlı mesajlaşma**: herkese açık grup odaları + birebir (DM) sohbet
- Çevrimiçi listesi, "yazıyor…" göstergesi, katılım/ayrılış bildirimleri, mesaj geçmişi
- **Yönetim paneli** (`/yonetim.html`): kullanıcıları/odaları/mesajları görüntüleme ve yönetme (engelleme, silme, oda temizleme, duyuru)
- **PWA**: telefonda/masaüstünde kurulabilir

## Çalıştırma (yerel)
1. `baslat.bat` dosyasına çift tıklayın **veya** şu komutu çalıştırın:
   ```
   cd server
   node server.js
   ```
2. Tarayıcıdan açın: **http://localhost:8080**
3. Yönetim paneli: **http://localhost:8080/yonetim.html**

> Not: Taşınabilir Node.js `C:\Users\Hp\dev-tools\node-v20.18.0-win-x64` altındadır; `baslat.bat` onu otomatik kullanır.

## Yönetici
`server/server.js` içindeki **yönetici e-postası** ile doğrulanan hesap yönetici olur
(varsayılan: `9293054@gmail.com`). İsterseniz `server/veri/yonetici.json` dosyasıyla değiştirin:
```json
{ "eposta": "sizin@eposta.com" }
```

## Gerçek e-posta gönderimi (SMTP)
Varsayılan olarak doğrulama kodları **sunucu konsoluna** ve `server/veri/gonderilen-kodlar.log`
dosyasına yazılır. Gerçek e-posta için `server/veri/eposta-ayar.json` oluşturun ve bir kez
`npm install nodemailer` çalıştırın:
```json
{
  "host": "smtp.gmail.com", "port": 587, "secure": false,
  "user": "adresiniz@gmail.com", "pass": "uygulama-sifresi",
  "from": "Sohbet <adresiniz@gmail.com>"
}
```
(Gmail için "Uygulama Şifresi" oluşturmanız gerekir.)

## İnternette yayınlama (gerçek kullanıcılar için)
Uygulamanın internetten erişilebilmesi için sunucunun bir yerde yayınlanması gerekir
(VPS, Render, Railway, Fly.io vb.). `PORT` ortam değişkeni ile port verilebilir.
WebSocket aynı adres üzerinden çalışır; HTTPS arkasında `wss://` otomatik kullanılır.

## Yapı
```
Sohbet/
  server/        Node.js sunucu (server.js, eposta.js, veri/)
  public/        Web arayüzü (index.html, app.js, style.css, yonetim.*, PWA dosyaları)
  baslat.bat     Windows başlatma betiği
```

## Teknik
- Sunucu: Node.js + `ws` (WebSocket). Veriler `server/veri/veri.json` içinde tutulur.
- Parola: `scrypt`; oturumlar bellek içi token ile.
- Bağımlılık: yalnızca `ws` (saf JS, derleme gerektirmez).
