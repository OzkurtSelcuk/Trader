const E = await import("../supabase/functions/_shared/engine.js");
let fail = 0;
const near = (a, b, msg) => { if (Math.abs(a - b) > 1e-6 * Math.max(1, Math.abs(b))) { fail++; console.log("FAIL", msg, a, "!=", b); } else console.log("ok  ", msg); };
const eq = (a, b, msg) => { if (a !== b) { fail++; console.log("FAIL", msg, a, "!=", b); } else console.log("ok  ", msg); };

// Long 10x, 100$ margin at 100
let p = E.openPosition({ side: "long", margin: 100, leverage: 10, price: 100 });
near(p.size, 1000, "size");
near(p.liq, 100 * (1 - (0.1 - 0.005)), "long liq = 90.5");
near(E.unrealized(p, 110), 100, "+10% move = +100$ at 10x");
let c = E.closeAt(p, 110, "manual");
near(c.pnl, 100 - 0.5 - 1100 * 0.0005, "manual close pnl incl fees");

// Short 20x liq
let s = E.openPosition({ side: "short", margin: 50, leverage: 20, price: 200 });
near(s.liq, 200 * (1 + (0.05 - 0.005)), "short liq = 209");
let r = E.checkCandle(s, { open: 201, high: 210, low: 199, close: 205 });
eq(r?.reason, "liq", "short liquidated when high crosses liq");
near(r.pnl, -50 - s.openFee, "liq loses full margin");

// SL before liq; same candle hits SL and TP -> SL (conservative)
p = E.openPosition({ side: "long", margin: 100, leverage: 5, price: 100, slPct: 2, tpPct: 4 });
r = E.checkCandle(p, { open: 100, high: 105, low: 97, close: 101 });
eq(r?.reason, "sl", "SL wins when both hit");
near(r.exit, 98, "SL fill at 98");

// Gap below SL fills at open
r = E.checkCandle(p, { open: 96, high: 97, low: 95, close: 96 });
eq(r?.reason, "sl", "gap SL");
near(r.exit, 96, "gap fill at open");

// TP hit
r = E.checkCandle(p, { open: 101, high: 104.5, low: 99, close: 104 });
eq(r?.reason, "tp", "TP hit");
near(r.exit, 104, "TP fill at 104");

// Short TP
s = E.openPosition({ side: "short", margin: 100, leverage: 3, price: 100, tpPct: 5 });
r = E.checkCandle(s, { open: 99, high: 100, low: 94, close: 95 });
eq(r?.reason, "tp", "short TP");
near(r.exit, 95, "short TP fill 95");

// Nothing hit
r = E.checkCandle(s, { open: 99, high: 100, low: 97, close: 98 });
eq(r, null, "no trigger");

// SL set beyond liq -> liq happens first
p = E.openPosition({ side: "long", margin: 100, leverage: 50, price: 100, slPct: 10 });
r = E.checkCandle(p, { open: 100, high: 100, low: 97, close: 98 });
eq(r?.reason, "liq", "SL beyond liq ignored, liquidated");

// Loss capped at margin on manual close beyond liq price (shouldn't happen but guard)
c = E.closeAt(E.openPosition({ side: "long", margin: 10, leverage: 10, price: 100 }), 50, "manual");
eq(c.pnl < -10 - 1, false, "loss capped near margin");

console.log(fail ? `\n${fail} FAILED` : "\nall passed");
process.exit(fail ? 1 : 0);
