// Grafikte geçmiş sinyalleri işaretler: RSI aşırı alım/satım girişleri ve MACD kesişmeleri.
// Her olay: { time, position, color, shape, text, detail }

import { rsi, macd } from "./indicators.js";

const GREEN = "#22c55e";
const RED = "#ef4444";

export function findSignalEvents(candles) {
  const closes = candles.map((c) => c.close);
  const r = rsi(closes, 14);
  const m = macd(closes);
  const events = [];

  // Son mum henüz kapanmadığı için sinyal sayılmaz
  for (let i = 1; i < candles.length - 1; i++) {
    const time = candles[i].time;

    if (r[i - 1] != null && r[i - 1] >= 30 && r[i] < 30)
      events.push({ time, position: "belowBar", color: GREEN, shape: "arrowUp", text: "RSI",
        detail: `RSI ${r[i].toFixed(0)} ile aşırı satım bölgesine girdi. Fiyat kısa sürede çok düştü; tepki yükselişi gelebilir.` });
    if (r[i - 1] != null && r[i - 1] <= 70 && r[i] > 70)
      events.push({ time, position: "aboveBar", color: RED, shape: "arrowDown", text: "RSI",
        detail: `RSI ${r[i].toFixed(0)} ile aşırı alım bölgesine girdi. Fiyat kısa sürede çok yükseldi; geri çekilme gelebilir.` });

    const prev = m.line[i - 1] != null && m.signal[i - 1] != null ? m.line[i - 1] - m.signal[i - 1] : null;
    const now = m.line[i] != null && m.signal[i] != null ? m.line[i] - m.signal[i] : null;
    if (prev != null && now != null) {
      if (prev <= 0 && now > 0)
        events.push({ time, position: "belowBar", color: GREEN, shape: "circle", text: "MACD",
          detail: "MACD çizgisi sinyal çizgisini yukarı kesti: yükselişe dönüşün erken işareti." });
      if (prev >= 0 && now < 0)
        events.push({ time, position: "aboveBar", color: RED, shape: "circle", text: "MACD",
          detail: "MACD çizgisi sinyal çizgisini aşağı kesti: düşüşe dönüşün erken işareti." });
    }
  }
  return events;
}
