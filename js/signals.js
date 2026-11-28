// İndikatör değerlerini indikatör bilmeyen birinin anlayacağı dile çevirir.
// Her sinyal: { name, value, tone: "bull" | "bear" | "neutral", title, text, info }
// tone: bull = yükseliş yönlü, bear = düşüş yönlü, neutral = belirsiz/nötr

import { rsi, macd, bollinger, ema, sma } from "./indicators.js";
import { findLevels } from "./levels.js";

const last = (arr, back = 0) => arr[arr.length - 1 - back];
// 1'den küçük sayılarda (DOGE gibi) ondalıkları kesmemek için anlamlı basamak kullan
const fmt = (n, d = 2) => {
  if (n == null) return "-";
  if (Math.abs(n) < 1 && n !== 0) return n.toLocaleString("tr-TR", { maximumSignificantDigits: 4 });
  return n.toLocaleString("tr-TR", { maximumFractionDigits: d });
};

export function analyze(candles) {
  const closes = candles.map((c) => c.close);
  const volumes = candles.map((c) => c.volume);
  const price = last(closes);
  const levels = findLevels(candles);

  const signals = [
    rsiSignal(closes),
    macdSignal(closes),
    trendSignal(closes, price),
    bollingerSignal(closes, price),
    volumeSignal(volumes, closes),
    levelSignal(levels, price),
  ];

  return { signals, summary: summarize(signals), levels };
}

function levelSignal({ supports, resistances }, price) {
  const s = supports[0];
  const r = resistances[0];
  const dist = (lvl) => (Math.abs(lvl.price - price) / price) * 100;
  const pct = (n) => `%${n.toFixed(1).replace(".", ",")}`;
  const base = {
    name: "Destek / Direnç",
    value: `${s ? fmt(s.price) : "-"} / ${r ? fmt(r.price) : "-"}`,
    info: "Destek, fiyatın geçmişte düşerken birkaç kez durup geri döndüğü seviyedir; alıcılar burada devreye girer. Direnç ise yükselirken takıldığı seviyedir; satıcılar burada çıkar. Grafikte kesikli çizgilerle gösterilir. Bir seviye kırılırsa genelde rolü değişir (kırılan direnç desteğe dönüşür).",
  };
  const parts = [];
  if (s) parts.push(`En yakın destek ${fmt(s.price)} (${pct(dist(s))} aşağıda, ${s.touches} kez test edildi).`);
  else parts.push("Yakında belirgin bir destek yok; fiyat son dönemin dibinde.");
  if (r) parts.push(`En yakın direnç ${fmt(r.price)} (${pct(dist(r))} yukarıda, ${r.touches} kez test edildi).`);
  else parts.push("Yakında belirgin bir direnç yok; fiyat son dönemin zirvesinde.");
  const text = parts.join(" ");

  // İkisi de yakınsa daha yakın olanı öne çıkar
  const nearS = s && dist(s) < 1;
  const nearR = r && dist(r) < 1;
  if (nearS && (!nearR || dist(s) <= dist(r)))
    return { ...base, tone: "bull", title: "Desteğe çok yakın", text: text + " Destekten tepki gelebilir; kırılırsa düşüş hızlanabilir." };
  if (nearR)
    return { ...base, tone: "bear", title: "Dirence çok yakın", text: text + " Dirençte satış gelebilir; kırılırsa yükseliş hızlanabilir." };
  return { ...base, tone: "neutral", title: "Seviyeler arasında", text };
}

