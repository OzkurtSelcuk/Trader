// Yerel lider tablosu: sadece bu tarayıcıda saklanır.
// Çevrimiçi modda tabloyu Supabase sunucusu tutar (bkz. backend.js).

import { load, save } from "../storage.js";

const KEY = "tredar.game.scores";
const MAX = 20;

export async function getTop(limit = 10) {
  return load(KEY, []).slice(0, limit);
}

// Skoru ekler; tablodaki sırasını (1'den başlar) ve kaydın kimliğini döner
export async function submit(entry) {
  const scores = load(KEY, []);
  const record = { ...entry, id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, date: Date.now() };
  scores.push(record);
  scores.sort((a, b) => b.score - a.score);
  save(KEY, scores.slice(0, MAX));
  return { rank: scores.indexOf(record) + 1, id: record.id };
}

// Kaydedilmiş bir skorun adını değiştir
export async function renameScore(id, name) {
  const scores = load(KEY, []);
  const rec = scores.find((s) => s.id === id);
  if (rec) {
    rec.name = name;
    save(KEY, scores);
  }
}
