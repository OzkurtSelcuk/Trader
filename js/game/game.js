// BlindTrade Oyun arayüzü. Kurallar backend'de (yerel: tarayıcıda, çevrimiçi: Supabase sunucusunda)
// çalışır; bu dosya sadece gelen görünümü (view) çizer ve kullanıcının isteklerini iletir.

import { unrealized, MAINTENANCE_RATE } from "../../supabase/functions/_shared/engine.js";
import { localBackend, remoteBackend, onlineAvailable } from "./backend.js";
import { getSession, signIn, signOut, providers } from "../auth.js";
import { ema, bollinger } from "../indicators.js";
import { analyze } from "../signals.js";
import { load, save } from "../storage.js";

const local = localBackend();
const remote = onlineAvailable ? remoteBackend() : null;
let backend = local; // oynanan oyunun backend'i (misafir: yerel, giriş yapmış: sunucu)

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const usd = (n) => `${n < 0 ? "−" : ""}$${Math.abs(n).toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const px = (n) => n.toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: n >= 10 ? 2 : 4 });
const pct = (n, d = 1) => `${n >= 0 ? "+" : "−"}%${Math.abs(n).toFixed(d).replace(".", ",")}`;
const dateTR = (ms) => new Date(ms).toLocaleDateString("tr-TR", { day: "numeric", month: "long", year: "numeric" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// "1.000,5" veya "1000.5" yazımını anlar
function parseNum(v) {
  let s = String(v).trim().replace(/\s/g, "");
  if (!s) return null;
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : null;
}

const ui = {
  name: load("tredar.game.name", ""),
  session: null,    // giriş oturumu (Google / GitHub)
  me: null,         // sunucudaki profil + bugünkü meydan okuma durumu
  v: null,          // sunucudan/yerelden gelen son görünüm
  candles: [],      // şu ana kadar açılmış mumlar
  posLines: [],
  posKey: null,     // açık pozisyonun kimliği (çizgileri gereksiz yere yeniden çizmemek için)
  busy: false,
  playing: 0,       // otomatik oynatma döngüsünün kimliği (0 = kapalı)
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

const price = () => ui.candles[ui.candles.length - 1].close;
const volBar = (c) => ({ time: c.time, value: c.volume, color: c.close >= c.open ? "rgba(34,197,94,.35)" : "rgba(239,68,68,.35)" });
const toLine = (cs, vals) => vals.map((v, i) => (v == null ? null : { time: cs[i].time, value: v })).filter(Boolean);

function drawFull() {
  const cs = ui.candles;
  const closes = cs.map((c) => c.close);
  candleSeries.setData(cs);
  volumeSeries.setData(cs.map(volBar));
  ema20S.setData(toLine(cs, ema(closes, 20)));
  ema50S.setData(toLine(cs, ema(closes, 50)));
  const bb = bollinger(closes, 20, 2);
  bbUpS.setData(toLine(cs, bb.upper));
  bbLowS.setData(toLine(cs, bb.lower));
  chart.priceScale("right").applyOptions({ autoScale: true });
  chart.timeScale().setVisibleLogicalRange({ from: cs.length - 110, to: cs.length + 12 });
}

function drawStep(c) {
  candleSeries.update(c);
  volumeSeries.update(volBar(c));
  const closes = ui.candles.map((x) => x.close);
  ema20S.update({ time: c.time, value: ema(closes, 20).at(-1) });
  ema50S.update({ time: c.time, value: ema(closes, 50).at(-1) });
  const bb = bollinger(closes, 20, 2);
  bbUpS.update({ time: c.time, value: bb.upper.at(-1) });
  bbLowS.update({ time: c.time, value: bb.lower.at(-1) });
}

// İşlem işaretlerini bu bölümün işlemlerinden yeniden kur
function drawMarkers() {
  const v = ui.v;
  const m = [];
  const openMark = (p) => ({
    time: p.openTime,
    position: p.side === "long" ? "belowBar" : "aboveBar",
    color: p.side === "long" ? "#22c55e" : "#ef4444",
    shape: p.side === "long" ? "arrowUp" : "arrowDown",
    text: `${p.side === "long" ? "Long" : "Short"} ${p.leverage}x`,
  });
  for (const t of v.trades) {
    m.push(openMark(t));
    m.push({
      time: t.closeTime,
      position: t.side === "long" ? "aboveBar" : "belowBar",
      color: t.pnl >= 0 ? "#22c55e" : "#ef4444",
      shape: "circle",
      text: usd(t.pnl),
    });
  }
  if (v.position) m.push(openMark(v.position));
  m.sort((a, b) => a.time - b.time);
  candleSeries.setMarkers(m);
}

function drawPosLines() {
  const p = ui.v.position;
  const key = p ? `${p.openTime}|${p.side}|${p.entry}` : null;
  if (key === ui.posKey) return;
  ui.posKey = key;
  ui.posLines.forEach((l) => candleSeries.removePriceLine(l));
  ui.posLines = [];
  if (!p) return;
  const add = (price, color, title, style = LightweightCharts.LineStyle.Solid) =>
    ui.posLines.push(candleSeries.createPriceLine({ price, color, lineWidth: 1, lineStyle: style, axisLabelVisible: true, title }));
  add(p.entry, "#94a3b8", `Giriş ${p.side === "long" ? "Long" : "Short"} ${p.leverage}x`);
  add(p.liq, "#f97316", "Tasfiye", LightweightCharts.LineStyle.Dashed);
  if (p.sl) add(p.sl, "#ef4444", "Stop", LightweightCharts.LineStyle.Dotted);
  if (p.tp) add(p.tp, "#22c55e", "Hedef", LightweightCharts.LineStyle.Dotted);
}

// ---------------- Görünümü uygula ----------------
function applyView(v) {
  const prevStatus = ui.v?.status;
  if (v.fresh) {
    ui.candles = v.candles.slice();
    ui.posKey = "reset";
    drawFull();
  } else {
    for (const c of v.candles) {
      ui.candles.push(c);
      drawStep(c);
    }
  }
  ui.v = v;
  drawMarkers();
  drawPosLines();
  for (const t of v.events) tradeToast(t);
  if (v.fresh) setDefaultMargin();
  render();
  // Bölüm bitti (ya da bölüm arasında bırakılmış bir oyuna geri dönüldü)
  if (v.status !== "playing" && (prevStatus === "playing" || v.fresh)) {
    stopPlay();
    showRoundEnd(v);
  }
}

function tradeToast(t) {
  const tone = t.pnl >= 0 ? "up" : "down";
  if (t.reason === "liq") toast("💥 Tasfiye oldun!", `Fiyat tasfiye seviyesine ulaştı, teminatın tamamı gitti (${usd(t.pnl)}).`, "down");
  else if (t.reason === "tp") toast("🎯 Hedefe ulaşıldı", `Kâr: ${usd(t.pnl)}`, tone);
  else if (t.reason === "sl") toast("🛑 Stop çalıştı", `Sonuç: ${usd(t.pnl)}. Stop seni daha büyük kayıptan korudu.`, tone);
  else if (t.reason === "manual") toast("Pozisyon kapatıldı", `Sonuç: ${usd(t.pnl)}`, tone);
  if (t.reason !== "end") setDefaultMargin();
}

// ---------------- Arayüz ----------------
const available = () => (ui.v ? ui.v.balance - (ui.v.position ? ui.v.position.margin : 0) : 0);
const equity = () => ui.v.balance + (ui.v.position ? unrealized(ui.v.position, price()) : 0);

function render() {
  const v = ui.v;
  if (!v) return;
  $("modeChip").textContent = v.mode === "daily" ? "📅 Günün meydan okuması" : "🎲 Pratik";
  $("round").textContent = v.round;
  $("rounds").textContent = v.rounds;
  $("left").textContent = v.left;
  $("ivl").textContent = v.intervalLabel;

  const eq = equity();
  $("equity").textContent = usd(eq);
  const chg = ((eq - v.startBalance) / v.startBalance) * 100;
  $("equityChg").textContent = pct(chg);
  $("equityChg").className = `chg ${chg >= 0 ? "up" : "down"}`;
  $("avail").textContent = usd(available());

  renderControls();
  $("tradeCard").hidden = !!v.position;
  $("posCard").hidden = !v.position;
  if (v.position) renderPosition();
  else renderPreview();
  renderHints();
  renderLog();
}

function renderControls() {
  const off = !ui.v || ui.v.status !== "playing" || ui.v.left <= 0;
  $("next").disabled = off || ui.busy;
  document.querySelectorAll(".ff button").forEach((b) => (b.disabled = off || ui.busy));
  if (ui.v) $("skipDay").title = `1 günlük mum ileri (${candlesPerDay()} mum)`;
  $("play").disabled = off;
  // Otomatik oynatma sürerken de kapatılabilir; sadece istek sıradayken tekrar tıklanamaz
  $("closePos").disabled = !!ui.tradePending;
  $("closePos").textContent = ui.tradePending ? "Kapatılıyor…" : "Pozisyonu kapat";
  if (!ui.v?.position) renderPreview();
}

function renderPreview() {
  const m = parseNum($("margin").value);
  const lev = +$("lev").value;
  $("levLabel").textContent = `${lev}x`;
  // Otomatik oynatma sürerken de işlem açılabilir (istek sıraya alınır)
  const off = !ui.v || ui.v.status !== "playing" || ui.tradePending;
  const disabled = !(m > 0 && m <= available() + 1e-9) || off;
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
  const p = ui.v.position;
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
  if (!show || ui.candles.length < 60) return;
  const { summary, signals } = analyze(ui.candles);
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
  const trades = ui.v.trades;
  if (!trades.length) {
    $("log").innerHTML = `<p class="muted small">Henüz işlem yok.</p>`;
    return;
  }
  $("log").innerHTML = trades.slice().reverse().map((t) => `
    <div class="log-row">
      <span>${t.side === "long" ? "Long" : "Short"} ${t.leverage}x · ${REASON[t.reason] ?? ""}</span>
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

