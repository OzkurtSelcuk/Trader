// Çevrimiçi oyun (giriş + lider tabloları) için Supabase bilgileri.
// Boş bırakılırsa oyun yerel modda çalışır (skorlar sadece bu tarayıcıda tutulur).
//
// İkisi de Supabase panelinde: Project Settings → API Keys (veya üstteki "Connect").
// Bu değerler herkese açık olacak şekilde tasarlanmıştır; buraya yazmak güvenlidir.
// ASLA "service_role" / "secret" anahtarını buraya yazma.

export const SUPABASE_URL = "https://tnbaqvfzbxqqvsepsirn.supabase.co";
export const SUPABASE_ANON_KEY = "sb_publishable_fcZDNfyxqaCYRjnwIHiZqA_YYwAo7PB"; // "publishable" (sb_publishable_...) veya "anon public" (eyJ...) anahtar

// Giriş ekranında gösterilecek giriş yöntemleri. Supabase panelinde
// (Authentication → Sign In / Providers) açtığın yöntemleri buraya yaz.
// Seçenekler: "github", "google". Ör. ikisi birden: ["google", "github"]
export const AUTH_PROVIDERS = ["github"];
