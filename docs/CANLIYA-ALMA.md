# Canlıya alma rehberi

Bu rehberin sonunda:
- Site herkese açık bir adreste yayında olur: **https://ozkurtselcuk.github.io/blindtrade/**
- Oyuncular **Google ile giriş** yapar.
- **Günün meydan okumasında** herkes aynı 5 grafiği oynar (kişi başı tek hak) ve **Bugün** ile **Tüm zamanlar** (günlüklerin toplam getirisi) tablolarında yarışır.
- **Pratik** modu herkese açıktır ve tamamen tarayıcıda çalışır, sunucuya yük bindirmez.
- Oyun kuralları sunucuda çalıştığı için skor hilesi yapılamaz.

Hepsi ücretsiz. Toplam süre yaklaşık 20-30 dakika. Adımları **sırayla** yap.

> 🔒 **Gizli bilgiler:** Google "Client secret" ve Supabase "service_role / secret" anahtarı sadece
> Supabase paneline girilir. Kimseyle paylaşma, koda ya da GitHub'a yazma, bana da gönderme.
> Koda sadece **Project URL** ve **anon / publishable** anahtar yazılır. Bunlar herkese açık olacak şekilde tasarlanmıştır.

---

## A. Siteyi yayına al (GitHub Pages)

1. https://github.com/OzkurtSelcuk/blindtrade adresinde **Settings → Pages** sayfasını aç.
2. **Source:** "Deploy from a branch". **Branch:** `main`, klasör `/ (root)`. Sonra **Save** de.
3. 1-2 dakika bekle. Sayfanın üstünde adres görünür: `https://ozkurtselcuk.github.io/blindtrade/`
   - Analiz aracı: `.../blindtrade/`
   - Oyun: `.../blindtrade/oyun/`

Bu noktada site yayında, oyun misafir modda çalışır. Aşağıdaki adımlar giriş ve ortak tabloyu açar.

## B. Supabase projesi

1. https://supabase.com adresinde **Start your project** de ve GitHub ile giriş yap.
2. **New project** oluştur:
   - Name: `tredar`
   - Database Password: güçlü bir şifre belirle ve kaydet
   - Region: **Central EU (Frankfurt)**
3. Proje hazır olunca **SQL Editor → New query** aç, `supabase/migrations/20261128000000_game.sql` dosyasının içeriğini yapıştır ve **Run** de.
4. Proje adresini not al: `https://PROJE_KODUN.supabase.co`. `PROJE_KODUN` kısmı aşağıda lazım olacak.

## C. Giriş yöntemleri (GitHub ve/veya Google)

İkisinden birini ya da ikisini birden açabilirsin. **GitHub** 5 dakikada kurulur (test için ideal),
**Google** daha uzun sürer ama oyuncuların neredeyse hepsinin Google hesabı vardır.
Hangilerini açtıysan `js/config.js` içindeki `AUTH_PROVIDERS` listesine yaz (E adımı).

### C0. GitHub ile giriş
1. GitHub'da **Settings → Developer settings → OAuth Apps → New OAuth App** (doğrudan: https://github.com/settings/applications/new)
   - Application name: `BlindTrade`
   - Homepage URL: `https://ozkurtselcuk.github.io/blindtrade/`
   - Authorization callback URL: `https://PROJE_KODUN.supabase.co/auth/v1/callback`
   - **Register application** de.
2. Açılan sayfada **Client ID**'yi kopyala. **Generate a new client secret** ile bir secret üret ve kopyala (sadece bir kez gösterilir).
3. Supabase → **Authentication → Sign In / Providers → GitHub** → **Enable**, Client ID ve Client Secret'ı yapıştır → **Save**.
4. Aşağıdaki **C2-2** adımını (URL Configuration) da yap.

### C1. Google Cloud tarafı
1. https://console.cloud.google.com adresine git ve üstteki proje seçiciden **New Project** ile `BlindTrade` adında bir proje oluştur.
2. **APIs & Services → OAuth consent screen** (yeni arayüzde **Google Auth Platform**) sayfasını aç:
   - App name: `BlindTrade`, support email: kendi e-postan
   - Audience: **External**
   - Privacy policy link: `https://ozkurtselcuk.github.io/blindtrade/gizlilik/`
   - Application home page: `https://ozkurtselcuk.github.io/blindtrade/`
   - Kaydet. Sonra **Audience** bölümünde **Publish app** de.
     ⚠ Bunu yapmazsan sadece "test kullanıcısı" olarak eklediğin kişiler giriş yapabilir.
3. **Clients → Create client** sayfasında:
   - Application type: **Web application**
   - **Authorized JavaScript origins:**
     - `https://ozkurtselcuk.github.io`
     - `http://localhost:8000`
   - **Authorized redirect URIs:**
     - `https://PROJE_KODUN.supabase.co/auth/v1/callback`
   - **Create** de ve çıkan **Client ID** ile **Client secret** değerlerini kopyala.

### C2. Supabase tarafı
1. **Authentication → Sign In / Providers → Google** sayfasını aç: **Enable** et, Client ID ve Client secret'ı yapıştır, **Save** de. (Sadece Google kullanıyorsan.)
2. **Authentication → URL Configuration** sayfasında:
   - **Site URL:** `https://ozkurtselcuk.github.io/blindtrade/oyun/`
   - **Redirect URLs** listesine ekle:
     - `https://ozkurtselcuk.github.io/blindtrade/**`
     - `http://localhost:8000/**`

## D. Oyun sunucusunu yükle