function setDefaultMargin() {
  $("margin").value = (Math.floor(available() * 0.25 * 100) / 100).toString().replace(".", ",");
}

// ---------------- İstekler ----------------
// İstekler sunucuya sırayla gider (aynı anda iki istek durumu bozmasın diye).
// - Mum ilerletme istekleri: o an başka istek varsa atlanır (birikmesin).
// - İşlem aç/kapat: SIRAYA alınır; o anki mum isteği biter bitmez, bir sonraki mumdan önce
//   uygulanır. Böylece otomatik oynatmayı durdurmadan pozisyon açıp kapatılabilir.
let queue = Promise.resolve();
let pending = 0; // sırada bekleyen + çalışan istek sayısı

function act(fn, { skipIfBusy = false } = {}) {
  if (skipIfBusy && pending > 0) return Promise.resolve(null);
  pending++;
  ui.busy = true;
  renderControls();
  const run = async () => {
    try {
      const v = await fn();
      if (v) applyView(v);
      return v;
    } catch (err) {
      stopPlay();
      toast("Olmadı", err.message, "down");
      return null;
    } finally {
      pending--;
      ui.busy = pending > 0;
      renderControls();
    }
  };
  const p = queue.then(run);
  queue = p.catch(() => {});
  return p;
}

const stepOnce = () => act(() => backend.step(1), { skipIfBusy: true });

