// Tredar Oyun: gizlenmiş gerçek geçmiş grafiklerde sanal parayla kaldıraçlı işlem.

import { openPosition, checkCandle, closeAt, unrealized, MAINTENANCE_RATE } from "./engine.js";
import { fetchRandomRound, HISTORY, PLAY } from "./data.js";
import { getTop, submit } from "./leaderboard.js";
import { ema, bollinger } from "../indicators.js";
import { analyze } from "../signals.js";
import { load, save } from "../storage.js";

const ROUNDS = 5;
const START_BALANCE = 10000;

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const usd = (n) => `${n < 0 ? "−" : ""}$${Math.abs(n).toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const px = (n) => n.toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: n >= 10 ? 2 : 4 });
const pct = (n, d = 1) => `${n >= 0 ? "+" : "−"}%${Math.abs(n).toFixed(d).replace(".", ",")}`;
const dateTR = (ms) => new Date(ms).toLocaleDateString("tr-TR", { day: "numeric", month: "long", year: "numeric" });

// "1.000,5" veya "1000.5" yazımını anlar
function parseNum(v) {
  let s = String(v).trim().replace(/\s/g, "");
  if (!s) return null;
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : null;
}

const game = {
  name: load("tredar.game.name", ""),
  round: 0,
  balance: START_BALANCE,
  data: null,
  cursor: 0,
  left: 0,
  pos: null,
  roundStartBalance: START_BALANCE,
  roundTrades: [],
  results: [],
  used: [],
  markers: [],
  posLines: [],
  timer: null,
  busy: true,
};

// ---------------- Grafik ----------------
const chart = LightweightCharts.createChart($("chart"), {
  autoSize: true,
  layout: { background: { color: "transparent" }, textColor: "#8b93a5" },
  grid: { vertLines: { color: "#1f2430" }, horzLines: { color: "#1f2430" } },
  rightPriceScale: { borderColor: "#262c38" },
  timeScale: { visible: false, rightOffset: 12 },          // tarih ekseni gizli
  crosshair: { mode: LightweightCharts.CrosshairMode.Normal, vertLine: { labelVisible: false } },
  localization: { timeFormatter: () => "", priceFormatter: px },
});
const candleSeries = chart.addCandlestickSeries({
  upColor: "#22c55e", downColor: "#ef4444", wickUpColor: "#22c55e", wickDownColor: "#ef4444", borderVisible: false,
});
const volumeSeries = chart.addHistogramSeries({ priceScaleId: "vol", priceFormat: { type: "volume" }, lastValueVisible: false, priceLineVisible: false });
chart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
const line = (color, width = 2) =>
  chart.addLineSeries({ color, lineWidth: width, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
const ema20S = line("#38bdf8");
const ema50S = line("#f59e0b");
const bbUpS = line("rgba(167,139,250,.6)", 1);
const bbLowS = line("rgba(167,139,250,.6)", 1);

const visible = () => game.data.candles.slice(0, game.cursor + 1);
const price = () => game.data.candles[game.cursor].close;
const volBar = (c) => ({ time: c.time, value: c.volume, color: c.close >= c.open ? "rgba(34,197,94,.35)" : "rgba(239,68,68,.35)" });
const toLine = (cs, vals) => vals.map((v, i) => (v == null ? null : { time: cs[i].time, value: v })).filter(Boolean);

function drawFull() {
  const cs = visible();
  const closes = cs.map((c) => c.close);
  candleSeries.setData(cs);
  volumeSeries.setData(cs.map(volBar));
  ema20S.setData(toLine(cs, ema(closes, 20)));
  ema50S.setData(toLine(cs, ema(closes, 50)));
  const bb = bollinger(closes, 20, 2);
  bbUpS.setData(toLine(cs, bb.upper));
  bbLowS.setData(toLine(cs, bb.lower));
  candleSeries.setMarkers(game.markers);
  chart.priceScale("right").applyOptions({ autoScale: true });
  chart.timeScale().setVisibleLogicalRange({ from: game.cursor - 110, to: game.cursor + 12 });
}

function drawStep(c) {
  candleSeries.update(c);
  volumeSeries.update(volBar(c));
  const closes = visible().map((x) => x.close);
  ema20S.update({ time: c.time, value: ema(closes, 20).at(-1) });
  ema50S.update({ time: c.time, value: ema(closes, 50).at(-1) });
  const bb = bollinger(closes, 20, 2);
  bbUpS.update({ time: c.time, value: bb.upper.at(-1) });
  bbLowS.update({ time: c.time, value: bb.lower.at(-1) });
}

function addMarker(m) {
  game.markers.push(m);
  candleSeries.setMarkers(game.markers);
}

function drawPosLines() {
  game.posLines.forEach((l) => candleSeries.removePriceLine(l));
  game.posLines = [];
  const p = game.pos;
  if (!p) return;
  const add = (price, color, title, style = LightweightCharts.LineStyle.Solid) =>
    game.posLines.push(candleSeries.createPriceLine({ price, color, lineWidth: 1, lineStyle: style, axisLabelVisible: true, title }));
  add(p.entry, "#94a3b8", `Giriş ${p.side === "long" ? "Long" : "Short"} ${p.leverage}x`);
  add(p.liq, "#f97316", "Tasfiye", LightweightCharts.LineStyle.Dashed);
  if (p.sl) add(p.sl, "#ef4444", "Stop", LightweightCharts.LineStyle.Dotted);
  if (p.tp) add(p.tp, "#22c55e", "Hedef", LightweightCharts.LineStyle.Dotted);
}

// ---------------- Arayüz ----------------
const available = () => game.balance - (game.pos ? game.pos.margin : 0);
const equity = () => game.balance + (game.pos ? unrealized(game.pos, price()) : 0);

function render() {
  if (!game.data) return;
  $("round").textContent = game.round;
  $("rounds").textContent = ROUNDS;
  $("left").textContent = game.left;
  $("ivl").textContent = game.data.intervalLabel;

  const eq = equity();
  $("equity").textContent = usd(eq);
  const chg = ((eq - START_BALANCE) / START_BALANCE) * 100;
  $("equityChg").textContent = pct(chg);
  $("equityChg").className = `chg ${chg >= 0 ? "up" : "down"}`;
  $("avail").textContent = usd(available());

  const ended = game.left <= 0;
  $("next").disabled = ended || game.busy;
  $("play").disabled = ended || game.busy;
  $("skip10").disabled = ended || game.busy;

  $("tradeCard").hidden = !!game.pos;
  $("posCard").hidden = !game.pos;
  if (game.pos) renderPosition();
  else renderPreview();
  renderHints();
  renderLog();
}

function renderPreview() {
  const m = parseNum($("margin").value);
  const lev = +$("lev").value;
  $("levLabel").textContent = `${lev}x`;
  const disabled = !(m > 0 && m <= available() + 1e-9) || game.left <= 0 || game.busy;
  $("goLong").disabled = disabled;
  $("goShort").disabled = disabled;
  if (!(m > 0)) {
    $("preview").textContent = "Teminat gir.";
    return;
  }
  if (m > available() + 1e-9) {
    $("preview").textContent = `Teminat kullanılabilir bakiyeden (${usd(available())}) fazla.`;
    return;
  }
  const liqPct = (1 / lev - MAINTENANCE_RATE) * 100;
  let txt = `Pozisyon büyüklüğü: ${usd(m * lev)}. Fiyat %${liqPct.toFixed(1).replace(".", ",")} ters giderse tasfiye olursun ve teminatın (${usd(m)}) tamamen gider.`;
  const sl = parseNum($("sl").value);
  if (sl && sl >= liqPct) txt += " ⚠ Stop, tasfiye seviyesinden uzakta; önce tasfiye olursun.";
  else if (sl) txt += ` Stop olursa yaklaşık ${usd((m * lev * sl) / 100)} kaybedersin.`;
  if (lev >= 20) txt += " ⚠ Yüksek kaldıraç: sıradan bir dalgalanma bile tasfiye edebilir.";
  $("preview").textContent = txt;
}

function renderPosition() {
  const p = game.pos;
  const now = price();
  const pnl = unrealized(p, now);
  $("posCard").className = `card ${p.side === "long" ? "long-pos" : "short-pos"}`;
  $("posSide").textContent = `${p.side === "long" ? "Long ▲" : "Short ▼"} ${p.leverage}x`;
  $("posPnl").textContent = usd(pnl);
  $("posPnl").className = pnl >= 0 ? "up" : "down";
  $("posRoe").textContent = `(${pct((pnl / p.margin) * 100)} teminata göre)`;
  $("posRoe").className = pnl >= 0 ? "up" : "down";
  $("posEntry").textContent = px(p.entry);
  $("posNow").textContent = px(now);
  $("posLiq").textContent = `${px(p.liq)} (${pct(((p.liq - now) / now) * 100)})`;
  $("posSl").textContent = p.sl ? px(p.sl) : "yok";
  $("posTp").textContent = p.tp ? px(p.tp) : "yok";
  $("posSize").textContent = `${usd(p.size)} (teminat ${usd(p.margin)})`;
}

function renderHints() {
  const show = $("hints").checked;
  $("hintBody").hidden = !show;
  if (!show) return;
  const { summary, signals } = analyze(visible());
  $("hintTitle").textContent = summary.title.replace("Genel görünüm: ", "");
  $("hintTitle").className = summary.tone;
  $("hintList").replaceChildren(...signals.map((s) => {
    const li = document.createElement("li");
    li.className = s.tone;
    const span = document.createElement("span");
    span.textContent = s.title;
    li.append(`${s.name.replace(/ \(.*\)/, "")}: `, span);
    return li;
  }));
}

const REASON = { manual: "Elle kapatıldı", sl: "Stop çalıştı", tp: "Hedefe ulaşıldı", liq: "TASFİYE", end: "Bölüm sonu" };

function renderLog() {
  if (!game.roundTrades.length) {
    $("log").innerHTML = `<p class="muted small">Henüz işlem yok.</p>`;
    return;
  }
  $("log").innerHTML = game.roundTrades.slice().reverse().map((t) => `
    <div class="log-row">
      <span>${t.side === "long" ? "Long" : "Short"} ${t.leverage}x · ${REASON[t.reason]}</span>
      <b class="${t.pnl >= 0 ? "up" : "down"}">${usd(t.pnl)}</b>
    </div>`).join("");
}

function toast(title, body, tone = "") {
  const el = document.createElement("div");
  el.className = "toast";
  if (tone) el.style.borderLeftColor = tone === "up" ? "var(--bull)" : "var(--bear)";
  const b = document.createElement("b");
  b.textContent = title;
  const d = document.createElement("div");
  d.textContent = body;
  el.append(b, d);
  el.addEventListener("click", () => el.remove());
  $("toasts").append(el);
  setTimeout(() => el.remove(), 5000);
}

// ---------------- İşlemler ----------------
function open(side) {
  const margin = parseNum($("margin").value);
  if (!(margin > 0) || margin > available() + 1e-9 || game.left <= 0) return;
  const leverage = +$("lev").value;
  const slPct = parseNum($("sl").value);
  const tpPct = parseNum($("tp").value);
  game.pos = openPosition({ side, margin: Math.min(margin, available()), leverage, price: price(), slPct: slPct > 0 ? slPct : null, tpPct: tpPct > 0 ? tpPct : null });
  game.pos.openTime = game.data.candles[game.cursor].time;
  addMarker({
    time: game.pos.openTime,
    position: side === "long" ? "belowBar" : "aboveBar",
    color: side === "long" ? "#22c55e" : "#ef4444",
    shape: side === "long" ? "arrowUp" : "arrowDown",
    text: `${side === "long" ? "Long" : "Short"} ${leverage}x`,
  });
  drawPosLines();
  render();
}

function close(result) {
  const p = game.pos;
  game.balance = Math.max(0, game.balance + result.pnl);
  game.roundTrades.push({ side: p.side, leverage: p.leverage, entry: p.entry, exit: result.exit, pnl: result.pnl, reason: result.reason });
  addMarker({
    time: game.data.candles[game.cursor].time,
    position: p.side === "long" ? "aboveBar" : "belowBar",
    color: result.pnl >= 0 ? "#22c55e" : "#ef4444",
    shape: "circle",
    text: usd(result.pnl),
  });
  game.pos = null;
  drawPosLines();
  const tone = result.pnl >= 0 ? "up" : "down";
  if (result.reason === "liq") toast("💥 Tasfiye oldun!", `Fiyat tasfiye seviyesine ulaştı, teminatın tamamı gitti (${usd(result.pnl)}).`, "down");
  else if (result.reason === "tp") toast("🎯 Hedefe ulaşıldı", `Kâr: ${usd(result.pnl)}`, tone);
  else if (result.reason === "sl") toast("🛑 Stop çalıştı", `Sonuç: ${usd(result.pnl)}. Stop seni daha büyük kayıptan korudu.`, tone);
  else if (result.reason === "manual") toast("Pozisyon kapatıldı", `Sonuç: ${usd(result.pnl)}`, tone);
  setDefaultMargin();
}

function step() {
  if (game.busy || game.left <= 0) return;
  game.cursor++;
  game.left--;
  const c = game.data.candles[game.cursor];
  drawStep(c);
  if (game.pos) {
    const r = checkCandle(game.pos, c);
    if (r) {
      close(r);
      stopPlay(); // bir şey olduysa otomatik oynatmayı durdur ki kullanıcı görsün
    }
  }
  render();
  if (game.left <= 0) endRound();
  else if (!game.pos && game.balance < 1) endRound(); // iflas
}

function setDefaultMargin() {
  $("margin").value = (Math.floor(available() * 0.25 * 100) / 100).toString().replace(".", ",");
}

// ---------------- Otomatik oynatma ----------------
function startPlay() {
  stopPlay();
  game.timer = setInterval(step, +$("speed").value);
  $("play").textContent = "⏸ Durdur";
}
function stopPlay() {
  clearInterval(game.timer);
  game.timer = null;
  $("play").textContent = "⏵ Otomatik oynat";
}

// ---------------- Bölüm / oyun akışı ----------------
function showModal(html) {
  $("modal").innerHTML = html;
  $("overlay").hidden = false;
}
const hideModal = () => ($("overlay").hidden = true);

async function startRound() {
  game.busy = true;
  stopPlay();
  showModal(`<h2>Bölüm ${game.round}/${ROUNDS}</h2><p>Gizli bir grafik hazırlanıyor…</p>`);
  try {
    game.data = await fetchRandomRound(game.used);
  } catch (err) {
    showModal(`<h2>Bir sorun oldu</h2><p>${esc(err.message)}</p><button class="big" id="retry">Tekrar dene</button>`);
    $("retry").onclick = startRound;
    return;
  }
  game.used.push(game.data.reveal.symbol);
  game.cursor = HISTORY - 1;
  game.left = PLAY;
  game.markers = [];
  game.roundTrades = [];
  game.roundStartBalance = game.balance;
  game.pos = null;
  drawPosLines();
  drawFull();
  setDefaultMargin();
  game.busy = false;
  hideModal();
  render();
}

function endRound() {
  stopPlay();
  if (game.pos) close(closeAt(game.pos, price(), "end"));
  render();
  const r = game.data.reveal;
  const roundPnl = game.balance - game.roundStartBalance;
  const marketChg = ((r.endPrice - r.startPrice) / r.startPrice) * 100;
  const wins = game.roundTrades.filter((t) => t.pnl > 0).length;
  game.results.push({ symbol: r.symbol, pnl: roundPnl });
  const bankrupt = game.balance < 1;
  const last = game.round >= ROUNDS || bankrupt;
  const fmtReal = (n) => n.toLocaleString("en-US", { maximumSignificantDigits: 6 });

  showModal(`
    <h2>${bankrupt ? "💥 İflas!" : `Bölüm ${game.round} bitti`}</h2>
    <div class="reveal">
      <p>Bu grafik aslında:</p>
      <div class="coin">${esc(r.symbol.replace("USDT", "/USDT"))}</div>
      <p>${dateTR(r.from)} – ${dateTR(r.to)} · ${esc(r.interval)}lik mumlar</p>
      <p>Gerçek fiyat: $${fmtReal(r.startPrice)} → $${fmtReal(r.endPrice)} <b class="${marketChg >= 0 ? "up" : "down"}">${pct(marketChg)}</b></p>
    </div>
    <div class="stat-grid">
      <div class="stat"><span>Bu bölüm</span><b class="${roundPnl >= 0 ? "up" : "down"}">${usd(roundPnl)}</b></div>
      <div class="stat"><span>İşlem / kazanan</span><b>${game.roundTrades.length} / ${wins}</b></div>
      <div class="stat"><span>Varlık</span><b>${usd(game.balance)}</b></div>
    </div>
    <p>${roundComment(roundPnl, marketChg, game.roundTrades)}</p>
    <button class="big" id="cont">${last ? "Sonuçları gör" : "Sonraki bölüm ▶"}</button>`);
  $("cont").onclick = () => {
    if (last) endGame(bankrupt);
    else {
      game.round++;
      startRound();
    }
  };
}

function roundComment(pnl, marketChg, trades) {
  if (!trades.length) return "Bu bölümde hiç işlem açmadın. Bazen beklemek de bir stratejidir.";
  if (trades.some((t) => t.reason === "liq")) return "Tasfiye oldun. Daha düşük kaldıraç ve stop kullanmak bu kaybı sınırlayabilirdi.";
  if (pnl > 0 && marketChg < 0) return "Fiyat düşmesine rağmen kazandın. Short'u ya da beklemeyi doğru kullandın! 👏";
  if (pnl > 0) return "Güzel bölüm! Kazanan işlemleri yönetmeyi başardın.";
  return "Bu bölüm kayıpla bitti. Kayıpları küçük tutmak (stop) uzun vadede en önemli beceridir.";
}

async function endGame(bankrupt) {
  const ret = ((game.balance - START_BALANCE) / START_BALANCE) * 100;
  const rank = await submit({ name: game.name || "Anonim", score: Math.round(game.balance * 100) / 100, ret, rounds: game.results.length });
  const best = game.results.reduce((a, b) => (b.pnl > a.pnl ? b : a), game.results[0]);
  showModal(`
    <h2>${bankrupt ? "Oyun bitti: iflas 💥" : "Oyun bitti! 🏁"}</h2>
    <div class="stat-grid">
      <div class="stat"><span>Son varlık</span><b>${usd(game.balance)}</b></div>
      <div class="stat"><span>Getiri</span><b class="${ret >= 0 ? "up" : "down"}">${pct(ret)}</b></div>
      <div class="stat"><span>Sıran</span><b>${rank}.</b></div>
    </div>
    ${best && best.pnl > 0 ? `<p>En iyi bölümün: ${esc(best.symbol.replace("USDT", ""))} (${usd(best.pnl)})</p>` : ""}
    <h3>🏆 Lider tablosu</h3>
    ${await boardHtml(rank)}
    <button class="big" id="again">Tekrar oyna</button>`);
  $("again").onclick = showStart;
}

async function boardHtml(highlightRank = 0) {
  const top = await getTop(10);
  if (!top.length) return `<p>Henüz skor yok. İlk sen ol!</p>`;
  const medal = ["🥇", "🥈", "🥉"];
  return `<table class="board">
    <thead><tr><th></th><th>Oyuncu</th><th>Varlık</th><th>Getiri</th></tr></thead>
    <tbody>${top.map((s, i) => `
      <tr class="${i + 1 === highlightRank ? "me" : ""}">
        <td class="medal">${medal[i] ?? i + 1}</td>
        <td>${esc(s.name)}</td>
        <td>${usd(s.score)}</td>
        <td class="${s.ret >= 0 ? "up" : "down"}">${pct(s.ret)}</td>
      </tr>`).join("")}</tbody></table>`;
}

async function showStart() {
  stopPlay();
  showModal(`
    <h2>🎮 Tredar Oyun</h2>
    <p>Gerçek geçmiş grafiklerde sanal parayla işlem yap. Hangi coin, hangi tarih? Bilmiyorsun, sadece grafiği okuyacaksın.</p>
    <ul class="rules">
      <li><b>${usd(START_BALANCE)}</b> sanal parayla başlarsın.</li>
      <li><b>${ROUNDS} bölüm</b> var. Her bölümde rastgele bir coinin rastgele bir dönemi gelir ve <b>${PLAY} mum</b> oynarsın.</li>
      <li>Long (yükseliş) veya Short (düşüş) aç, <b>1x–50x kaldıraç</b> seç, stop ve hedef koy.</li>
      <li>Fiyatlar endekse çevrilir (başlangıç = 100), tarih gizlenir. Böylece kimse hile yapamaz.</li>
      <li>Bölüm sonunda coin ve tarih açıklanır. Bakiyen sonraki bölüme taşınır.</li>
      <li>Tasfiye olursan teminatın gider. Paran biterse oyun biter.</li>
    </ul>
    <label class="muted small" for="nick">Oyuncu adın</label>
    <input id="nick" maxlength="20" placeholder="ör. BoğaAvcısı" value="${esc(game.name)}" />
    <button class="big" id="start">Oyuna başla ▶</button>
    <h3>🏆 Lider tablosu</h3>
    ${await boardHtml()}`);
  $("nick").focus();
  const go = () => {
    game.name = $("nick").value.trim().slice(0, 20) || "Anonim";
    save("tredar.game.name", game.name);
    game.round = 1;
    game.balance = START_BALANCE;
    game.results = [];
    game.used = [];
    startRound();
  };
  $("start").onclick = go;
  $("nick").onkeydown = (e) => e.key === "Enter" && go();
}

// ---------------- Olaylar ----------------
$("next").onclick = step;
$("skip10").onclick = () => {
  for (let i = 0; i < 10 && game.left > 0 && !game.busy; i++) {
    const hadPos = !!game.pos;
    step();
    if (hadPos && !game.pos) break; // pozisyon kapandıysa dur, kullanıcı görsün
  }
};
$("play").onclick = () => (game.timer ? stopPlay() : startPlay());
$("speed").onchange = () => game.timer && startPlay();
$("goLong").onclick = () => open("long");
$("goShort").onclick = () => open("short");
$("closePos").onclick = () => {
  if (!game.pos) return;
  close(closeAt(game.pos, price(), "manual"));
  render();
};
document.querySelectorAll(".pct-btns button").forEach((b) => {
  b.onclick = () => {
    $("margin").value = (Math.floor(available() * +b.dataset.pct) / 100).toString().replace(".", ",");
    renderPreview();
  };
});
["margin", "lev", "sl", "tp"].forEach((id) => $(id).addEventListener("input", renderPreview));
$("hints").checked = load("tredar.game.hints", true);
$("hints").onchange = () => {
  save("tredar.game.hints", $("hints").checked);
  renderHints();
};

document.addEventListener("keydown", (e) => {
  if (!$("overlay").hidden) return;
  if (["INPUT", "SELECT", "TEXTAREA"].includes(e.target.tagName)) return;
  if (e.key === "ArrowRight" || e.key === " ") {
    e.preventDefault();
    step();
  }
});

showStart();
