// Destek / direnç seviyeleri.
// Yöntem: fiyatın tepe ve dip yaptığı noktaları (pivot) bul, birbirine yakın
// olanları tek seviyede topla. Bir seviyeye ne kadar çok dokunulduysa o kadar güçlüdür.

import { atr } from "./indicators.js";

const PIVOT_SIDE = 3; // bir mumun tepe sayılması için solunda ve sağında kaç mumdan yüksek olması gerektiği

export function findLevels(candles, lookback = 300) {
  const c = candles.slice(-lookback);
  const price = c[c.length - 1].close;
  const vol = atr(candles, 14).at(-1) ?? price * 0.01;
  const tolerance = vol * 0.6; // bu mesafedeki dokunuşlar aynı seviye sayılır

  const pivots = [];
  for (let i = PIVOT_SIDE; i < c.length - PIVOT_SIDE; i++) {
    let isHigh = true;
    let isLow = true;
    for (let j = i - PIVOT_SIDE; j <= i + PIVOT_SIDE; j++) {
      if (j === i) continue;
      if (c[j].high >= c[i].high) isHigh = false;
      if (c[j].low <= c[i].low) isLow = false;
    }
    if (isHigh) pivots.push(c[i].high);
    if (isLow) pivots.push(c[i].low);
  }

  // Yakın pivotları kümele
  pivots.sort((a, b) => a - b);
  const clusters = [];
  for (const p of pivots) {
    const last = clusters[clusters.length - 1];
    if (last && p - last.max <= tolerance) {
      last.sum += p;
      last.count++;
      last.max = p;
    } else {
      clusters.push({ sum: p, count: 1, max: p });
    }
  }

  const levels = clusters
    .filter((k) => k.count >= 2) // en az 2 kez test edilmiş olsun
    .map((k) => ({ price: k.sum / k.count, touches: k.count }));

  const supports = levels.filter((l) => l.price < price).sort((a, b) => b.price - a.price).slice(0, 2);
  const resistances = levels.filter((l) => l.price > price).sort((a, b) => a.price - b.price).slice(0, 2);
  return { supports, resistances, price };
}
