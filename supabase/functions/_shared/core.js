// Oyunun kuralları ve durumu. Hem tarayıcıda (yerel mod) hem sunucuda (çevrimiçi mod)
// aynı kod çalışır. Çevrimiçi modda bu dosya sunucuda çalıştığı için oyuncu gelecekteki
// mumları göremez ve sonucu değiştiremez.
//
// Durum (state) düz bir JSON nesnesidir; sunucu her istekte veritabanından okuyup geri yazar.

import { openPosition, checkCandle, closeAt, MAX_LEVERAGE } from "./engine.js";
import { HISTORY, PLAY, disguise } from "./deal.js";

export const ROUNDS = 5;
export const START_BALANCE = 10000;
export const MAX_STEP = 100; // tek istekte en fazla kaç mum ilerlenebilir (ileri sarma için bölümün tamamı)

export class GameError extends Error {}

// Oyuncu adını temizle: kontrol karakterlerini at, boşlukları sadeleştir, 20 karakterle sınırla
export function cleanName(raw) {
  const name = String(raw ?? "").replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim().slice(0, 20);
  return name || "Anonim";
}

// İlk girişte kullanılacak varsayılan takma ad. Gerçek tam ad herkese açık tabloda
// görünmesin diye kısaltılır: "Selçuk Özkurt" -> "Selçuk Ö.", "Ali Rıza Kaya" -> "Ali K.".
// Ad yoksa rastgele bir ad verilir (e-posta kullanılmaz; kimliği ele verebilir).
// Oyuncu sonra istediği gibi değiştirebilir.
export function defaultNickname(fullName) {
  const parts = String(fullName ?? "").replace(/[\u0000-\u001f\u007f]/g, "").trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    const last = parts[parts.length - 1];
    return cleanName(`${parts[0]} ${last.charAt(0).toLocaleUpperCase("tr-TR")}.`);
  }
  if (parts.length === 1) return cleanName(parts[0]);
  return `Oyuncu${1000 + Math.floor(Math.random() * 9000)}`;
}

// Oyun sırasında (veya bittikten sonra) adı değiştir
export function rename(s, name) {
  s.name = cleanName(name);
  return s.name;
}

// mode: "free" (serbest, rastgele grafikler) veya "daily" (günün meydan okuması; date = "YYYY-MM-DD")
export function newGame(name, { mode = "free", date = null } = {}) {
  return {
    v: 1,
    name,
    mode,
    date,
    round: 0,
    rounds: ROUNDS,
    startBalance: START_BALANCE,
    balance: START_BALANCE,
    status: "dealing", // dealing | playing | round_end | finished
    deal: null,
    cursor: 0,
    left: 0,
    pos: null,
    roundStartBalance: START_BALANCE,
    trades: [],
    results: [],
    used: [],
    summary: null,
    final: null,
  };
}

const candlesOf = (s) => disguise(s.deal.real, s.deal.secs);

// Yeni bölüm başlat (ilk bölüm dahil). dealer: rastgele grafik getiren fonksiyon.
export async function dealRound(s, dealer) {
  if (s.status !== "dealing" && s.status !== "round_end") throw new GameError("Şu an yeni bölüm başlatılamaz.");
  const deal = await dealer(s.used);
  s.round += 1;
  s.deal = deal;
  s.used.push(deal.symbol);
  s.cursor = HISTORY - 1;
  s.left = PLAY;
  s.pos = null;
  s.trades = [];
  s.roundStartBalance = s.balance;
  s.summary = null;
  s.status = "playing";
  return view(s, 0, []);
}

// n mum ilerle
export function step(s, n = 1) {
  assertPlaying(s);
  n = Math.max(1, Math.min(MAX_STEP, Math.floor(+n) || 1));
  const cs = candlesOf(s);
  const from = s.cursor + 1;
  const events = [];
  for (let i = 0; i < n && s.left > 0; i++) {
    s.cursor++;
    s.left--;
    const c = cs[s.cursor];
    if (s.pos) {
      const r = checkCandle(s.pos, c);
      if (r) {
        events.push(settle(s, r, c.time));
        break; // pozisyon kapandıysa dur, oyuncu görsün
      }
    }
  }
  if (s.left <= 0 || isBroke(s)) endRound(s, cs, events);
  return view(s, from, events, cs);
}