// Bir günde kaç mum var (1 saatlik: 24, 4 saatlik: 6)
const candlesPerDay = () => (ui.v?.intervalLabel === "4 saat" ? 6 : 24);

// İleri sar: "5", "20", "day" veya "end". Pozisyon kapanırsa sunucu/çekirdek o mumda durur.
function fastForward(kind) {
  if (!ui.v || ui.v.status !== "playing") return;
  stopPlay();
  const n = kind === "end" ? ui.v.left : kind === "day" ? candlesPerDay() : +kind;
  act(() => backend.step(Math.min(n, ui.v.left)), { skipIfBusy: true });
}

// Aç/kapat isteği sıradayken butonu "bekliyor" göster ve ikinci tıklamayı engelle
ui.tradePending = false;

function openTrade(side) {
  const margin = parseNum($("margin").value);
  if (ui.tradePending || !(margin > 0) || margin > available() + 1e-9) return;
  const params = {
    side,
    margin,
    leverage: +$("lev").value,
    slPct: parseNum($("sl").value),
    tpPct: parseNum($("tp").value),
  };
  ui.tradePending = true;
  renderControls();
  act(async () => {
    // Sıra gelene kadar durum değişmiş olabilir (bölüm bitti, pozisyon açıldı…)
    if (ui.v?.status !== "playing" || ui.v.position) return null;
    return backend.open({ ...params, margin: Math.min(params.margin, available()) });
  }).finally(() => {
    ui.tradePending = false;
    renderControls();
  });
}

