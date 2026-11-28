-- Tredar oyunu: oyun durumları ve lider tablosu.
-- Supabase panelinde SQL Editor'e yapıştırıp "Run" ile çalıştırılabilir.

-- Her oyunun durumu. Sadece sunucu fonksiyonu (service role) erişir;
-- RLS açık ve politika olmadığı için tarayıcıdan okunamaz/yazılamaz.
-- Böylece oyuncu gelecekteki mumları göremez.
create table if not exists public.games (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 20),
  status text not null,
  state jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.games enable row level security;

-- Biten oyunların skorları. Herkes okuyabilir, sadece sunucu fonksiyonu yazabilir.
create table if not exists public.scores (
  id bigint generated always as identity primary key,
  game_id uuid not null unique references public.games(id) on delete cascade,
  name text not null,
  score numeric not null,
  ret numeric not null,
  created_at timestamptz not null default now()
);
alter table public.scores enable row level security;

drop policy if exists "Skorlar herkese açık" on public.scores;
create policy "Skorlar herkese açık" on public.scores
  for select to anon, authenticated using (true);

create index if not exists scores_score_idx on public.scores (score desc);
create index if not exists games_updated_idx on public.games (updated_at);
