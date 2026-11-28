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

-- Tüm zamanlar tablosu: günlük meydan okumalardaki toplam getiri (istikrarı ölçer).
-- Serbest oyun pratik modudur, sunucuya hiç yazılmaz.
drop view if exists public.free_best;
create or replace view public.daily_totals as
  select s.user_id,
         coalesce(p.nickname, max(s.name)) as name,
         sum(s.ret) as total_ret,
         count(*)::int as days,
         avg(s.ret) as avg_ret,
         max(s.created_at) as last_played
  from public.scores s
  left join public.profiles p on p.id = s.user_id
  where s.mode = 'daily' and s.user_id is not null
  group by s.user_id, p.nickname;
-- Sadece sunucu fonksiyonu okusun (tablo fonksiyon üzerinden sunulur)
revoke all on public.daily_totals from anon, authenticated;

-- Erişim izinleri: proje oluştururken "Grant API access to new tables automatically"
-- kapalı bırakılmış olsa bile çalışsın diye açıkça veriliyor.
-- Oyun sunucusu (service_role) her tabloya erişir; tarayıcı (anon/authenticated) sadece skorları okur.
-- Gizli tablolar yine de RLS ile kilitli kalır.
grant usage on schema public to anon, authenticated, service_role;
grant all on public.profiles, public.games, public.daily_rounds, public.scores to service_role;
grant select on public.daily_totals to service_role;
grant usage, select on all sequences in schema public to service_role;
grant select on public.scores to anon, authenticated;
