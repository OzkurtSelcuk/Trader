# BlindTrade

İndikatör bilmeyen trader'lar için sade dilde teknik analiz aracı.
Kripto paraların grafiğini çizer, RSI, MACD, EMA, Bollinger ve hacim göstergelerini hesaplar
ve sonucu "Aşırı alım bölgesi, geri çekilme ihtimali artıyor" gibi anlaşılır cümlelerle anlatır.

> Yatırım tavsiyesi değildir.

🌐 **Canlı:** https://ozkurtselcuk.github.io/blindtrade/ · 🎮 **Oyun:** https://ozkurtselcuk.github.io/blindtrade/oyun/
(Yayına alma ve Google girişi kurulumu: [docs/CANLIYA-ALMA.md](docs/CANLIYA-ALMA.md))

## Özellikler

- **Sade dilde gösterge kartları:** RSI, MACD, trend (EMA), Bollinger, hacim, destek/direnç ve genel görünüm
- **Grafikte sinyal işaretleri:** RSI aşırı alım/satım ve MACD kesişmeleri; üzerine gelince ne olduğunu anlatır
- **Otomatik destek/direnç çizgileri:** kaç kez test edildikleriyle birlikte
- **Korku & Açgözlülük Endeksi:** tüm kripto piyasasının genel ruh hali
- **Coin arama ve favoriler:** Binance'teki tüm USDT pariteleri, hacme göre sıralı
- **Risk hesaplayıcı:** bakiye ve risk yüzdesine göre pozisyon büyüklüğü, otomatik stop (destek/direnç veya oynaklık), 1:2 ve 1:3 hedefler; grafikte çizgilerle gösterir
- **Alarmlar:** fiyat seviyesi veya sinyal (RSI, MACD) için tarayıcı bildirimi ve ses. Sayfa açıkken çalışır.

## 🎮 Oyun (`oyun/`)

Gerçek geçmiş grafiklerde sanal parayla kaldıraçlı işlem oyunu.

- $10.000 sanal parayla başlanır, **5 bölüm** oynanır. Her bölümde rastgele bir coinin rastgele bir dönemi gelir ve **100 mum** ilerlenir.
- Long / Short, 1x–50x kaldıraç, stop ve hedef. Tasfiye, işlem ücreti ve fiyat boşlukları (gap) gerçekçi şekilde hesaplanır.
- **Hile önleme:** fiyatlar endekse çevrilir (başlangıç = 100), tarih ekseni ve coin adı gizlenir, zaman damgaları sahte değerlerle değiştirilir. Coin ve tarih bölüm sonunda açıklanır.
- **Google ile giriş** yapan oyuncular yarışır:
  - **📅 Günün meydan okuması:** her gün herkes aynı 5 grafiği oynar, kişi başı tek hak. "Bugün" tablosu ve "Tüm zamanlar" (günlüklerin toplam getirisi) tablosu.
  - Kurallar sunucuda (Supabase) çalışır. Gelecekteki mumlar tarayıcıya hiç gelmez, bu yüzden skor hilesi yapılamaz.
- **🎲 Pratik:** rastgele grafikler, sınırsız deneme, giriş gerekmez. Tamamen tarayıcıda çalışır; skor sadece o tarayıcıda tutulur.
- **İleri sarma:** mum mum, +5, +20, +1 gün veya bölüm sonuna kadar. Pozisyon kapanırsa o mumda durur.
- **Gizlilik:** [gizlilik/](gizlilik/index.html) (KVKK). Oyuncular "Hesabımı sil" ile tüm verilerini silebilir.
- Supabase ayarlanmamışsa (`js/config.js` boş) oyun tamamen yerel modda çalışır.

## Çalıştırma

Kurulum gerekmez, sadece Python yeterli. Proje klasöründe:

```bash
python -m http.server 8000
```

Sonra tarayıcıda http://localhost:8000 adresini aç.

(`index.html`'e çift tıklayarak açmak çalışmaz; tarayıcı JS modüllerini yerel dosyadan yüklemez.)

## Testler

Oyun motoru, kurallar ve günün meydan okuması için 46 otomatik test vardır (Node.js gerekir, internet bağlantısı lazım: günlük testler Binance'ten gerçek veri çeker):

```bash
npm test
```

| Dosya | Neyi kontrol eder |
|---|---|
| `tests/engine.test.mjs` | Tasfiye, stop/hedef, fiyat boşluğu (gap), işlem ücreti |
| `tests/core.test.mjs` | Bölüm/mum sınırları, bitmiş oyunda işlem yasağı, takma ad kısaltma |
| `tests/daily.test.mjs` | Herkese aynı grafik, gizli değer olmadan tahmin edilemezlik |

## Veri

[Binance herkese açık API](https://developers.binance.com/docs/binance-spot-api-docs): ücretsizdir ve API anahtarı gerektirmez.
Geçmiş mumlar REST ile, canlı fiyat WebSocket ile gelir.

## Dosyalar

| Dosya | Görevi |
|---|---|
| `js/binance.js` | Binance'ten mum verisi çekme ve canlı akış |
| `js/indicators.js` | İndikatör hesapları (SMA, EMA, RSI, MACD, Bollinger) |
| `js/signals.js` | Gösterge değerlerini sade Türkçe yorumlara çevirme |
| `js/markers.js` | Grafikteki sinyal işaretleri |
| `js/levels.js` | Destek / direnç seviyesi bulma |
| `js/feargreed.js` | Korku & Açgözlülük Endeksi ([alternative.me](https://alternative.me/crypto/fear-and-greed-index/)) |
| `js/picker.js` | Coin arama ve favoriler |
| `js/alarms.js` | Fiyat ve sinyal alarmları |
| `js/risk.js` | Risk hesaplayıcı (pozisyon büyüklüğü, stop, hedefler) |
| `supabase/functions/_shared/engine.js` | Oyun: kaldıraçlı işlem hesapları (tasfiye, stop, hedef, ücret) |
| `supabase/functions/_shared/core.js` | Oyun: kurallar ve durum (sunucu ve tarayıcı ortak) |
| `supabase/functions/_shared/deal.js` | Oyun: rastgele geçmiş grafik seçme ve gizleme |
| `supabase/functions/tredar-game/index.ts` | Oyun sunucusu (Supabase Edge Function) |
| `supabase/migrations/` | Veritabanı tabloları |
| `js/config.js` | Supabase bağlantı bilgileri (boşsa yerel mod) |
| `js/auth.js` | Google ile giriş (Supabase Auth) |
| `js/game/backend.js` | Oyun: yerel / çevrimiçi mod seçimi |
| `js/game/leaderboard.js` | Oyun: yerel lider tablosu |
| `js/game/game.js` | Oyun: arayüz |
| `js/storage.js` | Tercihleri tarayıcıda saklama |
| `js/app.js` | Grafik ve arayüz |
| `css/style.css` | Görünüm |

Grafik: [TradingView Lightweight Charts](https://github.com/tradingview/lightweight-charts) (ücretsiz, açık kaynak).
