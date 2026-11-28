// Risk hesaplayıcı: "Ne kadar alayım, stopu nereye koyayım?"
// Mantık: Kullanıcı bir işlemde bakiyesinin en fazla %X'ini kaybetmeyi kabul eder.
// Stop mesafesi belli olunca pozisyon büyüklüğü = riske edilen para / stop mesafesi.

import { atr } from "./indicators.js";
import { findLevels } from "./levels.js";
import { load, save } from "./storage.js";

const KEY = "tredar.risk";
const fmtP = (n) => n.toLocaleString("tr-TR", n < 1 ? { maximumSignificantDigits: 4 } : { maximumFractionDigits: 2 });
const fmtU = (n) => n.toLocaleString("tr-TR", { maximumFractionDigits: 2 });
const fmtQ = (n) => n.toLocaleString("tr-TR", { maximumSignificantDigits: 6 });
// Sayı okuma: hem "1.000,50" (Türkçe) hem "1000.50" yazımını anlar.
// Virgül varsa Türkçe kabul et; "59.213" gibi nokta+3 hane gruplarını binlik say.
function num(v) {
  let s = String(v).trim().replace(/\s/g, "");
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  return parseFloat(s);
}

// Otomatik stop: yakında destek (long) / direnç (short) varsa onun biraz ötesi,
// yoksa 1,5 ATR (ortalama mum boyunun 1,5 katı) uzağı.
export function autoStop(candles, entry, side) {
  const a = atr(candles, 14).at(-1);
  const { supports, resistances } = findLevels(candles);
  if (side === "long") {
    const s = supports.find((l) => l.price < entry && entry - l.price <= 3 * a);
    if (s) return { price: s.price - 0.3 * a, reason: `en yakın desteğin (${fmtP(s.price)}) biraz altı` };
    return { price: entry - 1.5 * a, reason: "ortalama mum boyunun 1,5 katı aşağısı (yakında destek yok)" };
  }
  const r = resistances.find((l) => l.price > entry && l.price - entry <= 3 * a);
  if (r) return { price: r.price + 0.3 * a, reason: `en yakın direncin (${fmtP(r.price)}) biraz üstü` };
  return { price: entry + 1.5 * a, reason: "ortalama mum boyunun 1,5 katı yukarısı (yakında direnç yok)" };
}

export function calculate({ balance, riskPct, entry, stop, side }) {
  const riskMoney = balance * (riskPct / 100);
  const dist = Math.abs(entry - stop);
  if (!(dist > 0)) return null;
  if ((side === "long" && stop >= entry) || (side === "short" && stop <= entry)) return { error: side === "long" ? "Alış (long) işleminde stop, giriş fiyatının altında olmalı." : "Satış (short) işleminde stop, giriş fiyatının üstünde olmalı." };
  const qty = riskMoney / dist;
  const notional = qty * entry;
  const dir = side === "long" ? 1 : -1;
  return {
    riskMoney,
    distPct: (dist / entry) * 100,
    qty,
    notional,
    leverage: notional / balance,
    tp2: entry + dir * dist * 2,
    tp3: entry + dir * dist * 3,
  };
}

export function initRisk({ root, getContext, onLines }) {
  const f = (name) => root.querySelector(`[name=${name}]`);
  const out = root.querySelector(".risk-out");
  const saved = load(KEY, { balance: "1000", riskPct: "1", side: "long", show: true });
  f("balance").value = saved.balance;
  f("riskPct").value = saved.riskPct;
  f("show").checked = saved.show;
  root.querySelector(`[name=side][value=${saved.side}]`).checked = true;

  const side = () => root.querySelector("[name=side]:checked").value;

  function update() {
    const { candles } = getContext();
    if (!candles.length) return;
    const price = candles.at(-1).close;
    f("entry").placeholder = `Güncel: ${fmtP(price)}`;
    f("stop").placeholder = "Otomatik";

    const balance = num(f("balance").value);
    const riskPct = num(f("riskPct").value);
    const entry = f("entry").value ? num(f("entry").value) : price;
    save(KEY, { balance: f("balance").value, riskPct: f("riskPct").value, side: side(), show: f("show").checked });

    if (!(balance > 0) || !(riskPct > 0) || !(entry > 0)) {
      out.innerHTML = `<p class="muted">Bakiye ve risk yüzdesini gir.</p>`;
      onLines(null);
      return;
    }

    let stop, stopReason;
    if (f("stop").value) {
      stop = num(f("stop").value);
      stopReason = "senin belirlediğin seviye";
    } else {
      ({ price: stop, reason: stopReason } = autoStop(candles, entry, side()));
    }

    const r = calculate({ balance, riskPct, entry, stop, side: side() });
    if (!r || r.error) {
      out.innerHTML = `<p class="down">${r?.error ?? "Stop, giriş fiyatından farklı olmalı."}</p>`;
      onLines(null);
      return;
    }

    const coin = getContext().symbol.replace(/USDT$/, "");
    const warn = [];
    if (riskPct > 2) warn.push("Tek işlemde bakiyenin %2'sinden fazlasını riske atmak, art arda birkaç kayıpta hesabı ciddi eritir. Profesyoneller genelde %0,5–2 arası kullanır.");
    if (r.leverage > 1) warn.push(`Bu pozisyon bakiyenden büyük: yaklaşık ${r.leverage.toFixed(1).replace(".", ",")}x kaldıraç gerekir. Kaldıraçta stop çalışmazsa kayıp planladığından büyük olabilir.`);
    if (r.distPct < 0.3) warn.push("Stop çok yakın; normal fiyat dalgalanması bile stopu tetikleyebilir.");

    out.innerHTML = `
      <div class="risk-grid">
        <span>Stop</span><b class="down">${fmtP(stop)}</b>
        <span>Stop mesafesi</span><b>%${r.distPct.toFixed(2).replace(".", ",")}</b>
        <span>Alınacak miktar</span><b>${fmtQ(r.qty)} ${coin}</b>
        <span>Pozisyon büyüklüğü</span><b>${fmtU(r.notional)} USDT</b>
        <span>Stop olursa kayıp</span><b class="down">−${fmtU(r.riskMoney)} USDT</b>
        <span>Hedef 1 (1:2)</span><b class="up">${fmtP(r.tp2)} <small>+${fmtU(r.riskMoney * 2)}</small></b>
        <span>Hedef 2 (1:3)</span><b class="up">${fmtP(r.tp3)} <small>+${fmtU(r.riskMoney * 3)}</small></b>
      </div>
      <p class="risk-explain">Stop: ${stopReason}. Fiyat stopa gelirse bakiyenin %${String(riskPct).replace(".", ",")}'ini (${fmtU(r.riskMoney)} USDT) kaybedersin. Hedef 1'e ulaşırsa bunun 2 katı kazanırsın. Bu oranla, işlemlerinin yarısından azı tutsa bile uzun vadede kârda kalabilirsin.</p>
      ${warn.map((w) => `<p class="risk-warn">⚠ ${w}</p>`).join("")}`;

    onLines(f("show").checked ? { entry, stop, tp2: r.tp2, tp3: r.tp3 } : null);
  }

  root.addEventListener("input", update);
  root.querySelector(".use-price").addEventListener("click", () => {
    f("entry").value = "";
    f("stop").value = "";
    update();
  });
  return { update };
}
