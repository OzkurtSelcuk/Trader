import { fetchCandles, subscribeCandles } from "./binance.js";
import { ema, bollinger } from "./indicators.js";
import { analyze } from "./signals.js";
import { findSignalEvents } from "./markers.js";
import { findLevels } from "./levels.js";
import { fetchFearGreed } from "./feargreed.js";
import { createPicker } from "./picker.js";
import { initAlarms, checkLivePrice } from "./alarms.js";
import { load as loadPref, save as savePref } from "./storage.js";
import { initRisk } from "./risk.js";

const $ = (id) => document.getElementById(id);
const INTERVAL_LABEL = { "15m": "15dk", "1h": "1sa", "4h": "4sa", "1d": "1G" };

const state = {
  symbol: loadPref("tredar.symbol", "BTCUSDT"),
  interval: loadPref("tredar.interval", "1h"),
  candles: [],
  events: new Map(), // time -> sinyal olayları (ipucu kutusu için)
  priceLines: [],
  riskLines: [],
  unsubscribe: null,
};

// ---- Grafik ----
const chart = LightweightCharts.createChart($("chart"), {
  autoSize: true,
  layout: { background: { color: "transparent" }, textColor: "#8b93a5" },
  grid: { vertLines: { color: "#1f2430" }, horzLines: { color: "#1f2430" } },
  rightPriceScale: { borderColor: "#262c38" },
  timeScale: { borderColor: "#262c38", timeVisible: true },
  crosshair: { mode: LightweightCharts.CrosshairMode.Normal },
});

const candleSeries = chart.addCandlestickSeries({
  upColor: "#22c55e", downColor: "#ef4444",
  wickUpColor: "#22c55e", wickDownColor: "#ef4444", borderVisible: false,
});
const volumeSeries = chart.addHistogramSeries({ priceScaleId: "vol", priceFormat: { type: "volume" } });
chart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });

