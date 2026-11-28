// Coin seçici: Binance'teki tüm USDT paritelerinde arama + favoriler.

import { load, save } from "./storage.js";

const FAV_KEY = "tredar.favs";
const DEFAULT_FAVS = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "DOGEUSDT", "AVAXUSDT"];
const MAX_ROWS = 100;

export function createPicker({ button, onSelect }) {
  let favs = load(FAV_KEY, DEFAULT_FAVS);
  let tickers = null; // { symbol, price, change, volume }[]
  let tab = "fav";
  let query = "";

  const pop = document.createElement("div");
  pop.className = "picker";
  pop.hidden = true;
  pop.innerHTML = `
    <input type="search" placeholder="Coin ara (ör. PEPE)" aria-label="Coin ara" />
    <div class="picker-tabs">
      <button data-tab="fav" class="active">★ Favoriler</button>
      <button data-tab="all">Tümü (hacme göre)</button>
    </div>
    <div class="picker-list" role="listbox"></div>`;
  button.after(pop);

  const input = pop.querySelector("input");
  const list = pop.querySelector(".picker-list");

  async function loadTickers() {
    if (tickers) return;
    list.innerHTML = `<div class="picker-empty">Yükleniyor…</div>`;
    try {
      const res = await fetch("https://api.binance.com/api/v3/ticker/24hr?type=MINI");
      const rows = await res.json();
      tickers = rows
        .filter((t) => t.symbol.endsWith("USDT") && +t.quoteVolume > 0)
        .map((t) => ({
          symbol: t.symbol,
          price: +t.lastPrice,
          change: ((+t.lastPrice - +t.openPrice) / +t.openPrice) * 100,
          volume: +t.quoteVolume,
        }))
        .sort((a, b) => b.volume - a.volume);
    } catch {
      list.innerHTML = `<div class="picker-empty">Coin listesi alınamadı.</div>`;
    }
  }

  function render() {
    if (!tickers) return;
    const q = query.trim().toUpperCase();
    let rows = tickers;
    if (q) rows = rows.filter((t) => t.symbol.replace("USDT", "").includes(q));
    else if (tab === "fav") rows = favs.map((s) => tickers.find((t) => t.symbol === s)).filter(Boolean);
    rows = rows.slice(0, MAX_ROWS);

    if (!rows.length) {
      list.innerHTML = `<div class="picker-empty">${q ? "Sonuç yok." : "Henüz favori yok. Coinlerin yanındaki ☆ işaretine tıkla."}</div>`;
      return;
    }
    list.innerHTML = rows.map((t) => {
      const fav = favs.includes(t.symbol);
      const price = t.price.toLocaleString("tr-TR", { maximumSignificantDigits: t.price < 1 ? 4 : 7 });
      return `
        <div class="picker-row" role="option" data-symbol="${t.symbol}">
          <button class="star ${fav ? "on" : ""}" data-star="${t.symbol}" title="${fav ? "Favorilerden çıkar" : "Favorilere ekle"}">${fav ? "★" : "☆"}</button>
          <span class="sym">${t.symbol.replace("USDT", "")}<small>/USDT</small></span>
          <span class="px">${price}</span>
          <span class="pc ${t.change >= 0 ? "up" : "down"}">${t.change >= 0 ? "+" : ""}${t.change.toFixed(2)}%</span>
        </div>`;
    }).join("");
  }

  async function open() {
    pop.hidden = false;
    input.value = "";
    query = "";
    input.focus();
    await loadTickers();
    render();
  }
  const close = () => (pop.hidden = true);

  button.addEventListener("click", () => (pop.hidden ? open() : close()));
  input.addEventListener("input", () => {
    query = input.value;
    render();
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") close();
    if (e.key === "Enter") list.querySelector(".picker-row")?.click();
  });
  pop.querySelector(".picker-tabs").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    tab = b.dataset.tab;
    pop.querySelectorAll(".picker-tabs button").forEach((x) => x.classList.toggle("active", x === b));
    render();
  });
  list.addEventListener("click", (e) => {
    const star = e.target.closest("[data-star]");
    if (star) {
      const s = star.dataset.star;
      favs = favs.includes(s) ? favs.filter((x) => x !== s) : [...favs, s];
      save(FAV_KEY, favs);
      render();
      return;
    }
    const row = e.target.closest(".picker-row");
    if (row) {
      close();
      onSelect(row.dataset.symbol);
    }
  });
  document.addEventListener("mousedown", (e) => {
    if (!pop.hidden && !pop.contains(e.target) && e.target !== button && !button.contains(e.target)) close();
  });

  return {
    setLabel(symbol) {
      button.innerHTML = `${symbol.replace(/USDT$/, "")}<small>/USDT</small> ▾`;
    },
  };
}
