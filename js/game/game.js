// Tredar Oyun arayüzü. Kurallar backend'de (yerel: tarayıcıda, çevrimiçi: Supabase sunucusunda)
// çalışır; bu dosya sadece gelen görünümü (view) çizer ve kullanıcının isteklerini iletir.

import { unrealized, MAINTENANCE_RATE } from "../../supabase/functions/_shared/engine.js";
import { createBackend } from "./backend.js";
import { ema, bollinger } from "../indicators.js";
import { analyze } from "../signals.js";
import { load, save } from "../storage.js";

const backend = createBackend();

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
  if (v.status !== "playing" && prevStatus === "playing") {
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
  $("skip10").disabled = off || ui.busy;
  $("play").disabled = off;
  $("closePos").disabled = ui.busy;
  if (!ui.v?.position) renderPreview();
}

function renderPreview() {
  const m = parseNum($("margin").value);
  const lev = +$("lev").value;
  $("levLabel").textContent = `${lev}x`;
  const off = !ui.v || ui.v.status !== "playing" || ui.busy;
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
// Aynı anda tek istek: sunucuya sırayla gider
async function act(fn) {
  if (ui.busy) return null;
  ui.busy = true;
  renderControls();
  try {
    const v = await fn();
    applyView(v);
    return v;
  } catch (err) {
    stopPlay();
    toast("Olmadı", err.message, "down");
    return null;
  } finally {
    ui.busy = false;
    renderControls();
  }
}

const stepOnce = () => act(() => backend.step(1));

function openTrade(side) {
  const margin = parseNum($("margin").value);
  if (!(margin > 0) || margin > available() + 1e-9) return;
  act(() => backend.open({
    side,
    margin: Math.min(margin, available()),
    leverage: +$("lev").value,
    slPct: parseNum($("sl").value),
    tpPct: parseNum($("tp").value),
  }));
}

// ---------------- Otomatik oynatma ----------------
async function startPlay() {
  const id = Date.now();
  ui.playing = id;
  $("play").textContent = "⏸ Durdur";
  while (ui.playing === id && ui.v?.status === "playing") {
    const t0 = Date.now();
    const v = await stepOnce();
    if (!v || v.events.length) break; // hata ya da işlem kapandıysa dur, kullanıcı görsün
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

async function startGame() {
  showModal(`<h2>Bölüm 1/5</h2><p>Gizli bir grafik hazırlanıyor…</p>`);
  try {
    ui.v = null;
    applyView(await backend.start(ui.name));
    hideModal();
  } catch (err) {
    showModal(`<h2>Bir sorun oldu</h2><p>${esc(err.message)}</p><button class="big" id="retry">Tekrar dene</button>`);
    $("retry").onclick = startGame;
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
  showModal(`
    <h2>${f.bankrupt ? "Oyun bitti: iflas 💥" : "Oyun bitti! 🏁"}</h2>
    <div class="stat-grid">
      <div class="stat"><span>Son varlık</span><b>${usd(f.score)}</b></div>
      <div class="stat"><span>Getiri</span><b class="${f.ret >= 0 ? "up" : "down"}">${pct(f.ret)}</b></div>
      <div class="stat"><span>Sıran</span><b>${f.rank ? `${f.rank}.` : "-"}</b></div>
    </div>
    ${f.best && f.best.pnl > 0 ? `<p>En iyi bölümün: ${esc(f.best.symbol.replace("USDT", ""))} (${usd(f.best.pnl)})</p>` : ""}
    <h3>🏆 Lider tablosu</h3>
    ${await boardHtml(f.rank)}
    <button class="link-btn" id="renameFinal">✎ Tablodaki adını değiştir (${esc(ui.name)})</button>
    <button class="big" id="again">Tekrar oyna</button>`);
  $("again").onclick = showStart;
  $("renameFinal").onclick = () => showRename(() => showFinal(v));
}

// Ad değiştirme penceresi. onDone verilirse kapanınca o ekrana döner, yoksa oyuna döner.
function showRename(onDone) {
  stopPlay();
  showModal(`
    <h2>Oyuncu adı</h2>
    <p>Yeni adın bu oyunun skoruna da yazılır.</p>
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
      ui.name = await backend.rename(input.value);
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

async function boardHtml(highlightRank = 0) {
  let top;
  try {
    top = await backend.top(10);
  } catch (err) {
    return `<p>Lider tablosu alınamadı: ${esc(err.message)}</p>`;
  }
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
  const mode = backend.online
    ? `<p class="mode online">🌍 Çevrimiçi: skorun herkesin gördüğü lider tablosuna yazılır.</p>`
    : `<p class="mode">💻 Yerel mod: skorlar sadece bu tarayıcıda tutulur.</p>`;
  showModal(`
    <h2>🎮 Tredar Oyun</h2>
    <p>Gerçek geçmiş grafiklerde sanal parayla işlem yap. Hangi coin, hangi tarih? Bilmiyorsun, sadece grafiği okuyacaksın.</p>
    <ul class="rules">
      <li><b>$10.000</b> sanal parayla başlarsın.</li>
      <li><b>5 bölüm</b> var. Her bölümde rastgele bir coinin rastgele bir dönemi gelir ve <b>100 mum</b> oynarsın.</li>
      <li>Long (yükseliş) veya Short (düşüş) aç, <b>1x–50x kaldıraç</b> seç, stop ve hedef koy.</li>
      <li>Fiyatlar endekse çevrilir (başlangıç = 100), tarih gizlenir. Böylece kimse hile yapamaz.</li>
      <li>Bölüm sonunda coin ve tarih açıklanır. Bakiyen sonraki bölüme taşınır.</li>
      <li>Tasfiye olursan teminatın gider. Paran biterse oyun biter.</li>
    </ul>
    ${mode}
    <label class="muted small" for="nick">Oyuncu adın</label>
    <input id="nick" maxlength="20" placeholder="ör. BoğaAvcısı" value="${esc(ui.name)}" />
    <button class="big" id="start">Oyuna başla ▶</button>
    <h3>🏆 Lider tablosu</h3>
    <div id="board"><p class="muted">Yükleniyor…</p></div>`);
  $("nick").focus();
  const go = () => {
    ui.name = $("nick").value.trim().slice(0, 20) || "Anonim";
    save("tredar.game.name", ui.name);
    renderPlayer();
    startGame();
  };
  $("start").onclick = go;
  $("nick").onkeydown = (e) => e.key === "Enter" && go();
  const board = await boardHtml();
  if ($("board")) $("board").innerHTML = board;
}

// ---------------- Olaylar ----------------
$("playerBtn").onclick = () => showRename();
$("next").onclick = stepOnce;
$("skip10").onclick = () => act(() => backend.step(10));
$("play").onclick = () => (ui.playing ? stopPlay() : startPlay());
$("goLong").onclick = () => openTrade("long");
$("goShort").onclick = () => openTrade("short");
$("closePos").onclick = () => act(() => backend.close());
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
    stepOnce();
  }
});

renderPlayer();
showStart();