function closeTrade() {
  if (ui.tradePending || !ui.v?.position) return;
  ui.tradePending = true;
  renderControls();
  act(async () => {
    // Sıra gelene kadar stop/hedef/tasfiye ile zaten kapanmış olabilir
    if (ui.v?.status !== "playing" || !ui.v.position) return null;
    return backend.close();
  }).finally(() => {
    ui.tradePending = false;
    renderControls();
  });
}

// ---------------- Otomatik oynatma ----------------
async function startPlay() {
  const id = Date.now();
  ui.playing = id;
  $("play").textContent = "⏸ Durdur";
  while (ui.playing === id && ui.v?.status === "playing") {
    const t0 = Date.now();
    // Sırada bekleyen bir aç/kapat isteği varsa önce o çalışır, mum ondan sonra ilerler
    const v = await act(() => backend.step(1));
    if (ui.playing !== id) break; // kullanıcı durdurdu ya da hata oldu
    // Stop / hedef / tasfiye oldu: dur ki kullanıcı ne olduğunu görsün
    if (v?.events?.some((e) => e.reason !== "manual")) break;
    const wait = +$("speed").value - (Date.now() - t0);
    if (wait > 0) await sleep(wait);
  }
  if (ui.playing === id) stopPlay();
}
function stopPlay() {
  ui.playing = 0;
  $("play").textContent = "⏵ Otomatik oynat";
}

// ---------------- Pencereler ----------------
function showModal(html) {
  $("modal").innerHTML = html;
  $("overlay").hidden = false;
}
const hideModal = () => ($("overlay").hidden = true);

// mode: "daily" | "free". resumeId verilirse yarım kalan oyuna dönülür.
// Günün meydan okuması sunucuda (giriş gerekir), serbest/pratik oyun her zaman tarayıcıda oynanır.
async function startGame(mode = "free", resumeId = null) {
  if (mode === "daily" && !(ui.session && remote)) return showStart();
  backend = mode === "daily" ? remote : local;
  showModal(`<h2>${mode === "daily" ? "📅 Günün meydan okuması" : "🎲 Serbest oyun"}</h2><p>Gizli bir grafik hazırlanıyor…</p>`);
  try {
    ui.v = null;
    const v = resumeId ? await backend.resume(resumeId) : await backend.start(mode, ui.name);
    if (v.status === "playing") hideModal();
    applyView(v); // bölüm arasında bırakılmışsa bölüm sonu penceresini kendisi açar
  } catch (err) {
    showModal(`<h2>Bir sorun oldu</h2><p>${esc(err.message)}</p>
      <div class="row-btns"><button id="home">Ana ekran</button><button class="big" id="retry">Tekrar dene</button></div>`);
    $("retry").onclick = () => startGame(mode, resumeId);
    $("home").onclick = showStart;
  }
}

async function nextRound() {
  showModal(`<h2>Bölüm ${ui.v.round + 1}/${ui.v.rounds}</h2><p>Gizli bir grafik hazırlanıyor…</p>`);
  try {
    applyView(await backend.next());
    hideModal();
  } catch (err) {
    showModal(`<h2>Bir sorun oldu</h2><p>${esc(err.message)}</p><button class="big" id="retry">Tekrar dene</button>`);
    $("retry").onclick = nextRound;
  }
}