function rsiSignal(closes) {
  const v = last(rsi(closes, 14));
  const base = {
    name: "RSI",
    value: fmt(v, 1),
    info: "RSI, fiyatın son dönemde ne kadar hızlı ve sert yükselip düştüğünü 0-100 arasında ölçer. 70 üstü 'çok alındı', 30 altı 'çok satıldı' demektir.",
  };
  if (v >= 70)
    return { ...base, tone: "bear", title: "Aşırı alım bölgesi", text: "Fiyat kısa sürede çok yükseldi. Geri çekilme ihtimali artıyor; yeni alım için acele etmemek mantıklı olabilir." };
  if (v <= 30)
    return { ...base, tone: "bull", title: "Aşırı satım bölgesi", text: "Fiyat kısa sürede çok düştü. Tepki yükselişi gelebilir ama düşüş devam da edebilir; dönüş işareti beklemek daha güvenli." };
  if (v >= 50)
    return { ...base, tone: "bull", title: "Alıcılar biraz önde", text: "Momentum hafif yukarı yönlü, aşırılık yok." };
  return { ...base, tone: "bear", title: "Satıcılar biraz önde", text: "Momentum hafif aşağı yönlü, aşırılık yok." };
}

function macdSignal(closes) {
  const { line, signal, hist } = macd(closes);
  const base = {
    name: "MACD",
    value: fmt(last(hist), 4),
    info: "MACD, kısa vadeli ve uzun vadeli ortalamaların farkıdır. MACD çizgisi sinyal çizgisini yukarı keserse yükseliş, aşağı keserse düşüş başlangıcı olarak yorumlanır.",
  };
  // Son 3 mumda kesişme oldu mu?
  for (let i = 0; i < 3; i++) {
    const now = line[line.length - 1 - i] - signal[signal.length - 1 - i];
    const before = line[line.length - 2 - i] - signal[signal.length - 2 - i];
    if (before <= 0 && now > 0)
      return { ...base, tone: "bull", title: "Yeni yükseliş kesişmesi", text: "MACD çizgisi sinyal çizgisini yukarı kesti. Bu, yükselişe dönüşün erken işaretlerinden biridir." };
    if (before >= 0 && now < 0)
      return { ...base, tone: "bear", title: "Yeni düşüş kesişmesi", text: "MACD çizgisi sinyal çizgisini aşağı kesti. Bu, düşüşe dönüşün erken işaretlerinden biridir." };
  }
  const h = last(hist);
  const growing = Math.abs(h) > Math.abs(last(hist, 1));
  if (h > 0)
    return { ...base, tone: "bull", title: growing ? "Yükseliş güçleniyor" : "Yükseliş zayıflıyor", text: growing ? "Yukarı yönlü ivme artıyor." : "Hâlâ yukarı yönlü ama ivme azalıyor; dikkatli ol." };
  return { ...base, tone: "bear", title: growing ? "Düşüş güçleniyor" : "Düşüş zayıflıyor", text: growing ? "Aşağı yönlü ivme artıyor." : "Hâlâ aşağı yönlü ama satış baskısı azalıyor." };
}

function trendSignal(closes, price) {
  const e20 = last(ema(closes, 20));
  const e50 = last(ema(closes, 50));
  const e200 = last(ema(closes, 200));
  const base = {
    name: "Trend (EMA 20/50/200)",
    value: `${fmt(e20)} / ${fmt(e50)} / ${fmt(e200)}`,
    info: "Hareketli ortalamalar fiyatın ortalama yönünü gösterir. Fiyat ve kısa ortalama uzun ortalamaların üzerindeyse trend yukarı, altındaysa aşağıdır. EMA 200 uzun vadeli ana trendi temsil eder.",
  };
  const above200 = e200 == null ? null : price > e200;
  const longNote = above200 == null ? "" : above200 ? " Fiyat uzun vadeli ortalamanın (EMA 200) üzerinde." : " Fiyat uzun vadeli ortalamanın (EMA 200) altında.";
  if (price > e20 && e20 > e50)
    return { ...base, tone: "bull", title: "Yükseliş trendi", text: "Fiyat kısa ve orta vadeli ortalamaların üzerinde." + longNote };
  if (price < e20 && e20 < e50)
    return { ...base, tone: "bear", title: "Düşüş trendi", text: "Fiyat kısa ve orta vadeli ortalamaların altında." + longNote };
  return { ...base, tone: "neutral", title: "Yatay / kararsız", text: "Ortalamalar birbirine karışmış, net bir yön yok." + longNote };
}

