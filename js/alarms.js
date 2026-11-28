// Fiyat ve sinyal alarmları.
// - Fiyat alarmları tek seferliktir: tetiklenince kapanır.
// - Sinyal alarmları süreklidir: her yeni sinyalde (kapanmış mumda) tekrar haber verir.
// Alarmlar sadece sayfa açıkken çalışır (arka planda bir sunucu yok).

import { load, save } from "./storage.js";
import { fetchCandles } from "./binance.js";
import { rsi, macd } from "./indicators.js";

const KEY = "tredar.alarms";
const POLL_MS = 15000;      // fiyat kontrolü
const SIGNAL_POLL_MS = 60000; // sinyal kontrolü

export const ALARM_TYPES = {
  above: { label: "Fiyat şunun üstüne çıkarsa", needsValue: true },
  below: { label: "Fiyat şunun altına inerse", needsValue: true },
  rsi_oversold: { label: "RSI aşırı satıma girerse (<30)" },
  rsi_overbought: { label: "RSI aşırı alıma girerse (>70)" },
  macd_bull: { label: "MACD yükseliş kesişmesi olursa" },
  macd_bear: { label: "MACD düşüş kesişmesi olursa" },
};

const INTERVAL_LABEL = { "15m": "15dk", "1h": "1sa", "4h": "4sa", "1d": "1G" };
const coin = (s) => s.replace(/USDT$/, "");
const fmt = (n) => n.toLocaleString("tr-TR", { maximumSignificantDigits: n < 1 ? 4 : 8 });

let alarms = load(KEY, []);
let listEl = null;
let lastSignalPoll = 0;

export function initAlarms({ list, form, getContext }) {
  listEl = list;
  const typeSel = form.querySelector("[name=type]");
  const valueIn = form.querySelector("[name=value]");

  typeSel.innerHTML = Object.entries(ALARM_TYPES).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join("");
  const syncValue = () => {
    const needs = ALARM_TYPES[typeSel.value].needsValue;
    valueIn.hidden = !needs;
    valueIn.required = needs;
    if (needs && !valueIn.value) valueIn.value = getContext().price;
  };
  typeSel.addEventListener("change", syncValue);
  syncValue();

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const { symbol, interval } = getContext();
    const type = typeSel.value;
    const alarm = { id: Date.now(), type, symbol, active: true };
    if (ALARM_TYPES[type].needsValue) {
      const v = parseFloat(String(valueIn.value).replace(",", "."));
      if (!(v > 0)) return;
      alarm.value = v;
    } else {
      alarm.interval = interval;
      alarm.lastFired = null;
    }
    alarms.push(alarm);
    persist();
    valueIn.value = "";
    syncValue();
    // Bildirim izni bir kullanıcı tıklamasıyla istenmeli; alarm kurarken soruyoruz
    if ("Notification" in window && Notification.permission === "default") Notification.requestPermission();
  });

  list.addEventListener("click", (e) => {
    const del = e.target.closest("[data-del]");
    if (!del) return;
    alarms = alarms.filter((a) => a.id !== +del.dataset.del);
    persist();
  });

  render();
  setInterval(poll, POLL_MS);
  poll();
}

// Açık olan paritenin canlı fiyatı geldikçe çağrılır (anında tetiklenme için)
export function checkLivePrice(symbol, price) {
  let changed = false;
  for (const a of alarms) {
    if (a.active && a.symbol === symbol && priceHit(a, price)) {
      fire(a, price);
      changed = true;
    }
  }
  if (changed) persist();
}

function priceHit(a, price) {
  return (a.type === "above" && price >= a.value) || (a.type === "below" && price <= a.value);
}

