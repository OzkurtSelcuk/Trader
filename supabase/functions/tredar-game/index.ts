// Tredar oyun sunucusu (Supabase Edge Function) — Günün meydan okuması.
// Kurallar burada, sunucuda çalışır: grafik burada seçilir, mumlar oyuncuya adım adım
// gönderilir, işlemler burada hesaplanır ve skoru tabloya sadece bu fonksiyon yazar.
// Serbest (pratik) oyun sunucuya hiç uğramaz; tamamen tarayıcıda çalışır.
// Yarışmak için Google ile giriş gerekir (Authorization: Bearer <kullanıcı oturum anahtarı>).
//
// İstek: POST { action, ...parametreler }
//   me             {}                               -> profil, bugünkü durum, toplam istatistik (giriş)
//   start          {}                               -> bugünün meydan okumasını başlat / devam et (giriş)
//   step           { gameId, count }                -> mum ilerlet                                (giriş)
//   open           { gameId, side, margin, leverage, slPct, tpPct }                               (giriş)
//   close          { gameId }                                                                    (giriş)
//   next           { gameId }                       -> sonraki bölüm                              (giriş)
//   resume         { gameId }                       -> yarım kalan oyuna dön                      (giriş)
//   rename         { name }                         -> takma adı değiştir                         (giriş)
//   delete_account {}                               -> hesabı ve tüm verileri sil                 (giriş)
//   top            { board: "daily" | "alltime", limit }  -> lider tablosu                         (herkese açık)

import { createClient } from "jsr:@supabase/supabase-js@2";
import * as core from "../_shared/core.js";
import { dealDailyRound } from "../_shared/deal.js";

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

// Günün meydan okuması Türkiye saatine göre gece yarısı yenilenir
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Istanbul" }).format(new Date());

async function getUser(req: Request) {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const { data, error } = await db.auth.getUser(token);
  if (error || !data?.user) return null;
  return data.user;
}

function requireUser(user: any) {
  if (!user) throw new HttpError(401, "Yarışmak için giriş yapmalısın.");
  return user;
}

// Profili getir; yoksa varsayılan takma ad oluştur:
// gerçek ad varsa kısaltılmış hali ("Selçuk Özkurt" -> "Selçuk Ö."), yoksa GitHub kullanıcı adı
// (zaten herkese açık bir takma ad), o da yoksa rastgele "OyuncuNNNN".
async function profileOf(user: any) {
  const { data, error } = await db.from("profiles").select("nickname").eq("id", user.id).maybeSingle();
  if (error) throw error;
  if (data) return data.nickname as string;
  const meta = user.user_metadata ?? {};
  const realName = meta.full_name || meta.name;
  const handle = meta.user_name || meta.preferred_username;
  const nickname = realName ? core.defaultNickname(realName) : handle ? core.cleanName(handle) : core.defaultNickname("");
  const { error: e2 } = await db.from("profiles").upsert({ id: user.id, nickname }, { onConflict: "id", ignoreDuplicates: true });
  if (e2) throw e2;
  return nickname;
}

// Günlük grafik seçiminin gizli tohumu. Kod herkese açık olduğu için bu değer olmadan
// herkes yarının grafiklerini önceden hesaplayabilirdi. Ayarlanmamışsa günlük oyun başlamaz.
// Ayarlamak için: npx supabase secrets set DAILY_SECRET=$(openssl rand -hex 32)
const DAILY_SECRET = Deno.env.get("DAILY_SECRET") ?? "";

// Günlük bölümleri önbellekten ver; yoksa üret ve sakla. Böylece herkes aynı veriyi alır.
function dailyDealer(date: string, round: number) {
  return async (used: string[]) => {
    const get = () => db.from("daily_rounds").select("deal").eq("challenge_date", date).eq("round", round).maybeSingle();
    let { data, error } = await get();
    if (error) throw error;
    if (data) return data.deal;
    if (DAILY_SECRET.length < 16) {
      console.error("DAILY_SECRET ayarlanmamış ya da çok kısa");
      throw new HttpError(503, "Günün meydan okuması henüz hazır değil. Biraz sonra tekrar dene.");
    }
    const deal = await dealDailyRound(date, round, used, DAILY_SECRET);
    const ins = await db.from("daily_rounds").upsert({ challenge_date: date, round, deal }, { onConflict: "challenge_date,round", ignoreDuplicates: true });
    if (ins.error) throw ins.error;
    ({ data, error } = await get()); // aynı anda başka biri üretmişse onunkini kullan
    if (error) throw error;
    return data!.deal;
  };
}

