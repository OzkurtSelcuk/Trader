// Tredar oyun sunucusu (Supabase Edge Function).
// Oyunun tüm kuralları burada, sunucuda çalışır: grafik burada seçilir, mumlar oyuncuya
// tek tek gönderilir, işlemler burada hesaplanır ve skoru tabloya sadece bu fonksiyon yazar.
//
// İstek: POST { action, ...parametreler }
//   start  { name }                                  -> yeni oyun + 1. bölüm
//   step   { gameId, count }                         -> mum ilerlet
//   open   { gameId, side, margin, leverage, slPct, tpPct }
//   close  { gameId }
//   next   { gameId }                                -> sonraki bölüm
//   resume { gameId }                                -> mevcut durumu tekrar al
//   rename { gameId, name }                          -> oyuncu adını değiştir
//   top    { limit }                                 -> lider tablosu

import { createClient } from "jsr:@supabase/supabase-js@2";
import * as core from "../_shared/core.js";
import { dealRandomRound } from "../_shared/deal.js";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function loadGame(id: unknown) {
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(400, "Geçersiz oyun.");
  const { data, error } = await db.from("games").select("state").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError(404, "Oyun bulunamadı.");
  return data.state;
}

async function saveGame(id: string, state: any) {
  const { error } = await db.from("games")
    .update({ state, status: state.status, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw error;
}

// Oyun bittiyse skoru tabloya yaz ve sırayı ekle (tekrar çağrılırsa aynı kaydı kullanır)
async function withRank(id: string, state: any, view: any) {
  if (state.status !== "finished" || !state.final) return view;
  const { error } = await db.from("scores").upsert(
    { game_id: id, name: state.name, score: state.final.score, ret: state.final.ret },
    { onConflict: "game_id", ignoreDuplicates: true },
  );
  if (error) throw error;
  const { count, error: e2 } = await db.from("scores").select("id", { count: "exact", head: true }).gt("score", state.final.score);
  if (e2) throw e2;
  view.final = { ...view.final, rank: (count ?? 0) + 1 };
  return view;
}

async function handle(body: any) {
  switch (body.action) {
    case "start": {
      const state = core.newGame(core.cleanName(body.name));
      const view = await core.dealRound(state, dealRandomRound);
      const { data, error } = await db.from("games")
        .insert({ name: state.name, status: state.status, state })
        .select("id").single();
      if (error) throw error;
      return { gameId: data.id, ...view };
    }
    case "step":
    case "open":
    case "close":
    case "next":
    case "resume": {
      const id = body.gameId;
      const state = await loadGame(id);
      let view;
      if (body.action === "step") view = core.step(state, body.count);
      else if (body.action === "open") view = core.open(state, body);
      else if (body.action === "close") view = core.close(state);
      else if (body.action === "next") view = await core.dealRound(state, dealRandomRound);
      else view = core.current(state);
      if (body.action !== "resume") await saveGame(id, state);
      return { gameId: id, ...(await withRank(id, state, view)) };
    }
    case "rename": {
      const id = body.gameId;
      const state = await loadGame(id);
      const name = core.rename(state, body.name);
      const { error } = await db.from("games").update({ name, state, updated_at: new Date().toISOString() }).eq("id", id);
      if (error) throw error;
      // Oyun bitmiş ve skor yazılmışsa tablodaki adı da güncelle
      const { error: e2 } = await db.from("scores").update({ name }).eq("game_id", id);
      if (e2) throw e2;
      return { name };
    }
    case "top": {
      const limit = Math.max(1, Math.min(50, Math.floor(+body.limit) || 10));
      const { data, error } = await db.from("scores").select("name, score, ret, created_at")
        .order("score", { ascending: false }).order("created_at", { ascending: true }).limit(limit);
      if (error) throw error;
      return { top: data.map((r: any) => ({ name: r.name, score: +r.score, ret: +r.ret, date: r.created_at })) };
    }
    default:
      throw new HttpError(400, "Bilinmeyen işlem.");
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Sadece POST." }, 405);
  try {
    const body = await req.json();
    return json(await handle(body));
  } catch (e) {
    if (e instanceof core.GameError) return json({ error: e.message }, 400);
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    console.error(e);
    return json({ error: "Sunucu hatası, tekrar dene." }, 500);
  }
});
