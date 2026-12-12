// Builds supabase/questions.sql from the question banks in index.html.
// Run from the repo root after changing the banks:  node supabase/make_questions_sql.js
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

// bank const -> level key, in climb order (the same order the page uses)
const BANKS = [['T', 'rk'], ['R', 'a'], ['D', 'aa'], ['G', 'aaa'], ['Q', 'mlb']];
const rows = [], ids = new Set();
for (const [name, lv] of BANKS) {
  const m = html.match(new RegExp(`\\nconst ${name}=(\\[[\\s\\S]*?\\n\\]);`));
  if (!m) throw new Error(`bank ${name} not found in index.html`);
  const bank = Function(`"use strict";return ${m[1]}`)();
  bank.forEach((q, i) => {
    if (ids.has(q.id)) throw new Error(`duplicate id ${q.id}`);
    ids.add(q.id);
    if (!['e', 'm', 'h'].includes(q.d) || !['mc', 'tf', 'ms'].includes(q.t)) throw new Error(`bad d/t on ${q.id}`);
    if (q.t !== 'tf' && !Array.isArray(q.o)) throw new Error(`no options on ${q.id}`);
    if (q.c == null || !q.w) throw new Error(`missing answer or explanation on ${q.id}`);
    rows.push({ id: q.id, lv, ord: i, d: q.d, t: q.t, q: q.q, o: q.t === 'tf' ? null : q.o, c: q.c, w: q.w });
  });
}

const s = v => v == null ? 'null' : `'${String(v).replace(/'/g, "''")}'`;
const j = v => v == null ? 'null' : `${s(JSON.stringify(v))}::jsonb`;
const values = rows.map(r => `  (${s(r.id)}, ${s(r.lv)}, ${r.ord}, ${s(r.d)}, ${s(r.t)}, ${s(r.q)}, ${j(r.o)}, ${j(r.c)}, ${s(r.w)})`).join(',\n');

const sql = `-- Dodger School: question bank (${rows.length} questions)
-- Paste all of this into Supabase > SQL Editor > New query, then click Run. Safe to run more than once.
-- Generated from index.html by supabase/make_questions_sql.js. Re-running it resets the bank to match the site.
--
-- The page never reads this table directly. It calls two functions:
--   get_questions()  every question WITHOUT its answer or explanation
--   get_answers(ids) the answer (c) and explanation (w) for up to 12 ids, fetched when a player locks in
-- Editing later: Table Editor > questions. Keep "ord" unique within a level (Daily Dodger depends on the order).
-- Set "active" to false to retire a question without deleting it.

create table if not exists public.questions (
  id         text primary key,
  lv         text not null check (lv in ('rk','a','aa','aaa','mlb')),   -- rk Rookie, a Single-A, aa Double-A, aaa Triple-A, mlb Majors
  ord        integer not null,                                         -- order within the level
  d          text not null check (d in ('e','m','h')),                  -- easy / medium / hard
  t          text not null check (t in ('mc','tf','ms')),               -- one answer / true-false / pick all
  q          text not null,
  o          jsonb,                                                    -- options (null for true/false)
  c          jsonb not null,                                           -- correct index, or array for pick-all; true/false: 0 = True, 1 = False
  w          text not null,                                            -- explanation shown after answering
  active     boolean not null default true,
  updated_at timestamptz not null default now()
);
create index if not exists questions_lv_ord_idx on public.questions (lv, ord);

-- Locked down: no policies, so the public key cannot read the table (answers stay hidden).
alter table public.questions enable row level security;
revoke all on public.questions from anon, authenticated;

create or replace function public.get_questions()
returns table (id text, lv text, d text, t text, q text, o jsonb)
language sql stable security definer set search_path = public as $$
  select q.id, q.lv, q.d, q.t, q.q, q.o
  from public.questions q
  where q.active
  order by array_position(array['rk','a','aa','aaa','mlb'], q.lv), q.ord, q.id;
$$;

create or replace function public.get_answers(ids text[])
returns table (id text, c jsonb, w text)
language sql stable security definer set search_path = public as $$
  select q.id, q.c, q.w
  from public.questions q
  where q.id = any (ids[1:12]);
$$;

revoke all on function public.get_questions() from public;
revoke all on function public.get_answers(text[]) from public;
grant execute on function public.get_questions() to anon, authenticated;
grant execute on function public.get_answers(text[]) to anon, authenticated;

-- Seed: insert or update every question from the site, then drop rows that are no longer on it.
insert into public.questions (id, lv, ord, d, t, q, o, c, w) values
${values}
on conflict (id) do update set
  lv = excluded.lv, ord = excluded.ord, d = excluded.d, t = excluded.t, q = excluded.q,
  o = excluded.o, c = excluded.c, w = excluded.w, active = true, updated_at = now();

delete from public.questions where id not in (${rows.map(r => s(r.id)).join(',')});

notify pgrst, 'reload schema';

-- Check: should show ${BANKS.map(([n, lv]) => `${lv} ${rows.filter(r => r.lv === lv).length}`).join(', ')}
select lv, count(*) from public.questions group by lv order by array_position(array['rk','a','aa','aaa','mlb'], lv);
`;
fs.writeFileSync(path.join(__dirname, 'questions.sql'), sql);
console.log(`wrote supabase/questions.sql: ${rows.length} questions`);
