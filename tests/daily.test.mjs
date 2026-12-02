const D = await import("../supabase/functions/_shared/deal.js");
let fail = 0;
const ok = (c, m) => { if (!c) { fail++; console.log("FAIL", m); } else console.log("ok  ", m); };
const S1 = "a".repeat(32), S2 = "b".repeat(32);
const sameChart = (x, y) => x.symbol === y.symbol && x.real[0][0] === y.real[0][0] && x.real.at(-1)[4] === y.real.at(-1)[4];
const day = (x) => `${x.symbol} ${x.label} ${new Date(x.real[D.HISTORY][0]).toISOString().slice(0, 10)}`;

const r1 = D.seededRandom("x"), r2 = D.seededRandom("x"), r3 = D.seededRandom("y");
const a = [r1(), r1(), r1()], b = [r2(), r2(), r2()], c = [r3(), r3(), r3()];
ok(JSON.stringify(a) === JSON.stringify(b), "same seed -> same sequence");
ok(JSON.stringify(a) !== JSON.stringify(c), "different seed -> different sequence");

// Gizli değer yoksa / kısaysa grafik üretilmez
let threw = false;
try { await D.dealDailyRound("2026-11-28", 1, []); } catch { threw = true; }
ok(threw, "no secret -> refuses to deal");
threw = false;
try { await D.dealDailyRound("2026-11-28", 1, [], "short"); } catch { threw = true; }
ok(threw, "short secret -> refuses to deal");

const d1 = await D.dealDailyRound("2026-11-28", 1, [], S1);
const d2 = await D.dealDailyRound("2026-11-28", 1, [], S1);
ok(sameChart(d1, d2), `same secret+day+round -> identical chart (${day(d1)})`);
const other = await D.dealDailyRound("2026-11-28", 1, [], S2);
ok(!sameChart(d1, other), `different secret -> different chart (${day(other)}) — code alone can't predict it`);
const d3 = await D.dealDailyRound("2026-11-28", 2, [d1.symbol], S1);
ok(d3.symbol !== d1.symbol, `round 2 excludes round 1 coin (${d3.symbol})`);
const d4 = await D.dealDailyRound("2026-11-29", 1, [], S1);
ok(!sameChart(d4, d1), `next day -> different chart (${day(d4)})`);
ok(d1.real.at(-1)[0] < Date.parse("2026-11-28") - 29 * 86400000, "daily chart ends >30 days before challenge date");
console.log(fail ? `\n${fail} FAILED` : "\nall passed");
process.exit(fail ? 1 : 0);
