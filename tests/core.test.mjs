const C = await import("../supabase/functions/_shared/core.js");
const D = await import("../supabase/functions/_shared/deal.js");
let fail = 0;
const ok = (cond, msg) => { if (!cond) { fail++; console.log("FAIL", msg); } else console.log("ok  ", msg); };
const throwsGame = (fn, msg) => { try { fn(); fail++; console.log("FAIL (no throw)", msg); } catch (e) { ok(e instanceof C.GameError, msg + " -> " + e.message); } };
const persist = (s) => JSON.parse(JSON.stringify(s)); // DB'ye yazıp okumayı taklit et

// Sahte dealer: düz yükselen fiyat, ardından sert düşüş
const fakeDealer = async () => {
  const real = [];
  for (let i = 0; i < D.HISTORY + D.PLAY; i++) {
    const p = i < D.HISTORY + 20 ? 100 + i * 0.1 : 122 - (i - D.HISTORY - 20) * 2;
    real.push([i * 3600000, p, p + 0.5, p - 0.5, p + 0.05, 10 + (i % 7)]);
  }
  return { symbol: "TESTUSDT", code: "1h", secs: 3600, label: "1 saat", real };
};

let s = C.newGame("Tester");
let v = await C.dealRound(s, fakeDealer);
s = persist(s);
ok(v.fresh && v.candles.length === D.HISTORY, "round start sends exactly 200 history candles");
ok(Math.abs(v.candles.at(-1).close - 100) < 1e-9, "last visible close normalized to 100");
ok(!JSON.stringify(v).includes("TESTUSDT"), "view does not leak symbol while playing");
ok(v.candles.every((c) => c.time >= 946684800 && c.time < 946684800 + 400 * 3600), "timestamps are fake");

throwsGame(() => C.open(s, { side: "long", margin: 20000, leverage: 5 }), "margin above balance rejected");
throwsGame(() => C.open(s, { side: "long", margin: 100, leverage: 51 }), "leverage 51 rejected");
throwsGame(() => C.open(s, { side: "up", margin: 100, leverage: 5 }), "bad side rejected");
throwsGame(() => C.close(s), "close without position rejected");

v = C.open(s, { side: "long", margin: 1000, leverage: 10, slPct: 3 }); s = persist(s);
ok(v.position && v.position.leverage === 10 && v.candles.length === 0, "open long 10x, no new candles sent");
throwsGame(() => C.open(s, { side: "short", margin: 100, leverage: 2 }), "second position rejected");

v = C.step(s, 5); s = persist(s);
ok(v.candles.length === 5 && v.left === 95, "step 5 sends 5 candles, 95 left");
v = C.step(s, 999); s = persist(s);
ok(v.candles.length <= C.MAX_STEP, "step capped at MAX_STEP");

// Run until SL hits during the drop
let guard = 0;
while (s.pos && guard++ < 50) { v = C.step(s, 1); s = persist(s); }
ok(v.events.length === 1 && v.events[0].reason === "sl", "stop-loss triggered in the drop: " + v.events[0]?.reason);
ok(v.balance < 10000 + 1000, "balance updated after SL");

// Finish round
guard = 0;
while (s.status === "playing" && guard++ < 50) { v = C.step(s, 10); s = persist(s); }
ok(v.status === "round_end" && v.summary.reveal.symbol === "TESTUSDT", "round end reveals the symbol");
throwsGame(() => C.step(s, 1), "cannot step after round end");

// Play remaining rounds; go broke in round 2 with 50x short into the rise? use long 50x into drop
for (let r = 2; r <= C.ROUNDS && s.status !== "finished"; r++) {
  v = await C.dealRound(s, fakeDealer); s = persist(s);
  if (r === 2) {
    v = C.step(s, 10); s = persist(s); v = C.step(s, 10); s = persist(s); // move to ~idx 219 (top)
    v = C.open(s, { side: "long", margin: s.balance, leverage: 50 }); s = persist(s);
  }
  guard = 0;
  while (s.status === "playing" && guard++ < 50) { v = C.step(s, 10); s = persist(s); }
}
ok(v.status === "finished", "game finishes");
ok(v.final && v.final.bankrupt === true && v.final.score < 1, "all-in 50x long into the drop -> bankrupt, score " + v.final?.score);

// Real Binance dealer
const real = await D.dealRandomRound();
ok(real.real.length === D.HISTORY + D.PLAY, "real deal: " + real.symbol + " " + real.label + " " + new Date(real.real[D.HISTORY][0]).toISOString().slice(0, 10));
console.log(fail ? `\n${fail} FAILED` : "\nall passed");
process.exit(fail ? 1 : 0);