function showRoundEnd(v) {
  const s = v.summary;
  const r = s.reveal;
  const marketChg = ((r.endPrice - r.startPrice) / r.startPrice) * 100;
  const last = v.status === "finished";
  const bankrupt = last && v.final?.bankrupt;
  const fmtReal = (n) => n.toLocaleString("en-US", { maximumSignificantDigits: 6 });

  showModal(`
    <h2>${bankrupt ? "💥 İflas!" : `Bölüm ${v.round} bitti`}</h2>
    <div class="reveal">
      <p>Bu grafik aslında:</p>
      <div class="coin">${esc(r.symbol.replace("USDT", "/USDT"))}</div>
      <p>${dateTR(r.from)} – ${dateTR(r.to)} · ${esc(r.interval)}lik mumlar</p>
      <p>Gerçek fiyat: $${fmtReal(r.startPrice)} → $${fmtReal(r.endPrice)} <b class="${marketChg >= 0 ? "up" : "down"}">${pct(marketChg)}</b></p>
    </div>
    <div class="stat-grid">
      <div class="stat"><span>Bu bölüm</span><b class="${s.roundPnl >= 0 ? "up" : "down"}">${usd(s.roundPnl)}</b></div>
      <div class="stat"><span>İşlem / kazanan</span><b>${s.trades} / ${s.wins}</b></div>
      <div class="stat"><span>Varlık</span><b>${usd(v.balance)}</b></div>
    </div>
    <p>${roundComment(s, marketChg)}</p>
    <button class="big" id="cont">${last ? "Sonuçları gör" : "Sonraki bölüm ▶"}</button>`);
  $("cont").onclick = () => (last ? showFinal(v) : nextRound());
}

function roundComment(s, marketChg) {
  if (!s.trades) return "Bu bölümde hiç işlem açmadın. Bazen beklemek de bir stratejidir.";
  if (s.liquidated) return "Tasfiye oldun. Daha düşük kaldıraç ve stop kullanmak bu kaybı sınırlayabilirdi.";
  if (s.roundPnl > 0 && marketChg < 0) return "Fiyat düşmesine rağmen kazandın. Short'u ya da beklemeyi doğru kullandın! 👏";
  if (s.roundPnl > 0) return "Güzel bölüm! Kazanan işlemleri yönetmeyi başardın.";
  return "Bu bölüm kayıpla bitti. Kayıpları küçük tutmak (stop) uzun vadede en önemli beceridir.";
}

async function showFinal(v) {
  const f = v.final;
  const board = v.mode === "daily" ? "daily" : "local";
  const rankLabel = board === "daily" ? "Bugünkü sıran" : "Sıran (bu tarayıcı)";
  showModal(`
    <h2>${f.bankrupt ? "Oyun bitti: iflas 💥" : "Oyun bitti! 🏁"}</h2>
    <div class="stat-grid">
      <div class="stat"><span>Son varlık</span><b>${usd(f.score)}</b></div>
      <div class="stat"><span>Getiri</span><b class="${f.ret >= 0 ? "up" : "down"}">${pct(f.ret)}</b></div>
      <div class="stat"><span>${rankLabel}</span><b>${f.rank ? `${f.rank}.` : "-"}</b></div>
    </div>
    ${f.best && f.best.pnl > 0 ? `<p>En iyi bölümün: ${esc(f.best.symbol.replace("USDT", ""))} (${usd(f.best.pnl)})</p>` : ""}
    ${v.mode === "daily" ? `<p>Yarın yeni bir meydan okuma gelecek. Bu arada pratik oyunda kendini geliştirebilirsin.</p>` : ""}
    ${v.mode !== "daily" && remote ? `<p class="mode">Pratik oyunlar lider tablosuna yazılmaz. ${ui.session ? "Yarışmak için günün meydan okumasını oyna." : "Giriş yaparsan günün meydan okumasında herkesle yarışabilirsin."}</p>` : ""}
    <h3>🏆 Lider tablosu</h3>
    ${boardTabsHtml()}
    <button class="link-btn" id="renameFinal">✎ Tablodaki adını değiştir (${esc(ui.name)})</button>
    <button class="big" id="again">Ana ekrana dön</button>`);
  $("again").onclick = showStart;
  $("renameFinal").onclick = () => showRename(() => showFinal(v));
  wireBoardTabs(board, f.rank);
}

