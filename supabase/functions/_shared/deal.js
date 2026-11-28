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

// Tohumlu rastgele sayı üreteci: aynı tohum her zaman aynı sırayı verir.
// Günün meydan okumasında herkese aynı grafiklerin gelmesi bununla sağlanır.
export function seededRandom(seedText) {
  let h = 1779033703 ^ seedText.length;
  for (let i = 0; i < seedText.length; i++) {
    h = Math.imul(h ^ seedText.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    // mulberry32
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Günün meydan okuması için bölüm: gizli değer + tarih + bölüm numarasından türetilir, herkes için aynıdır.
// secret: sadece sunucunun bildiği gizli değer (DAILY_SECRET). Kod herkese açık olduğu için bu olmazsa
// herkes yarının grafiklerini önceden hesaplayabilirdi.
// "Bugün" yerine meydan okuma tarihi referans alınır ki gün içinde değişmesin.
export function dealDailyRound(date, round, exclude = [], secret) {
  if (!secret || String(secret).length < 16) throw new Error("Günlük meydan okuma için gizli değer (DAILY_SECRET) ayarlanmamış.");
  return dealRandomRound(exclude, {
    rng: seededRandom(`tredar-daily:${secret}:${date}:${round}`),
    now: Date.parse(`${date}T00:00:00Z`),
    strict: true,
  });
}

// Döner: { symbol, code, secs, label, real: [[zaman, açılış, yüksek, düşük, kapanış, hacim], ...] }
// strict: ağ hatasında başka grafiğe geçme, hata ver (günlükte herkes aynı grafiği almalı)
export async function dealRandomRound(exclude = [], { rng = Math.random, now = Date.now(), strict = false } = {}) {
  const total = HISTORY + PLAY;
  const pickR = (arr) => arr[Math.floor(rng() * arr.length)];
  for (let attempt = 0; attempt < 8; attempt++) {
    const pool = POOL.filter((c) => !exclude.includes(c.symbol));
    const coin = pickR(pool.length ? pool : POOL);
    const iv = pickR(INTERVALS);
    const from = Date.parse(coin.since);
    const to = now - (total * iv.secs + 30 * 86400) * 1000; // son 30 günü verme (çok tanıdık olur)
    const start = Math.floor(from + rng() * (to - from));

    let rows;
    try {
      rows = await klines(`/api/v3/klines?symbol=${coin.symbol}&interval=${iv.code}&startTime=${start}&limit=${total}`);
    } catch (e) {
      if (strict) throw new Error("Grafik verisi alınamadı, biraz sonra tekrar dene.");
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