const line = (color, width = 2) =>
  chart.addLineSeries({ color, lineWidth: width, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
const ema20Series = line("#38bdf8");
const ema50Series = line("#f59e0b");
const bbUpper = line("rgba(167,139,250,.6)", 1);
const bbLower = line("rgba(167,139,250,.6)", 1);

const toLine = (candles, values) =>
  values.map((v, i) => (v == null ? null : { time: candles[i].time, value: v })).filter(Boolean);

function drawAll() {
  const c = state.candles;
  const closes = c.map((x) => x.close);
  candleSeries.setData(c);
  volumeSeries.setData(c.map((x) => ({
    time: x.time, value: x.volume,
    color: x.close >= x.open ? "rgba(34,197,94,.35)" : "rgba(239,68,68,.35)",
  })));
  ema20Series.setData(toLine(c, ema(closes, 20)));
  ema50Series.setData(toLine(c, ema(closes, 50)));
  const bb = bollinger(closes, 20, 2);
  bbUpper.setData(toLine(c, bb.upper));
  bbLower.setData(toLine(c, bb.lower));
  drawMarkers();
  drawLevels();
}

// ---- Sinyal işaretleri (grafikteki oklar) ----
function drawMarkers() {
  const events = findSignalEvents(state.candles);
  state.events = new Map();
  for (const e of events) {
    if (!state.events.has(e.time)) state.events.set(e.time, []);
    state.events.get(e.time).push(e);
  }
  const show = $("showMarkers").checked;
  candleSeries.setMarkers(show ? events.map(({ time, position, color, shape, text }) => ({ time, position, color, shape, text })) : []);
}

// Fare bir işaretin olduğu mumun üzerine gelince açıklama göster
chart.subscribeCrosshairMove((param) => {
  const tip = $("tooltip");
  const events = param.time != null && param.point && $("showMarkers").checked ? state.events.get(param.time) : null;
  if (!events) {
    tip.hidden = true;
    return;
  }
  tip.replaceChildren(...events.map((e) => {
    const d = document.createElement("div");
    const b = document.createElement("b");
    b.textContent = `${e.text} · ${e.color === "#22c55e" ? "Yükseliş sinyali" : "Düşüş sinyali"}`;
    b.style.color = e.color;
    d.append(b, e.detail);
    return d;
  }));
  tip.hidden = false;
  const box = $("chart").getBoundingClientRect();
  const x = Math.min(param.point.x + 16, box.width - tip.offsetWidth - 70);
  const y = Math.min(param.point.y + 16, box.height - tip.offsetHeight - 30);
  tip.style.left = `${Math.max(4, x)}px`;
  tip.style.top = `${Math.max(4, y)}px`;
});

// ---- Destek / direnç çizgileri ----
function drawLevels() {
  state.priceLines.forEach((l) => candleSeries.removePriceLine(l));
  state.priceLines = [];
  if (!$("showLevels").checked) return;
  const { supports, resistances } = findLevels(state.candles);
  const add = (lvl, color, title) =>
    state.priceLines.push(candleSeries.createPriceLine({
      price: lvl.price, color, lineWidth: 1,
      lineStyle: LightweightCharts.LineStyle.Dashed, axisLabelVisible: true, title,
    }));
  supports.forEach((l) => add(l, "#22c55e", `Destek (${l.touches}x)`));
  resistances.forEach((l) => add(l, "#ef4444", `Direnç (${l.touches}x)`));
}

$("showMarkers").addEventListener("change", () => { drawMarkers(); savePref("tredar.markers", $("showMarkers").checked); });
$("showLevels").addEventListener("change", () => { drawLevels(); savePref("tredar.levels", $("showLevels").checked); });
$("showMarkers").checked = loadPref("tredar.markers", true);
$("showLevels").checked = loadPref("tredar.levels", true);

// ---- Analiz paneli ----
function renderAnalysis() {
  const { signals, summary } = analyze(state.candles);

  $("summary").className = `summary ${summary.tone}`;
  setText($("summary").querySelector("h2"), summary.title);
  setText($("summary").querySelector("p"), summary.text);

  // Kartları bir kez oluştur, sonra sadece içindeki yazıları güncelle.
  // Her seferinde baştan çizmek, kullanıcının açtığı "Bu gösterge nedir?"
  // bölümünü kapatıyor ve okurken metin kayboluyordu.
  const box = $("signals");
  if (box.children.length !== signals.length) {
    box.innerHTML = signals.map(() => `
      <div class="card">
        <div class="card-head"><span class="card-name"></span><span class="card-value"></span></div>
        <h3></h3>
        <p class="card-text"></p>
        <details><summary>Bu gösterge nedir?</summary><div class="card-info"></div></details>
      </div>`).join("");
  }
  signals.forEach((s, i) => {
    const card = box.children[i];
    card.className = `card ${s.tone}`;
    setText(card.querySelector(".card-name"), s.name);
    setText(card.querySelector(".card-value"), s.value);
    setText(card.querySelector("h3"), s.title);
    setText(card.querySelector(".card-text"), s.text);
    setText(card.querySelector(".card-info"), s.info);
  });
}

// Yalnızca metin değiştiyse DOM'a dokun (gereksiz yeniden çizim olmasın)
function setText(el, text) {
  if (el.textContent !== text) el.textContent = text;
}

// Parite/aralık değişince grafiği yeni veriye göre sıfırla:
// fiyat eksenini otomatik ölçeğe döndür, son ~120 mumu göster,
// ondalık hassasiyeti fiyata göre ayarla (DOGE gibi ucuz coinler için).
function resetView() {
  const c = state.candles;
  const price = c[c.length - 1].close;
  const precision = price >= 1000 ? 2 : price >= 1 ? 4 : price >= 0.01 ? 5 : 8;
  const priceFormat = { type: "price", precision, minMove: 1 / 10 ** precision };
  [candleSeries, ema20Series, ema50Series, bbUpper, bbLower].forEach((s) => s.applyOptions({ priceFormat }));

  chart.priceScale("right").applyOptions({ autoScale: true });
  chart.timeScale().setVisibleLogicalRange({ from: c.length - 120, to: c.length + 5 });
}

function renderPrice() {
  const c = state.candles;
  const price = c[c.length - 1].close;
  // 24 saatlik değişim: mum aralığına göre kaç mum geriye gideceğimizi hesapla
  const secs = { "15m": 900, "1h": 3600, "4h": 14400, "1d": 86400 }[state.interval];
  const back = Math.min(c.length - 1, Math.round(86400 / secs));
  const ref = c[c.length - 1 - back].open;
  const pct = ((price - ref) / ref) * 100;

  $("price").textContent = price < 1
    ? price.toLocaleString("tr-TR", { maximumSignificantDigits: 4 })
    : price.toLocaleString("tr-TR", { maximumFractionDigits: 2 });
  $("change").textContent = `${pct >= 0 ? "+" : ""}${pct.toFixed(2)}% (24sa)`;
  $("change").className = `chg ${pct >= 0 ? "up" : "down"}`;
  document.title = `${$("price").textContent} · ${state.symbol} · BlindTrade`;
}

// ---- Canlı güncelleme ----
let analysisTimer = null;

function onLiveCandle(candle, isClosed) {
  $("live").classList.add("on");
  const c = state.candles;
  const lastCandle = c[c.length - 1];
  if (lastCandle && lastCandle.time === candle.time) c[c.length - 1] = candle;
  else if (!lastCandle || candle.time > lastCandle.time) c.push(candle);
  else return;

  candleSeries.update(candle);
  volumeSeries.update({
    time: candle.time, value: candle.volume,
    color: candle.close >= candle.open ? "rgba(34,197,94,.35)" : "rgba(239,68,68,.35)",
  });
  renderPrice();
  checkLivePrice(state.symbol, candle.close);

  // Göstergeleri her tikte değil, en fazla saniyede bir yeniden hesapla
  if (isClosed) {
    drawAll();
    renderAnalysis();
    risk.update();
  } else if (!analysisTimer) {
    analysisTimer = setTimeout(() => {
      analysisTimer = null;
      const closes = state.candles.map((x) => x.close);
      const t = state.candles[state.candles.length - 1].time;
      ema20Series.update({ time: t, value: ema(closes, 20).at(-1) });
      ema50Series.update({ time: t, value: ema(closes, 50).at(-1) });
      const bb = bollinger(closes, 20, 2);
      bbUpper.update({ time: t, value: bb.upper.at(-1) });
      bbLower.update({ time: t, value: bb.lower.at(-1) });
      renderAnalysis();
      risk.update(); // giriş boşsa güncel fiyatı takip etsin
    }, 1000);
  }
}

// ---- Yükleme ----
let loadId = 0;

async function load() {
  const id = ++loadId;
  state.unsubscribe?.();
  clearTimeout(analysisTimer); // önceki pariteden kalan bekleyen güncellemeyi iptal et
  analysisTimer = null;
  $("live").classList.remove("on");
  $("error").hidden = true;
  $("tooltip").hidden = true;
  picker.setLabel(state.symbol);
  $("alarmCtx").textContent = `(${state.symbol.replace(/USDT$/, "")}, ${INTERVAL_LABEL[state.interval]})`;
  savePref("tredar.symbol", state.symbol);
  savePref("tredar.interval", state.interval);

  try {
    const candles = await fetchCandles(state.symbol, state.interval, 500);
    if (id !== loadId) return; // bu arada başka coin seçildiyse eski sonucu at
    state.candles = candles;
    drawAll();
    resetView();
    renderPrice();
    renderAnalysis();
    // Yeni coinde eski giriş/stop fiyatları anlamsız; temizle
    $("risk").querySelector("[name=entry]").value = "";
    $("risk").querySelector("[name=stop]").value = "";
    risk.update();
    state.unsubscribe =subscribeCandles(state.symbol, state.interval, onLiveCandle);
  } catch (err) {
    $("error").textContent = `Veri alınamadı: ${err.message}`;
    $("error").hidden = false;
  }
}

// ---- Korku & Açgözlülük ----
async function loadFearGreed() {
  try {
    const f = await fetchFearGreed();
    const tone = f.value <= 25 ? "bull" : f.value >= 75 ? "bear" : "neutral"; // aşırı korku = fırsat olabilir, aşırı coşku = risk
    $("fng").className = `card ${tone}`;
    $("fngTitle").textContent = `${f.value} · ${f.label}`;
    $("fngMark").style.left = `${f.value}%`;
    $("fngText").textContent = f.text;
    const d = f.value - f.yesterday;
    $("fngDelta").textContent = d === 0 ? "dünle aynı" : `dün ${f.yesterday} (${d > 0 ? "+" : ""}${d})`;
  } catch {
    $("fngTitle").textContent = "Şu an alınamadı";
  }
}

// ---- Başlat ----
const picker = createPicker({
  button: $("pairBtn"),
  onSelect: (symbol) => {
    state.symbol = symbol;
    load();
  },
});

$("intervals").addEventListener("click", (e) => {
  const btn = e.target.closest("button");
  if (!btn) return;
  state.interval = btn.dataset.i;
  syncIntervalButtons();
  load();
});
function syncIntervalButtons() {
  document.querySelectorAll("#intervals button").forEach((b) => b.classList.toggle("active", b.dataset.i === state.interval));
}

initAlarms({
  list: $("alarmList"),
  form: $("alarmForm"),
  getContext: () => ({
    symbol: state.symbol,
    interval: state.interval,
    price: state.candles.at(-1)?.close ?? "",
  }),
});

// Risk hesaplayıcının giriş / stop / hedef çizgileri
function drawRiskLines(lines) {
  state.riskLines.forEach((l) => candleSeries.removePriceLine(l));
  state.riskLines = [];
  if (!lines) return;
  const add = (price, color, title, style = LightweightCharts.LineStyle.Solid) =>
    state.riskLines.push(candleSeries.createPriceLine({ price, color, lineWidth: 1, lineStyle: style, axisLabelVisible: true, title }));
  add(lines.entry, "#94a3b8", "Giriş");
  add(lines.stop, "#ef4444", "Stop");
  add(lines.tp2, "#22c55e", "Hedef 1", LightweightCharts.LineStyle.Dotted);
  add(lines.tp3, "#22c55e", "Hedef 2", LightweightCharts.LineStyle.Dotted);
}

const risk = initRisk({
  root: $("risk"),
  getContext: () => ({ candles: state.candles, symbol: state.symbol }),
  onLines: drawRiskLines,
});

syncIntervalButtons();
load();
loadFearGreed();
setInterval(loadFearGreed, 60 * 60 * 1000); // saatte bir yenile
