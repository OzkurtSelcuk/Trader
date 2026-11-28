# Tredar

İndikatör bilmeyen trader'lar için sade dilde teknik analiz aracı.
Kripto paraların grafiğini çizer, RSI, MACD, EMA, Bollinger ve hacim göstergelerini hesaplar
ve sonucu "Aşırı alım bölgesi, geri çekilme ihtimali artıyor" gibi anlaşılır cümlelerle anlatır.

> Yatırım tavsiyesi değildir.

## Çalıştırma

Kurulum gerekmez, sadece Python yeterli. Proje klasöründe:

```bash
python -m http.server 8000
```

Sonra tarayıcıda http://localhost:8000 adresini aç.

(`index.html`'e çift tıklayarak açmak çalışmaz; tarayıcı JS modüllerini yerel dosyadan yüklemez.)

## Veri

[Binance herkese açık API](https://developers.binance.com/docs/binance-spot-api-docs): ücretsizdir ve API anahtarı gerektirmez.
Geçmiş mumlar REST ile, canlı fiyat WebSocket ile gelir.

## Dosyalar

| Dosya | Görevi |
|---|---|
| `js/binance.js` | Binance'ten mum verisi çekme ve canlı akış |
| `js/indicators.js` | İndikatör hesapları (SMA, EMA, RSI, MACD, Bollinger) |
| `js/signals.js` | Gösterge değerlerini sade Türkçe yorumlara çevirme |
| `js/app.js` | Grafik ve arayüz |
| `css/style.css` | Görünüm |

Grafik: [TradingView Lightweight Charts](https://github.com/tradingview/lightweight-charts) (ücretsiz, açık kaynak).