export function open(s, p) {
  assertPlaying(s);
  if (s.pos) throw new GameError("Zaten açık bir pozisyonun var.");
  if (s.left <= 0) throw new GameError("Bu bölümde mum kalmadı.");
  const side = p.side;
  if (side !== "long" && side !== "short") throw new GameError("Geçersiz yön.");
  const leverage = Math.floor(+p.leverage);
  if (!(leverage >= 1 && leverage <= MAX_LEVERAGE)) throw new GameError(`Kaldıraç 1 ile ${MAX_LEVERAGE} arasında olmalı.`);
  const margin = +p.margin;
  if (!(margin > 0)) throw new GameError("Teminat sıfırdan büyük olmalı.");
  if (margin > s.balance + 1e-9) throw new GameError("Teminat bakiyenden fazla.");
  const slPct = p.slPct == null || p.slPct === "" ? null : +p.slPct;
  const tpPct = p.tpPct == null || p.tpPct === "" ? null : +p.tpPct;
  if (slPct != null && !(slPct > 0 && slPct < 100)) throw new GameError("Stop yüzdesi 0 ile 100 arasında olmalı.");
  if (tpPct != null && !(tpPct > 0 && tpPct <= 1000)) throw new GameError("Hedef yüzdesi geçersiz.");

  const cs = candlesOf(s);
  const c = cs[s.cursor];
  s.pos = openPosition({ side, margin: Math.min(margin, s.balance), leverage, price: c.close, slPct, tpPct });
  s.pos.openTime = c.time;
  return view(s, s.cursor + 1, [], cs);
}

export function close(s) {
  assertPlaying(s);
  if (!s.pos) throw new GameError("Açık pozisyon yok.");
  const cs = candlesOf(s);
  const c = cs[s.cursor];
  const events = [settle(s, closeAt(s.pos, c.close, "manual"), c.time)];
  if (isBroke(s)) endRound(s, cs, events);
  return view(s, s.cursor + 1, events, cs);
}

// Mevcut durumu (yeniden bağlanınca vb.) baştan gönder
export function current(s) {
  return view(s, 0, []);
}

// ---------------- iç yardımcılar ----------------

function assertPlaying(s) {
  if (s.status !== "playing") throw new GameError("Bölüm şu an oynanmıyor.");
}

const isBroke = (s) => !s.pos && s.balance < 1;

function settle(s, r, time) {
  const p = s.pos;
  s.balance = Math.max(0, s.balance + r.pnl);
  const trade = {
    side: p.side, leverage: p.leverage, margin: p.margin, entry: p.entry, exit: r.exit,
    pnl: r.pnl, reason: r.reason, openTime: p.openTime, closeTime: time,
  };
  s.trades.push(trade);
  s.pos = null;
  return trade;
}

function endRound(s, cs, events) {
  if (s.pos) {
    const c = cs[s.cursor];
    events.push(settle(s, closeAt(s.pos, c.close, "end"), c.time));
  }
  const real = s.deal.real;
  const roundPnl = s.balance - s.roundStartBalance;
  s.summary = {
    reveal: {
      symbol: s.deal.symbol,
      interval: s.deal.label,
      from: real[HISTORY][0],
      to: real[s.cursor][0],
      startPrice: real[HISTORY - 1][4],
      endPrice: real[s.cursor][4],
    },
    roundPnl,
    trades: s.trades.length,
    wins: s.trades.filter((t) => t.pnl > 0).length,
    liquidated: s.trades.some((t) => t.reason === "liq"),
  };
  s.results.push({ symbol: s.deal.symbol, pnl: roundPnl });
  const bankrupt = s.balance < 1;
  if (s.round >= ROUNDS || bankrupt) {
    s.status = "finished";
    s.final = {
      score: Math.round(s.balance * 100) / 100,
      ret: ((s.balance - s.startBalance) / s.startBalance) * 100,
      bankrupt,
      best: s.results.reduce((a, b) => (b.pnl > a.pnl ? b : a), s.results[0]),
    };
  } else {
    s.status = "round_end";
  }
}

// Oyuncuya gönderilen görünüm: sadece şu ana kadar açılmış mumlar, gerçek coin/tarih yok
// (bölüm bitince summary.reveal ile açıklanır).
function view(s, from, events, cs = candlesOf(s)) {
  return {
    mode: s.mode ?? "free",
    date: s.date ?? null,
    status: s.status,
    round: s.round,
    rounds: s.rounds,
    left: s.left,
    balance: s.balance,
    startBalance: s.startBalance,
    intervalLabel: s.deal.label,
    fresh: from === 0,
    candles: cs.slice(from, s.cursor + 1),
    position: s.pos,
    trades: s.trades,
    events,
    summary: s.status === "playing" ? null : s.summary,
    final: s.final,
  };
}
