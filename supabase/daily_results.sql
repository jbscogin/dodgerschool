-- Dodger School: Daily Dodger scoreboard
-- Paste all of this into Supabase > SQL Editor > New query, then click Run. Safe to run more than once.

create table if not exists public.daily_results (
  id         bigint generated always as identity primary key,
  player     text    not null check (char_length(btrim(player)) between 1 and 40),
  pkey       text    generated always as (lower(regexp_replace(btrim(player), '\s+', ' ', 'g'))) stored,
  day        date    not null,
  answers    boolean[] not null check (cardinality(answers) in (3, 5) and array_position(answers, null) is null),
  score      smallint not null default 0,
  streak     integer  not null default 1,
  created_at timestamptz not null default now(),
  unique (pkey, day)                      -- one scored round per name per day (a repeat returns 409)
);
-- Dec 2026: the Daily Dodger went from 5 questions to 3. This lets an existing table accept both.
alter table public.daily_results drop constraint if exists daily_results_answers_check;
alter table public.daily_results add constraint daily_results_answers_check
  check (cardinality(answers) in (3, 5) and array_position(answers, null) is null);
create index if not exists daily_results_day_idx on public.daily_results (day);

-- The server works out score and streak, so a player cannot post a fake streak.
create or replace function public.daily_results_fill() returns trigger
language plpgsql security definer set search_path = public as $$
declare la_today date := (now() at time zone 'America/Los_Angeles')::date;
begin
  if new.day not between la_today - 1 and la_today then
    raise exception 'day must be today or yesterday (Los Angeles time)';
  end if;
  new.player := btrim(regexp_replace(new.player, '\s+', ' ', 'g'));
  new.score  := (select count(*) from unnest(new.answers) a where a);
  new.streak := coalesce((select r.streak from public.daily_results r
                          where r.pkey = lower(new.player) and r.day = new.day - 1), 0) + 1;
  new.created_at := now();
  return new;
end $$;

drop trigger if exists daily_results_fill on public.daily_results;
create trigger daily_results_fill before insert on public.daily_results
  for each row execute function public.daily_results_fill();

-- Row Level Security: anyone can read the scoreboard and add a row; nobody can change or delete rows from the site.
alter table public.daily_results enable row level security;
drop policy if exists "anyone can read"  on public.daily_results;
drop policy if exists "anyone can post"  on public.daily_results;
create policy "anyone can read" on public.daily_results for select to anon, authenticated using (true);
create policy "anyone can post" on public.daily_results for insert to anon, authenticated with check (true);

revoke all on public.daily_results from anon, authenticated;
grant select on public.daily_results to anon, authenticated;
grant insert (player, day, answers) on public.daily_results to anon, authenticated;
