// Google / GitHub ile giriş (Supabase Auth). Supabase ayarlanmamışsa (js/config.js boş) devre dışıdır.

import { SUPABASE_URL, SUPABASE_ANON_KEY, AUTH_PROVIDERS } from "./config.js";

// Giriş ekranında gösterilecek yöntemler (sırasıyla)
export const providers = (AUTH_PROVIDERS ?? []).filter((p) => p === "google" || p === "github");

export const authEnabled = !!(SUPABASE_URL && SUPABASE_ANON_KEY);

let clientPromise = null;
function client() {
  if (!authEnabled) return null;
  // Kütüphaneyi sadece gerektiğinde yükle (yerel modda hiç indirilmez)
  clientPromise ??= import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm").then(({ createClient }) =>
    createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: true, detectSessionInUrl: true, flowType: "pkce" } })
  );
  return clientPromise;
}

export async function getSession() {
  const c = await client();
  if (!c) return null;
  const { data } = await c.auth.getSession();
  return data.session;
}

// provider: "google" | "github". Giriş yapınca aynı sayfaya geri dönülür.
export async function signIn(provider) {
  const c = await client();
  const redirectTo = location.origin + location.pathname;
  const { error } = await c.auth.signInWithOAuth({ provider, options: { redirectTo } });
  if (error) throw error;
}

export async function signOut() {
  const c = await client();
  try {
    // "local": sadece bu cihazdaki oturumu kapat
    await c?.auth.signOut({ scope: "local" });
  } catch {
    /* aşağıda yine de temizlenir */
  }
  // Kütüphane çıkışı sunucuya bildiremezse (ağ hatası, silinmiş hesap) oturumu yerelde bırakabiliyor;
  // kesin çıkış için kayıtlı oturumu elle de sil.
  try {
    for (const k of Object.keys(localStorage)) if (/^sb-.*-auth-token/.test(k)) localStorage.removeItem(k);
  } catch {
    /* depolama erişilemiyor */
  }
}

export async function onAuthChange(cb) {
  const c = await client();
  c?.auth.onAuthStateChange((_event, session) => cb(session));
}

// Sunucuya gönderilecek oturum anahtarı (giriş yoksa null)
export async function accessToken() {
  return (await getSession())?.access_token ?? null;
}