// Ad değiştirme penceresi. onDone verilirse kapanınca o ekrana döner, yoksa oyuna döner.
function showRename(onDone) {
  stopPlay();
  showModal(`
    <h2>Oyuncu adı</h2>
    <p>${ui.session && remote ? "Yeni adın lider tablolarındaki tüm skorlarında görünür." : "Yeni adın bu oyunun skoruna da yazılır."}</p>
    <input id="renameInput" maxlength="20" value="${esc(ui.name)}" />
    <div class="row-btns">
      <button id="renameCancel">İptal</button>
      <button class="big" id="renameSave">Kaydet</button>
    </div>`);
  const input = $("renameInput");
  input.focus();
  input.select();
  const done = () => (onDone ? onDone() : hideModal());
  const saveName = async () => {
    $("renameSave").disabled = true;
    try {
      // Giriş yapılmışsa profildeki ad (tüm skorlar) değişir; açık pratik oyunun adı da güncellenir
      ui.name = ui.session && remote ? await remote.rename(input.value) : input.value;
      ui.name = await local.rename(ui.name);
      save("tredar.game.name", ui.name);
      renderPlayer();
      toast("Ad güncellendi", ui.name, "up");
      done();
    } catch (err) {
      $("renameSave").disabled = false;
      toast("Olmadı", err.message, "down");
    }
  };
  $("renameSave").onclick = saveName;
  $("renameCancel").onclick = done;
  input.onkeydown = (e) => {
    if (e.key === "Enter") saveName();
    if (e.key === "Escape") done();
  };
}

function renderPlayer() {
  $("playerName").textContent = ui.name || "Anonim";
}

// Lider tablosu: "daily" (bugün), "alltime" (serbest oyunda herkesin en iyisi), "local" (bu tarayıcı)
function boardTabsHtml() {
  const tabs = remote
    ? `<button data-board="daily">📅 Bugün</button><button data-board="alltime">🏆 Tüm zamanlar</button><button data-board="local">💻 Bu tarayıcı</button>`
    : `<button data-board="local">💻 Bu tarayıcı</button>`;
  return `<div class="board-tabs">${tabs}</div><div id="board"><p class="muted">Yükleniyor…</p></div>`;
}

function wireBoardTabs(initial, highlightRank = 0) {
  const tabs = document.querySelectorAll(".board-tabs button");
  const show = async (board) => {
    tabs.forEach((b) => b.classList.toggle("active", b.dataset.board === board));
    $("board").innerHTML = `<p class="muted">Yükleniyor…</p>`;
    const html = await boardHtml(board, board === initial ? highlightRank : 0);
    if ($("board")) $("board").innerHTML = html;
  };
  tabs.forEach((b) => (b.onclick = () => show(b.dataset.board)));
  show(remote ? initial : "local");
}