function bollingerSignal(closes, price) {
  const { upper, lower, mid } = bollinger(closes, 20, 2);
  const u = last(upper);
  const l = last(lower);
  const width = (u - l) / last(mid);
  // Son 100 mumun ortalama bant genişliğiyle karşılaştır
  const widths = upper.map((v, i) => (v == null ? null : (v - lower[i]) / mid[i])).filter((v) => v != null).slice(-100);
  const avgWidth = widths.reduce((a, b) => a + b, 0) / widths.length;
  const base = {
    name: "Bollinger Bantları",
    value: `${fmt(l)} – ${fmt(u)}`,
    info: "Bollinger bantları fiyatın 'normal' salınım aralığını gösterir. Fiyat bandın dışına taşarsa hareket aşırıdır. Bantlar daralırsa piyasa sıkışmıştır ve sert bir hareket yaklaşıyor olabilir.",
  };
  if (price > u)
    return { ...base, tone: "bear", title: "Üst bandın dışında", text: "Fiyat normal aralığın üzerine taştı. Güçlü yükselişin işareti olabilir ama genelde banda geri dönüş görülür." };
  if (price < l)
    return { ...base, tone: "bull", title: "Alt bandın dışında", text: "Fiyat normal aralığın altına taştı. Sert düşüş var ama genelde banda geri dönüş görülür." };
  if (width < avgWidth * 0.6)
    return { ...base, tone: "neutral", title: "Sıkışma var", text: "Bantlar çok daraldı. Yakında sert bir hareket gelebilir; yönü belli değil, kırılımı bekle." };
  return { ...base, tone: "neutral", title: "Normal aralıkta", text: "Fiyat beklenen salınım aralığının içinde." };
}

function volumeSignal(volumes, closes) {
  // Son mum henüz kapanmadığı için hacmi eksik; son KAPANMIŞ mumu, ondan önceki 20 mumun ortalamasıyla karşılaştır
  const avg = last(sma(volumes.slice(0, -1), 20), 1);
  const v = last(volumes, 1);
  const ratio = v / avg;
  const up = last(closes, 1) >= last(closes, 2);
  const base = {
    name: "Hacim",
    value: `${ratio.toFixed(1).replace(".", ",")}x ort.`,
    info: "Hacim, işlem miktarıdır. Yüksek hacimli hareketler daha güvenilirdir; düşük hacimli hareketler kolay tersine dönebilir.",
  };
  if (ratio >= 1.5)
    return { ...base, tone: up ? "bull" : "bear", title: "Yüksek hacim", text: up ? "Yükseliş güçlü katılımla geliyor, bu hareketi daha anlamlı kılar." : "Düşüş güçlü katılımla geliyor, satış baskısı ciddi." };
  if (ratio <= 0.5)
    return { ...base, tone: "neutral", title: "Düşük hacim", text: "Piyasa sessiz. Bu sırada oluşan hareketlere fazla güvenme." };
  return { ...base, tone: "neutral", title: "Normal hacim", text: "İşlem miktarı ortalama seviyede." };
}

function summarize(signals) {
  const bull = signals.filter((s) => s.tone === "bull").length;
  const bear = signals.filter((s) => s.tone === "bear").length;
  const score = bull - bear;
  if (score >= 2) return { tone: "bull", title: "Genel görünüm: Yükseliş ağırlıklı", text: `${bull} gösterge yükselişi, ${bear} gösterge düşüşü işaret ediyor.` };
  if (score <= -2) return { tone: "bear", title: "Genel görünüm: Düşüş ağırlıklı", text: `${bear} gösterge düşüşü, ${bull} gösterge yükselişi işaret ediyor.` };
  return { tone: "neutral", title: "Genel görünüm: Kararsız", text: `Göstergeler bölünmüş durumda (${bull} yükseliş, ${bear} düşüş). Net bir sinyal yok.` };
}
