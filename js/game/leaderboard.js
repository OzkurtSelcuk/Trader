// Lider tablosu. Şimdilik bu tarayıcıda saklanır.
// Herkesin ortak tablosu için aynı arayüzle bir sunucu (ör. Supabase) bağlanabilir:
// getTop() ve submit() fonksiyonlarını sunucuya istek atacak şekilde değiştirmek yeterli.

import { load, save } from "../storage.js";

const KEY = "tredar.game.scores";
const MAX = 20;

export async function getTop(limit = 10) {
  return load(KEY, []).slice(0, limit);
}

// Skoru ekler ve tablodaki sırasını döner (1'den başlar)
export async function submit(entry) {
  const scores = load(KEY, []);
  const record = { ...entry, date: Date.now() };
  scores.push(record);
  scores.sort((a, b) => b.score - a.score);
  save(KEY, scores.slice(0, MAX));
  return scores.indexOf(record) + 1;
}