Git Bash'i proje klasöründe aç (`cd ~/Desktop/Tredar`) ve sırayla çalıştır:

```bash
npx supabase login
```
Tarayıcı açılır, onayla.

```bash
npx supabase link --project-ref PROJE_KODUN
```
Veritabanı şifresini sorarsa B2'de belirlediğin şifreyi gir.

```bash
npx supabase secrets set DAILY_SECRET=$(openssl rand -hex 32)
```
Bu komut rastgele, uzun bir gizli değer üretir ve sadece Supabase'e kaydeder. Değeri görmen ya da saklaman gerekmez.
Kod herkese açık olduğu için bu gizli değer olmadan herkes yarının günlük grafiklerini önceden hesaplayabilirdi.
⚠ Bu değeri meydan okuma başladıktan sonra **değiştirme**: o günün grafikleri yarıda farklılaşabilir. Bir sızıntı olursa değiştir; ertesi günden itibaren yeni grafikler gelir.

```bash
npx supabase functions deploy tredar-game --no-verify-jwt --use-api
```
Sonunda "Deployed Functions" yazmalı.

## E. Siteyi sunucuya bağla

1. Supabase panelinde **Project Settings → API Keys** sayfasını aç (ya da üstteki **Connect** butonuna bas).
2. **Project URL** ve **anon / publishable** anahtarı `js/config.js` dosyasına yaz:

```js
export const SUPABASE_URL = "https://PROJE_KODUN.supabase.co";
export const SUPABASE_ANON_KEY = "eyJ...";   // veya "sb_publishable_..."
export const AUTH_PROVIDERS = ["github"];    // açtığın yöntemler: ["github"], ["google"] ya da ["google", "github"]
```

3. Değişikliği GitHub'a gönder (ya da bu iki değeri bana yaz, ben eklerim):

```bash
git add js/config.js
```
```bash
git commit -m "Connect Supabase"
```
```bash
git push
```

1-2 dakika sonra `https://ozkurtselcuk.github.io/blindtrade/oyun/` adresinde **"Google ile giriş yap ve yarış"** butonu görünür.

---

## Sorun giderme

| Belirti | Çözüm |
|---|---|
| Google butonu görünmüyor, "Yerel mod" yazıyor | `js/config.js` boş, ya da değişiklik henüz GitHub'a gönderilmedi (E adımı). |
| Google'da "redirect_uri_mismatch" hatası | C1-3'teki redirect URI tam olarak `https://PROJE_KODUN.supabase.co/auth/v1/callback` olmalı. |
| Google'da "Access blocked / app not verified" | C1-2'de **Publish app** yapılmamış. |
| Girişten sonra localhost'a ya da yanlış sayfaya dönüyor | C2-2'deki Site URL ve Redirect URLs adreslerini kontrol et. |
| "Günün meydan okuması henüz hazır değil" | `DAILY_SECRET` ayarlanmamış (D adımındaki `secrets set` komutu). Ayarladıktan sonra fonksiyonu tekrar yükle. |
| "Sunucuya ulaşılamadı" | Fonksiyon yüklenmemiş (D adımı) ya da Project URL yanlış. |
| "Sunucu hatası" | Supabase panelinde **Edge Functions → tredar-game → Logs** sayfasındaki hatayı oku. Tablolar eksikse B3'ü tekrarla. |
| Oyun sayfası açılıyor ama grafik gelmiyor (GitHub Pages) | Projede `.nojekyll` dosyası olmalı. Bu dosya `_shared` klasörünün yayınlanmasını sağlar. |
| Ücretsiz projede ilk istek yavaş / hata | Uzun süre kullanılmayan ücretsiz projeler uyku moduna geçer. Panelden **Restore** de. |

## Nasıl çalışır?

- **Giriş:** Supabase Auth + Google. Tarayıcı, oturum anahtarını her istekte sunucuya gönderir. Sunucu kimliği doğrular.
- **Günün meydan okuması:** Grafikler sunucudaki gizli değer (`DAILY_SECRET`) + tarih + bölüm numarasından üretilir ve `daily_rounds` tablosunda saklanır. Böylece herkes birebir aynı veriyi alır. Gün Türkiye saatiyle gece yarısı değişir. Kişi başı tek hak kuralını veritabanındaki benzersizlik kuralı (`games_daily_once`) uygular.
- **Lider tabloları:** "Bugün" günün meydan okumasındaki skorları gösterir. "Tüm zamanlar" her oyuncunun günlük meydan okumalardaki **toplam getirisini** gösterir (`daily_totals` görünümü). Böylece tek bir şanslı gün değil, istikrar kazanır.
- **Hile koruması:** Gelecekteki mumlar tarayıcıya hiç gönderilmez. İşlemler ve skor sunucuda hesaplanır. `games` ve `daily_rounds` tablolarına tarayıcıdan erişilemez. `scores` tablosunu herkes okuyabilir ama sadece sunucu yazabilir.
- **Veritabanı boyutu:** Pratik oyunlar sunucuya hiç yazılmaz. Biten günlük oyunlardan grafik verisi silinir, sadece sonuç kalır. Grafik `daily_rounds` tablosunda günde bir kez saklanır. 2 günden eski yarım oyunlar otomatik silinir.
- **Gizlilik / KVKK:** `gizlilik/` sayfası var. Oyuncu "Hesabımı sil" ile hesabını ve tüm verilerini kalıcı olarak silebilir.
- **Misafirler:** Giriş yapmadan pratik yapılabilir. Kurallar aynıdır, sadece tarayıcıda çalışır ve skor o tarayıcıda kalır.