async function poll() {
  const active = alarms.filter((a) => a.active);
  if (!active.length) return;

  // 1) Fiyat alarmları: tüm ilgili paritelerin fiyatını tek istekte al
  const priceSyms = [...new Set(active.filter((a) => ALARM_TYPES[a.type].needsValue).map((a) => a.symbol))];
  if (priceSyms.length) {
    try {
      const res = await fetch(`https://api.binance.com/api/v3/ticker/price?symbols=${encodeURIComponent(JSON.stringify(priceSyms))}`);
      const prices = Object.fromEntries((await res.json()).map((t) => [t.symbol, +t.price]));
      for (const a of active) {
        const p = prices[a.symbol];
        if (p != null && ALARM_TYPES[a.type].needsValue && priceHit(a, p)) fire(a, p);
      }
    } catch { /* bir sonraki turda tekrar dene */ }
  }

  // 2) Sinyal alarmları: dakikada bir
  if (Date.now() - lastSignalPoll >= SIGNAL_POLL_MS) {
    lastSignalPoll = Date.now();
    const groups = new Map();
    for (const a of active.filter((x) => !ALARM_TYPES[x.type].needsValue)) {
      const key = `${a.symbol}|${a.interval}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(a);
    }
    for (const [key, group] of groups) {
      const [symbol, interval] = key.split("|");
      try {
        const candles = (await fetchCandles(symbol, interval, 120)).slice(0, -1); // sadece kapanmış mumlar
        const closes = candles.map((c) => c.close);
        const r = rsi(closes, 14);
        const m = macd(closes);
        const n = closes.length - 1;
        const diff = (i) => m.line[i] - m.signal[i];
        const happened = {
          rsi_oversold: r[n - 1] >= 30 && r[n] < 30,
          rsi_overbought: r[n - 1] <= 70 && r[n] > 70,
          macd_bull: diff(n - 1) <= 0 && diff(n) > 0,
          macd_bear: diff(n - 1) >= 0 && diff(n) < 0,
        };
        const t = candles[n].time;
        for (const a of group) {
          if (happened[a.type] && a.lastFired !== t) {
            a.lastFired = t;
            fire(a, closes[n]);
          }
        }
      } catch { /* sonraki turda tekrar dene */ }
    }
  }
  persist();
}

function fire(a, price) {
  if (ALARM_TYPES[a.type].needsValue) a.active = false; // fiyat alarmı tek seferlik
  const title = `${coin(a.symbol)} alarmı`;
  const body = ALARM_TYPES[a.type].needsValue
    ? `Fiyat ${fmt(a.value)} seviyesini ${a.type === "above" ? "geçti" : "kırdı"}. Şu an: ${fmt(price)}`
    : `${INTERVAL_LABEL[a.interval] ?? a.interval} grafikte: ${ALARM_TYPES[a.type].label.replace(/ (olursa|girerse).*$/, "")}. Fiyat: ${fmt(price)}`;

  toast(title, body);
  beep();
  if ("Notification" in window && Notification.permission === "granted") {
    try { new Notification(title, { body }); } catch { /* bazı tarayıcılarda desteklenmez */ }
  }
}

function persist() {
  alarms = alarms.filter((a) => a.active || !ALARM_TYPES[a.type].needsValue);
  save(KEY, alarms);
  render();
}

function render() {
  if (!listEl) return;
  if (!alarms.length) {
    listEl.innerHTML = `<p class="muted">Kurulu alarm yok.</p>`;
    return;
  }
  listEl.innerHTML = alarms.map((a) => {
    const what = ALARM_TYPES[a.type].needsValue
      ? `${a.type === "above" ? "↑" : "↓"} ${fmt(a.value)}`
      : `${ALARM_TYPES[a.type].label} · ${INTERVAL_LABEL[a.interval] ?? a.interval}`;
    return `<div class="alarm-row"><b>${coin(a.symbol)}</b><span>${what}</span><button data-del="${a.id}" title="Alarmı sil">✕</button></div>`;
  }).join("");
}

function toast(title, body) {
  const el = document.createElement("div");
  el.className = "toast";
  const h = document.createElement("b");
  h.textContent = title;
  const p = document.createElement("div");
  p.textContent = body;
  el.append(h, p);
  el.addEventListener("click", () => el.remove());
  document.getElementById("toasts").append(el);
  setTimeout(() => el.remove(), 15000);
}

function beep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.15, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.4);
  } catch { /* ses çalınamadı */ }
}
