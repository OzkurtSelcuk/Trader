// Oyun için rastgele, kimliği gizlenmiş geçmiş grafik getirir.
// Gizleme: fiyatlar "endeks"e çevrilir (ilk görünen kapanış = 100), hacim ölçeklenir,
// zaman damgaları sahte sıralı değerlerle değiştirilir. Hareketler birebir gerçektir.

const REST = "https://api.binance.com/api/v3";

// Binance'te listelenme tarihleri (bu tarihten öncesi istenmez)
const POOL = [
  { symbol: "BTCUSDT", since: "2017-09-01" },
  { symbol: "ETHUSDT", since: "2017-09-01" },
  { symbol: "BNBUSDT", since: "2017-12-01" },
  { symbol: "LTCUSDT", since: "2018-01-01" },
  { symbol: "XRPUSDT", since: "2018-06-01" },
  { symbol: "ADAUSDT", since: "2018-05-01" },
  { symbol: "LINKUSDT", since: "2019-02-01" },
  { symbol: "DOGEUSDT", since: "2019-08-01" },
  { symbol: "SOLUSDT", since: "2020-09-01" },
  { symbol: "AVAXUSDT", since: "2020-10-01" },
  { symbol: "DOTUSDT", since: "2020-09-01" },
];

const INTERVALS = [
  { code: "1h", secs: 3600, label: "1 saat" },
  { code: "4h", secs: 14400, label: "4 saat" },
];

export const HISTORY = 200; // başta gösterilen geçmiş mum sayısı
export const PLAY = 100;    // bölüm başına oynanacak mum sayısı (sınır)

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

export async function fetchRandomRound(exclude = []) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const coin = pick(POOL.filter((c) => !exclude.includes(c.symbol)));
    const iv = pick(INTERVALS);
    const total = HISTORY + PLAY;
    const from = Date.parse(coin.since);
    const to = Date.now() - (total * iv.secs + 30 * 86400) * 1000; // son 30 günü verme (çok tanıdık olur)
    const start = from + Math.random() * (to - from);

    const res = await fetch(`${REST}/klines?symbol=${coin.symbol}&interval=${iv.code}&startTime=${Math.floor(start)}&limit=${total}`);
    if (!res.ok) continue;
    const rows = await res.json();
    if (rows.length < total) continue;

    const real = rows.map((r) => ({ time: r[0], open: +r[1], high: +r[2], low: +r[3], close: +r[4], volume: +r[5] }));
    // Fiyatı sabit kalan (işlem görmeyen) dönemleri atla
    if (new Set(real.slice(-PLAY).map((c) => c.close)).size < PLAY / 2) continue;

    return {
      candles: disguise(real, iv.secs),
      reveal: {
        symbol: coin.symbol,
        interval: iv.label,
        from: real[HISTORY].time,          // oynanan kısmın başı
        to: real[real.length - 1].time,
        startPrice: real[HISTORY - 1].close,
        endPrice: real[real.length - 1].close,
      },
      intervalLabel: iv.label,
    };
  }
  throw new Error("Grafik alınamadı, tekrar dene.");
}

function disguise(real, secs) {
  const k = 100 / real[HISTORY - 1].close;
  const avgVol = real.slice(0, HISTORY).reduce((a, c) => a + c.volume, 0) / HISTORY || 1;
  const base = 946684800; // sahte başlangıç zamanı; eksende zaten gösterilmiyor
  return real.map((c, i) => ({
    time: base + i * secs,
    open: c.open * k,
    high: c.high * k,
    low: c.low * k,
    close: c.close * k,
    volume: (c.volume / avgVol) * 1000,
  }));
}