async function boardHtml(board, highlightRank = 0) {
  let top;
  try {
    top = board === "local" ? await local.top(board, 10) : await remote.top(board, 10);
  } catch (err) {
    return `<p>Lider tablosu alınamadı: ${esc(err.message)}</p>`;
  }
  if (!top.length) return `<p>${board === "daily" ? "Bugün henüz kimse bitirmedi. İlk sen ol!" : "Henüz skor yok. İlk sen ol!"}</p>`;
  const medal = ["🥇", "🥈", "🥉"];
  if (board === "alltime") {
    // Günlük meydan okumalardaki toplam getiri: tek bir şanslı gün değil, istikrar kazanır
    return `<p class="muted small">Günün meydan okumalarındaki toplam getiri. Her gün oynamak ve kayıpları küçük tutmak kazandırır.</p>
      <table class="board">
      <thead><tr><th></th><th>Oyuncu</th><th>Toplam</th><th>Gün</th><th>Ortalama</th></tr></thead>
      <tbody>${top.map((s, i) => `
        <tr>
          <td class="medal">${medal[i] ?? i + 1}</td>
          <td>${esc(s.name)}</td>
          <td class="${s.total >= 0 ? "up" : "down"}">${pct(s.total)}</td>
          <td>${s.days}</td>
          <td class="${s.avg >= 0 ? "up" : "down"}">${pct(s.avg)}</td>
        </tr>`).join("")}</tbody></table>`;
  }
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

const RULES = `
  <ul class="rules">
    <li><b>$10.000</b> sanal parayla başlarsın. <b>5 bölüm</b> var, her bölümde <b>100 mum</b> oynarsın.</li>
    <li>Long (yükseliş) veya Short (düşüş) aç, <b>1x–50x kaldıraç</b> seç, stop ve hedef koy.</li>
    <li>Fiyatlar endekse çevrilir (başlangıç = 100), coin ve tarih gizlenir. Bölüm sonunda açıklanır.</li>
    <li>Tasfiye olursan teminatın gider. Paran biterse oyun biter.</li>
  </ul>`;

// Misafir (giriş yapmadan, yerel) oyun formu
const guestForm = () => `
  <label class="muted small" for="nick">Oyuncu adın</label>
  <input id="nick" maxlength="20" placeholder="ör. BoğaAvcısı" value="${esc(ui.name)}" />
  <button class="big" id="guestStart">${remote ? "Misafir olarak oyna" : "Oyuna başla ▶"}</button>`;

function wireGuestForm() {
  const go = () => {
    ui.name = $("nick").value.trim().slice(0, 20) || "Anonim";
    save("tredar.game.name", ui.name);
    renderPlayer();
    startGame("free");
  };
  $("guestStart").onclick = go;
  $("nick").onkeydown = (e) => e.key === "Enter" && go();
}

function dailyCard() {
  const d = ui.me?.daily;
  let action;
  if (!d) action = `<p class="muted small">Durum alınamadı.</p>`;
  else if (d.status === "finished")
    action = `<p class="done">✅ Bugünü bitirdin: <b>${usd(d.score)}</b> (${pct(d.ret)}) · <b>${d.rank}.</b> sıra<br><span class="muted small">Yeni meydan okuma yarın 00:00'da.</span></p>`;
  else if (d.status === "playing") action = `<button class="big" id="daily">Devam et (Bölüm ${d.round}/5) ▶</button>`;
  else action = `<button class="big" id="daily">Bugünü oyna ▶</button>`;
  const t = ui.me?.totals;
  const totals = t
    ? `<p class="muted small">Tüm zamanlar: <b class="${t.total >= 0 ? "up" : "down"}">${pct(t.total)}</b> · ${t.days} gün · <b>${t.rank}.</b> sıra</p>`
    : "";
  return `
    <div class="mode-card daily">
      <h3>📅 Günün meydan okuması</h3>
      <p>Bugün herkes aynı 5 grafiği oynuyor. <b>Tek hakkın var.</b> Getirin "Bugün" ve "Tüm zamanlar" tablolarına yazılır.</p>
      ${totals}
      ${action}
    </div>`;
}

// Hesap silme (KVKK): onay penceresi → sunucuda kullanıcıyı ve tüm verilerini sil
function showDeleteAccount() {
  showModal(`
    <h2>Hesabını sil</h2>
    <p>Takma adın, tüm oyunların ve lider tablolarındaki skorların <b>kalıcı olarak</b> silinecek. Bu işlem geri alınamaz.</p>
    <p>Bu tarayıcıdaki pratik skorların ve ayarların ayrıca silinmez; istersen tarayıcı verilerini temizleyebilirsin.</p>
    <div class="row-btns">
      <button id="delCancel">Vazgeç</button>
      <button class="big danger" id="delConfirm">Evet, kalıcı olarak sil</button>
    </div>`);
  $("delCancel").onclick = showStart;
  $("delConfirm").onclick = async () => {
    $("delConfirm").disabled = true;
    try {
      await remote.deleteAccount();
      await signOut();
      ui.session = null;
      ui.me = null;
      toast("Hesabın silindi", "Tüm verilerin kaldırıldı.", "up");
      showStart();
    } catch (err) {
      $("delConfirm").disabled = false;
      toast("Silinemedi", err.message, "down");
    }
  };
}

async function showStart() {
  stopPlay();
  showModal(`<h2>🎮 BlindTrade Oyun</h2><p>Yükleniyor…</p>`);
  let meError = null;
  let loginError = null;
  if (remote) {
    // Girişten dönüşte Supabase bir hata gönderdiyse (adres çubuğunda ?error=... veya #error=...) yakala
    const params = new URLSearchParams(location.search + "&" + location.hash.replace(/^#/, ""));
    if (params.get("error")) loginError = params.get("error_description") || params.get("error");
    const hadCode = params.has("code");
    try {
      ui.session = await getSession();
    } catch (err) {
      ui.session = null;
      loginError ??= err.message;
    }
    if (hadCode && !ui.session) loginError ??= "Giriş kodu oturuma çevrilemedi. Girişi aynı tarayıcı penceresinde baştan dene.";
    if (loginError) console.error("Giriş hatası:", loginError);
    // Adres çubuğundaki giriş kodunu / hata bilgisini temizle
    if (params.has("code") || params.has("error")) history.replaceState(null, "", location.pathname);
    if (ui.session) {
      try {
        ui.me = await remote.me();
        ui.name = ui.me.nickname;
        renderPlayer();
      } catch (err) {
        meError = err.message;
      }
    }
  }

  let body;
  if (!remote) {
    // Supabase ayarlı değil: sadece yerel oyun
    body = `<p class="mode">💻 Yerel mod: skorlar sadece bu tarayıcıda tutulur.</p>${guestForm()}`;
  } else if (!ui.session) {
    const LOGIN = {
      google: `<button class="big login google" data-provider="google"><span class="g">G</span> Google ile giriş yap</button>`,
      github: `<button class="big login github" data-provider="github"><svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg> GitHub ile giriş yap</button>`,
    };
    body = `
      ${loginError ? `<p class="mode login-error">⚠ Giriş tamamlanamadı: ${esc(loginError)}</p>` : ""}
      <div class="login-btns">${providers.map((p) => LOGIN[p]).join("")}</div>
      <p class="muted small center">Günün meydan okumasına katılmak ve lider tablolarına girmek için giriş yap.</p>
      <details class="guest"><summary>Giriş yapmadan misafir olarak pratik yap</summary>
        <p class="muted small">Rastgele grafiklerle pratik yaparsın; skorun sadece bu tarayıcıda kalır.</p>
        ${guestForm()}
      </details>`;
  } else {
    body = `
      <p class="mode online">👋 Merhaba <b>${esc(ui.name)}</b>
        <button class="link-btn" id="logout">Çıkış yap</button> · <button class="link-btn" id="deleteAcc">Hesabımı sil</button></p>
      ${meError ? `<p class="down">${esc(meError)}</p>` : ""}
      <div class="mode-cards">
        ${dailyCard()}
        <div class="mode-card">
          <h3>🎲 Pratik</h3>
          <p>Rastgele grafikler, sınırsız deneme. Lider tablosuna yazılmaz; sadece "Bu tarayıcı" sekmesinde görünür.</p>
          <button class="big" id="free">Pratik yap ▶</button>
        </div>
      </div>`;
  }

  showModal(`
    <h2>🎮 BlindTrade Oyun</h2>
    <p>Gerçek geçmiş grafiklerde sanal parayla işlem yap. Hangi coin, hangi tarih? Bilmiyorsun, sadece grafiği okuyacaksın.</p>
    ${RULES}
    ${body}
    <h3>🏆 Lider tablosu</h3>
    ${boardTabsHtml()}
    <p class="muted small center footer-links"><a href="../gizlilik/" target="_blank" rel="noopener">Gizlilik ve KVKK</a> · Yatırım tavsiyesi değildir.</p>`);
  if ($("deleteAcc")) $("deleteAcc").onclick = showDeleteAccount;

  if ($("guestStart")) wireGuestForm();
  document.querySelectorAll("button.login").forEach((b) => {
    b.onclick = async () => {
      try {
        await signIn(b.dataset.provider); // Google / GitHub sayfasına yönlendirir
      } catch (err) {
        toast("Giriş başlatılamadı", err.message, "down");
      }
    };
  });
  if ($("logout")) $("logout").onclick = async () => {
    await signOut();
    ui.session = null;
    ui.me = null;
    showStart();
  };
  if ($("daily")) $("daily").onclick = () => startGame("daily", ui.me?.daily?.status === "playing" ? ui.me.daily.gameId : null);
  if ($("free")) $("free").onclick = () => startGame("free");
  wireBoardTabs(remote ? "daily" : "local");
}

// ---------------- Olaylar ----------------
$("playerBtn").onclick = () => showRename();
$("next").onclick = stepOnce;
document.querySelectorAll(".ff button").forEach((b) => (b.onclick = () => fastForward(b.dataset.skip)));
$("play").onclick = () => (ui.playing ? stopPlay() : startPlay());
$("goLong").onclick = () => openTrade("long");
$("goShort").onclick = () => openTrade("short");
$("closePos").onclick = closeTrade;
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
  if (e.key === "ArrowRight" && e.shiftKey) {
    e.preventDefault();
    fastForward("5");
  } else if (e.key === "ArrowRight" || e.key === " ") {
    e.preventDefault();
    stepOnce();
  }
});

renderPlayer();
showStart();
