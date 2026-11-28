// Oyunun nerede çalıştığını soyutlar:
// - Çevrimiçi: kurallar Supabase sunucusunda çalışır, ortak lider tablosu (hile korumalı)
// - Yerel: aynı kurallar tarayıcıda çalışır, lider tablosu sadece bu tarayıcıda
// İkisi de aynı fonksiyonları ve aynı görünüm (view) nesnesini döner.

import { SUPABASE_URL, SUPABASE_ANON_KEY } from "../config.js";
import * as core from "../../supabase/functions/_shared/core.js";
import { dealRandomRound } from "../../supabase/functions/_shared/deal.js";
import { getTop, submit, renameScore } from "./leaderboard.js";

export function createBackend() {
  return SUPABASE_URL && SUPABASE_ANON_KEY ? remoteBackend() : localBackend();
}

function localBackend() {
  let s = null;
  const finish = async (v) => {
    if (v.status === "finished" && v.final && !s.submitted) {
      s.submitted = true;
      const { rank, id } = await submit({ name: s.name, score: v.final.score, ret: v.final.ret, rounds: s.results.length });
      s.rank = rank;
      s.scoreId = id;
    }
    if (v.final) v.final.rank = s.rank;
    return v;
  };
  return {
    online: false,
    async start(name) {
      s = core.newGame(name);
      return core.dealRound(s, dealRandomRound);
    },
    async step(count) { return finish(core.step(s, count)); },
    async open(p) { return core.open(s, p); },
    async close() { return finish(core.close(s)); },
    async next() { return core.dealRound(s, dealRandomRound); },
    async top(limit = 10) { return getTop(limit); },
    async rename(name) {
      const clean = core.cleanName(name);
      if (s) {
        core.rename(s, clean);
        if (s.scoreId) await renameScore(s.scoreId, clean);
      }
      return clean;
    },
  };
}

function remoteBackend() {
  const url = `${SUPABASE_URL.replace(/\/$/, "")}/functions/v1/tredar-game`;
  let gameId = null;
  async function call(action, payload = {}) {
    let res;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
        body: JSON.stringify({ action, gameId, ...payload }),
      });
    } catch {
      throw new Error("Sunucuya ulaşılamadı. İnternet bağlantını kontrol et.");
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Sunucu hatası (${res.status})`);
    if (data.gameId) gameId = data.gameId;
    return data;
  }
  return {
    online: true,
    async start(name) {
      gameId = null;
      return call("start", { name });
    },
    step: (count) => call("step", { count }),
    open: (p) => call("open", p),
    close: () => call("close"),
    next: () => call("next"),
    async top(limit = 10) {
      return (await call("top", { limit })).top;
    },
    async rename(name) {
      const clean = core.cleanName(name);
      if (gameId) return (await call("rename", { name: clean })).name;
      return clean;
    },
  };
}
