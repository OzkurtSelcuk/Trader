// Rastgele geçmiş grafik seçme ve gizleme.
// Hem tarayıcıda (yerel mod) hem Supabase sunucusunda (çevrimiçi mod) çalışır.

// data-api.binance.vision: Binance'in sadece piyasa verisi sunan adresi.
// api.binance.com bazı sunucu bölgelerinden (ör. ABD) engellenebildiği için önce bunu dene.
const HOSTS = ["https://data-api.binance.vision", "https://api.binance.com"];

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

async function klines(path) {
  let lastErr;
  for (const host of HOSTS) {
    try {
      const res = await fetch(host + path);
      if (res.ok) return await res.json();
      lastErr = new Error(`Binance ${res.status}`);
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr;
}

// Döner: { symbol, code, secs, label, real: [[zaman, açılış, yüksek, düşük, kapanış, hacim], ...] }
export async function dealRandomRound(exclude = []) {
  const total = HISTORY + PLAY;
  for (let attempt = 0; attempt < 6; attempt++) {
    const pool = POOL.filter((c) => !exclude.includes(c.symbol));
    const coin = pick(pool.length ? pool : POOL);
    const iv = pick(INTERVALS);
    const from = Date.parse(coin.since);
    const to = Date.now() - (total * iv.secs + 30 * 86400) * 1000; // son 30 günü verme (çok tanıdık olur)
    const start = Math.floor(from + Math.random() * (to - from));

    let rows;
    try {
      rows = await klines(`/api/v3/klines?symbol=${coin.symbol}&interval=${iv.code}&startTime=${start}&limit=${total}`);
    } catch {
      continue;
    }
    if (!Array.isArray(rows) || rows.length < total) continue;
    const real = rows.map((r) => [r[0], +r[1], +r[2], +r[3], +r[4], +r[5]]);
    // Fiyatı neredeyse hiç kıpırdamayan dönemleri atla
    if (new Set(real.slice(-PLAY).map((c) => c[4])).size < PLAY / 2) continue;
    return { symbol: coin.symbol, code: iv.code, secs: iv.secs, label: iv.label, real };
  }
  throw new Error("Grafik alınamadı, tekrar dene.");
}

// Gerçek mumları kimliği gizlenmiş hale getirir: fiyat endeksi (ilk görünen kapanış = 100),
// ölçeklenmiş hacim ve sahte zaman damgaları. Hareketler birebir aynıdır.
export function disguise(real, secs) {
  const k = 100 / real[HISTORY - 1][4];
  let vol = 0;
  for (let i = 0; i < HISTORY; i++) vol += real[i][5];
  const avgVol = vol / HISTORY || 1;
  const base = 946684800; // sahte başlangıç; eksende zaten gösterilmiyor
  return real.map((c, i) => ({
    time: base + i * secs,
    open: c[1] * k,
    high: c[2] * k,
    low: c[3] * k,
    close: c[4] * k,
    volume: (c[5] / avgVol) * 1000,
  }));
}
