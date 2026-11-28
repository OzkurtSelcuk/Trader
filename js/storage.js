// localStorage yardımcıları. Gizli sekme vb. durumlarda localStorage hata
// verebilir; o zaman sessizce varsayılan değere düşer.

export function load(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw == null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function save(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* kaydedilemedi, önemli değil */
  }
}