async function loadGame(id: unknown, user: any) {
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(400, "Geçersiz oyun.");
  const { data, error } = await db.from("games").select("state, user_id").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data || data.user_id !== user.id) throw new HttpError(404, "Oyun bulunamadı.");
  if (data.state.status === "finished") throw new HttpError(409, "Bu oyun bitti.");
  return data.state;
}

// Biten oyundan mum verisini at, sadece sonucu tut (veritabanı şişmesin).
// Grafiğin kendisi zaten daily_rounds tablosunda bir kez saklanıyor.
const slim = (s: any) => ({
  v: s.v, name: s.name, mode: s.mode, date: s.date, status: s.status, round: s.round,
  balance: s.balance, startBalance: s.startBalance, results: s.results, final: s.final,
});

async function saveGame(id: string, state: any) {
  const stored = state.status === "finished" ? slim(state) : state;
  const { error } = await db.from("games")
    .update({ state: stored, status: state.status, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw error;
}

// Oyun bittiyse skoru tabloya yaz ve sırayı ekle (tekrar çağrılırsa aynı kaydı kullanır)
async function withRank(id: string, user: any, state: any, view: any) {
  if (state.status !== "finished" || !state.final) return view;
  const { error } = await db.from("scores").upsert({
    game_id: id, user_id: user.id, name: state.name, score: state.final.score, ret: state.final.ret,
    mode: "daily", challenge_date: state.date,
  }, { onConflict: "game_id", ignoreDuplicates: true });
  if (error) throw error;
  view.final = { ...view.final, rank: await dailyRank(state.date, state.final.score) };
  return view;
}

async function dailyRank(date: string, score: number) {
  const { count, error } = await db.from("scores").select("id", { count: "exact", head: true })
    .eq("mode", "daily").eq("challenge_date", date).gt("score", score);
  if (error) throw error;
  return (count ?? 0) + 1;
}

async function dailyStatus(user: any) {
  const date = today();
  const { data, error } = await db.from("games").select("id, status, state")
    .eq("user_id", user.id).eq("mode", "daily").eq("challenge_date", date).maybeSingle();
  if (error) throw error;
  if (!data) return { date, status: "none" };
  if (data.status === "finished") {
    const f = data.state.final;
    return { date, status: "finished", score: f.score, ret: f.ret, rank: await dailyRank(date, f.score) };
  }
  return { date, status: "playing", gameId: data.id, round: data.state.round };
}

// Oyuncunun tüm zamanlar istatistiği (günlük meydan okumalardaki toplam getiri) ve sırası
async function totalsOf(user: any) {
  const { data, error } = await db.from("daily_totals").select("total_ret, days, avg_ret").eq("user_id", user.id).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const { count, error: e2 } = await db.from("daily_totals").select("user_id", { count: "exact", head: true }).gt("total_ret", data.total_ret);
  if (e2) throw e2;
  return { total: +data.total_ret, days: data.days, avg: +data.avg_ret, rank: (count ?? 0) + 1 };
}

// 2 günden eski, bitmemiş oyunları sil (yarım bırakılmış günlükler artık oynanamaz)
async function cleanup() {
  const cutoff = new Date(Date.now() - 2 * 86400000).toISOString();
  const { error } = await db.from("games").delete().neq("status", "finished").lt("updated_at", cutoff);
  if (error) console.error("cleanup", error);
}

async function handle(body: any, user: any) {
  switch (body.action) {
    case "me": {
      requireUser(user);
      const [nickname, daily, totals] = await Promise.all([profileOf(user), dailyStatus(user), totalsOf(user)]);
      return { nickname, daily, totals };
    }
    case "start": {
      requireUser(user);
      const date = today();
      const st = await dailyStatus(user);
      if (st.status === "finished") throw new HttpError(409, "Bugünün meydan okumasını zaten oynadın. Yarın yenisi gelecek!");
      if (st.status === "playing") {
        const state = await loadGame(st.gameId, user);
        return { gameId: st.gameId, ...core.current(state) };
      }
      await cleanup();
      const state = core.newGame(await profileOf(user), { mode: "daily", date });
      const view = await core.dealRound(state, dailyDealer(date, 1));
      const { data, error } = await db.from("games")
        .insert({ name: state.name, status: state.status, state, user_id: user.id, mode: "daily", challenge_date: date })
        .select("id").single();
      if (error) {
        // Aynı anda iki sekmeden başlatılırsa tek hak kuralı (benzersizlik kuralı) devreye girer
        if (error.code === "23505") throw new HttpError(409, "Bugünün meydan okuması zaten başlamış. Sayfayı yenile.");
        throw error;
      }
      return { gameId: data.id, ...view };
    }
    case "step":
    case "open":
    case "close":
    case "next":
    case "resume": {
      requireUser(user);
      const id = body.gameId;
      const state = await loadGame(id, user);
      let view;
      if (body.action === "step") view = core.step(state, body.count);
      else if (body.action === "open") view = core.open(state, body);
      else if (body.action === "close") view = core.close(state);
      else if (body.action === "next") view = await core.dealRound(state, dailyDealer(state.date, state.round + 1));
      else view = core.current(state);
      view = await withRank(id, user, state, view);
      if (body.action !== "resume") await saveGame(id, state);
      return { gameId: id, ...view };
    }
    case "rename": {
      requireUser(user);
      await profileOf(user); // profil yoksa oluştur
      const name = core.cleanName(body.name);
      const r1 = await db.from("profiles").update({ nickname: name }).eq("id", user.id);
      if (r1.error) throw r1.error;
      // Tablolardaki eski skorlar da yeni adla görünsün
      const r2 = await db.from("scores").update({ name }).eq("user_id", user.id);
      if (r2.error) throw r2.error;
      // Yarım kalan oyun da yeni adla bitsin
      const { data: open, error: e3 } = await db.from("games").select("id, state").eq("user_id", user.id).neq("status", "finished");
      if (e3) throw e3;
      for (const g of open ?? []) {
        core.rename(g.state, name);
        const r = await db.from("games").update({ name, state: g.state }).eq("id", g.id);
        if (r.error) throw r.error;
      }
      return { name };
    }
    case "delete_account": {
      requireUser(user);
      // Kullanıcıyı sil: profil, oyunlar ve skorlar "on delete cascade" ile birlikte silinir
      const { error } = await db.auth.admin.deleteUser(user.id);
      if (error) throw error;
      return { deleted: true };
    }
    case "top": {
      const limit = Math.max(1, Math.min(50, Math.floor(+body.limit) || 10));
      if (body.board === "alltime") {
        const { data, error } = await db.from("daily_totals").select("name, total_ret, days, avg_ret")
          .order("total_ret", { ascending: false }).order("days", { ascending: false }).limit(limit);
        if (error) throw error;
        return { top: data.map((r: any) => ({ name: r.name, total: +r.total_ret, days: r.days, avg: +r.avg_ret })) };
      }
      const { data, error } = await db.from("scores").select("name, score, ret, created_at")
        .eq("mode", "daily").eq("challenge_date", today())
        .order("score", { ascending: false }).order("created_at", { ascending: true }).limit(limit);
      if (error) throw error;
      return { date: today(), top: data.map((r: any) => ({ name: r.name, score: +r.score, ret: +r.ret })) };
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
    const user = body.action === "top" ? null : await getUser(req);
    return json(await handle(body, user));
  } catch (e) {
    if (e instanceof core.GameError) return json({ error: e.message }, 400);
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    console.error(e);
    return json({ error: "Sunucu hatası, tekrar dene." }, 500);
  }
});
