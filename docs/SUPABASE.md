# Ortak lider tablosu kurulumu (Supabase)

Bu adımlardan sonra oyun **çevrimiçi** çalışır. Herkes aynı lider tablosunu görür.
Oyun kuralları sunucuda çalıştığı için skor hilesi yapılamaz:
- Grafiği sunucu seçer ve mumları tek tek gönderir. Gelecekteki mumlar tarayıcıya hiç gelmez.
- İşlemleri sunucu hesaplar. Skoru tabloya sadece sunucu yazabilir.

Ücretsiz plan yeterlidir. Toplam süre yaklaşık 10 dakika.

---

## 1. Hesap ve proje

1. https://supabase.com adresine git, **Start your project** ile GitHub hesabınla giriş yap.
2. **New project**:
   - Name: `tredar`
   - Database Password: güçlü bir şifre belirle ve bir yere kaydet
   - Region: **Central EU (Frankfurt)**. Türkiye'ye yakın, Binance verisine de sorunsuz erişir.
3. Projenin hazırlanmasını bekle (1-2 dakika).

## 2. Veritabanı tabloları

1. Soldaki menüden **SQL Editor** sayfasına git ve **New query** de.
2. Projedeki `supabase/migrations/20261128000000_game.sql` dosyasının içeriğini yapıştır.
3. **Run** de. "Success. No rows returned" görmelisin.

## 3. Oyun sunucusunu yükle

Git Bash'i proje klasöründe aç (`cd ~/Desktop/Tredar`) ve sırayla çalıştır:

```bash
npx supabase login
```
Tarayıcı açılır, onayla.

```bash
npx supabase link --project-ref PROJE_KODUN
```
`PROJE_KODUN`, proje adresindeki koddur. Örneğin adres `https://abcdefgh.supabase.co` ise kod `abcdefgh` olur.
Komut veritabanı şifresini sorarsa 1. adımda belirlediğin şifreyi gir.

```bash
npx supabase functions deploy tredar-game --no-verify-jwt --use-api
```
Sonunda "Deployed Functions" yazmalı.

## 4. Oyunu sunucuya bağla

1. Supabase panelinde **Project Settings → API Keys** sayfasına git (ya da üstteki **Connect** butonuna bas).
2. **Project URL** ve **anon / publishable** anahtarını kopyala.
3. `js/config.js` dosyasına yapıştır:

```js
export const SUPABASE_URL = "https://abcdefgh.supabase.co";
export const SUPABASE_ANON_KEY = "eyJ...";   // veya "sb_publishable_..."
```

Bu iki değer herkese açık olacak şekilde tasarlanmıştır, GitHub'a gönderilebilir.
**`service_role` / `secret` anahtarını asla bu dosyaya yazma.**

## 5. Dene

Oyunu aç (`http://localhost:8000/game.html`). Açılış ekranında
**"🌍 Çevrimiçi: skorun herkesin gördüğü lider tablosuna yazılır"** yazmalı.

---

## Sorun giderme

| Belirti | Çözüm |
|---|---|
| "💻 Yerel mod" yazıyor | `js/config.js` dosyasındaki iki değer boş ya da hatalı. |
| "Sunucuya ulaşılamadı" | Proje URL'si yanlış veya fonksiyon yüklenmemiş (3. adım). |
| "Sunucu hatası" | Supabase panelinde **Edge Functions → tredar-game → Logs** sayfasındaki hatayı oku. Tablolar oluşmamışsa 2. adımı tekrarla. |
| Ücretsiz projede ilk istek yavaş | Uzun süre kullanılmayan ücretsiz projeler uyku moduna geçer. Panelden **Restore** de. |

## Nasıl çalışır?

- `supabase/functions/_shared/`: oyun kuralları (`core.js`), işlem hesapları (`engine.js`), grafik seçme ve gizleme (`deal.js`). Aynı dosyalar yerel modda tarayıcıda da kullanılır.
- `supabase/functions/tredar-game/index.ts`: sunucu. Oyun durumunu `games` tablosunda saklar, biten oyunun skorunu `scores` tablosuna yazar.
- `games` tablosuna tarayıcıdan erişilemez. `scores` tablosunu herkes okuyabilir ama sadece sunucu yazabilir.
