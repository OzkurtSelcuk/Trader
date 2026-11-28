-- Tredar oyunu: oyuncular, oyunlar, günlük meydan okuma ve lider tabloları.
-- Supabase panelinde SQL Editor'e yapıştırıp "Run" ile çalıştırılır.
-- Tekrar çalıştırmak güvenlidir (var olanı bozmaz).

-- Oyuncu profili: Google ile giriş yapan her kullanıcı için takma ad.
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  nickname text not null check (char_length(nickname) between 1 and 20),
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;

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
alter table public.games add column if not exists user_id uuid references auth.users(id) on delete cascade;
alter table public.games add column if not exists mode text not null default 'free';
alter table public.games add column if not exists challenge_date date;
alter table public.games enable row level security;

-- Günün meydan okumasına kişi başı tek hak
create unique index if not exists games_daily_once on public.games (user_id, challenge_date) where mode = 'daily';
create index if not exists games_updated_idx on public.games (updated_at);

-- Günün meydan okuması grafikleri: herkes birebir aynı veriyi alsın diye bir kez üretilip saklanır.
create table if not exists public.daily_rounds (
  challenge_date date not null,
  round int not null,
  deal jsonb not null,
  created_at timestamptz not null default now(),
  primary key (challenge_date, round)
);
alter table public.daily_rounds enable row level security;

-- Biten oyunların skorları. Herkes okuyabilir, sadece sunucu fonksiyonu yazabilir.
create table if not exists public.scores (
  id bigint generated always as identity primary key,
  game_id uuid not null unique references public.games(id) on delete cascade,
  name text not null,
  score numeric not null,
  ret numeric not null,
  created_at timestamptz not null default now()
);
alter table public.scores add column if not exists user_id uuid references auth.users(id) on delete cascade;
alter table public.scores add column if not exists mode text not null default 'free';
alter table public.scores add column if not exists challenge_date date;
alter table public.scores enable row level security;

drop policy if exists "Skorlar herkese açık" on public.scores;
create policy "Skorlar herkese açık" on public.scores
  for select to anon, authenticated using (true);

create index if not exists scores_score_idx on public.scores (score desc);
create index if not exists scores_daily_idx on public.scores (challenge_date, score desc) where mode = 'daily';

-- Tüm zamanlar tablosu: serbest oyunda her oyuncunun en iyi skoru
create or replace view public.free_best as
  select distinct on (user_id) user_id, name, score, ret, created_at
  from public.scores
  where mode = 'free' and user_id is not null
  order by user_id, score desc, created_at asc;
revoke all on public.free_best from anon, authenticated;
