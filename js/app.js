import { fetchCandles, subscribeCandles } from "./binance.js";
import { ema, bollinger } from "./indicators.js";
import { analyze } from "./signals.js";

const $ = (id) => document.getElementById(id);

const state = {
  symbol: "BTCUSDT",
  interval: "1h",
  candles: [],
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
}

// ---- Analiz paneli ----
const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);

function renderAnalysis() {
  const { signals, summary } = analyze(state.candles);

  $("summary").className = `summary ${summary.tone}`;
  $("summary").innerHTML = `<h2>${esc(summary.title)}</h2><p>${esc(summary.text)}</p>`;

  $("signals").innerHTML = signals.map((s) => `
    <div class="card ${s.tone}">
      <div class="card-head"><span class="card-name">${esc(s.name)}</span><span class="card-value">${esc(s.value)}</span></div>
      <h3>${esc(s.title)}</h3>
      <p>${esc(s.text)}</p>
      <details><summary>Bu gösterge nedir?</summary>${esc(s.info)}</details>
    </div>`).join("");
}

function renderPrice() {
  const c = state.candles;
  const price = c[c.length - 1].close;
  // 24 saatlik değişim: mum aralığına göre kaç mum geriye gideceğimizi hesapla
  const secs = { "15m": 900, "1h": 3600, "4h": 14400, "1d": 86400 }[state.interval];
  const back = Math.min(c.length - 1, Math.round(86400 / secs));
  const ref = c[c.length - 1 - back].open;
  const pct = ((price - ref) / ref) * 100;

  $("price").textContent = price.toLocaleString("tr-TR", { maximumFractionDigits: price < 1 ? 6 : 2 });
  $("change").textContent = `${pct >= 0 ? "+" : ""}${pct.toFixed(2)}% (24sa)`;
  $("change").className = `chg ${pct >= 0 ? "up" : "down"}`;
  document.title = `${$("price").textContent} · ${state.symbol} · Tredar`;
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

  // Göstergeleri her tikte değil, en fazla saniyede bir yeniden hesapla
  if (isClosed) {
    drawAll();
    renderAnalysis();
  } else if (!analysisTimer) {
    analysisTimer = setTimeout(() => {
      analysisTimer = null;
      const closes = state.candles.map((x) => x.close);
      const t = candle.time;
      ema20Series.update({ time: t, value: ema(closes, 20).at(-1) });
      ema50Series.update({ time: t, value: ema(closes, 50).at(-1) });
      const bb = bollinger(closes, 20, 2);
      bbUpper.update({ time: t, value: bb.upper.at(-1) });
      bbLower.update({ time: t, value: bb.lower.at(-1) });
      renderAnalysis();
    }, 1000);
  }
}

// ---- Yükleme ----
let loadId = 0;

async function load() {
  const id = ++loadId;
  state.unsubscribe?.();
  $("live").classList.remove("on");
  $("error").hidden = true;

  try {
    const candles = await fetchCandles(state.symbol, state.interval, 500);
    if (id !== loadId) return; // bu arada başka coin seçildiyse eski sonucu at
    state.candles = candles;
    drawAll();
    chart.timeScale().fitContent();
    renderPrice();
    renderAnalysis();
    state.unsubscribe = subscribeCandles(state.symbol, state.interval, onLiveCandle);
  } catch (err) {
    $("error").textContent = `Veri alınamadı: ${err.message}`;
    $("error").hidden = false;
  }
}

$("symbol").addEventListener("change", (e) => {
  state.symbol = e.target.value;
  load();
});

$("intervals").addEventListener("click", (e) => {
  const btn = e.target.closest("button");
  if (!btn) return;
  document.querySelectorAll("#intervals button").forEach((b) => b.classList.toggle("active", b === btn));
  state.interval = btn.dataset.i;
  load();
});

load();
