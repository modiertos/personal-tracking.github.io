-- Week Board database schema.
-- Run once in Supabase: Dashboard → SQL Editor → New query → paste this file → Run.
-- Safe to re-run: it only creates what is missing and replaces the functions.

-- ─── Tables ────────────────────────────────────────────────────────────────

create table if not exists public.categories (
  user_id           uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id                uuid not null,
  name              text not null check (char_length(name) between 1 and 40),
  color             text not null,
  sort_key          double precision not null default 0,
  updated_at        timestamptz not null,          -- set by the device that made the change
  deleted_at        timestamptz,
  server_updated_at timestamptz not null default clock_timestamp(),  -- set by the server, used for pulling changes
  primary key (user_id, id)
);

create table if not exists public.tasks (
  user_id           uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id                uuid not null,
  title             text not null check (char_length(title) between 1 and 500),
  notes             text not null default '',
  status            text not null check (status in ('backlog', 'week', 'today')),
  category_id       uuid,
  due_date          date,
  sort_key          double precision not null default 0,
  completed_at      timestamptz,
  created_at        timestamptz not null,
  updated_at        timestamptz not null,
  deleted_at        timestamptz,
  server_updated_at timestamptz not null default clock_timestamp(),
  primary key (user_id, id)
);

create index if not exists tasks_pull_idx      on public.tasks      (user_id, server_updated_at);
create index if not exists categories_pull_idx on public.categories (user_id, server_updated_at);

-- Stamp every write with the server's clock, so devices can ask "what changed since X".
create or replace function public.touch_server_updated_at()
returns trigger language plpgsql as $$
begin
  new.server_updated_at := clock_timestamp();
  return new;
end $$;

drop trigger if exists tasks_touch on public.tasks;
create trigger tasks_touch before insert or update on public.tasks
  for each row execute function public.touch_server_updated_at();

drop trigger if exists categories_touch on public.categories;
create trigger categories_touch before insert or update on public.categories
  for each row execute function public.touch_server_updated_at();

-- ─── Security: each signed-in user sees and changes only their own rows ───

alter table public.tasks      enable row level security;
alter table public.categories enable row level security;

drop policy if exists "own tasks" on public.tasks;
create policy "own tasks" on public.tasks for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists "own categories" on public.categories;
create policy "own categories" on public.categories for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

revoke all on public.tasks, public.categories from anon;
grant select, insert, update, delete on public.tasks, public.categories to authenticated;

-- ─── Sync: push a batch of local changes ──────────────────────────────────
-- Each row is written only if it is newer than what the server has ("last write wins").
-- Runs with the caller's permissions, so the row-level security above still applies.

create or replace function public.push_changes(p_tasks jsonb, p_categories jsonb)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Not signed in';
  end if;

  insert into categories (user_id, id, name, color, sort_key, updated_at, deleted_at)
  select uid, r.id, r.name, r.color, r.sort_key, r.updated_at, r.deleted_at
  from jsonb_to_recordset(coalesce(p_categories, '[]'::jsonb))
       as r(id uuid, name text, color text, sort_key double precision,
            updated_at timestamptz, deleted_at timestamptz)
  on conflict (user_id, id) do update set
    name = excluded.name, color = excluded.color, sort_key = excluded.sort_key,
    updated_at = excluded.updated_at, deleted_at = excluded.deleted_at
  where categories.updated_at < excluded.updated_at;

  insert into tasks (user_id, id, title, notes, status, category_id, due_date, sort_key,
                     completed_at, created_at, updated_at, deleted_at)
  select uid, r.id, r.title, coalesce(r.notes, ''), r.status, r.category_id, r.due_date, r.sort_key,
         r.completed_at, r.created_at, r.updated_at, r.deleted_at
  from jsonb_to_recordset(coalesce(p_tasks, '[]'::jsonb))
       as r(id uuid, title text, notes text, status text, category_id uuid, due_date date,
            sort_key double precision, completed_at timestamptz, created_at timestamptz,
            updated_at timestamptz, deleted_at timestamptz)
  on conflict (user_id, id) do update set
    title = excluded.title, notes = excluded.notes, status = excluded.status,
    category_id = excluded.category_id, due_date = excluded.due_date, sort_key = excluded.sort_key,
    completed_at = excluded.completed_at, updated_at = excluded.updated_at, deleted_at = excluded.deleted_at
  where tasks.updated_at < excluded.updated_at;

  -- Housekeeping: deleted categories are removed after 30 days. Tasks are kept (completed and
  -- deleted ones included) so reports can show history; they are small.
  delete from categories
   where user_id = uid and deleted_at < now() - interval '30 days';
end $$;

revoke all on function public.push_changes(jsonb, jsonb) from public, anon;
grant execute on function public.push_changes(jsonb, jsonb) to authenticated;

-- ─── Culture list (books, movies, exhibitions, sports, music) ─────────────

create table if not exists public.culture_items (
  user_id           uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id                uuid not null,
  kind              text not null check (kind in ('book', 'movie', 'exhibition', 'sport', 'music')),
  title             text not null check (char_length(title) between 1 and 500),
  notes             text not null default '',
  sort_key          double precision not null default 0,
  done_at           timestamptz,
  created_at        timestamptz not null,
  updated_at        timestamptz not null,
  deleted_at        timestamptz,
  server_updated_at timestamptz not null default clock_timestamp(),
  primary key (user_id, id)
);
create index if not exists culture_pull_idx on public.culture_items (user_id, server_updated_at);

drop trigger if exists culture_touch on public.culture_items;
create trigger culture_touch before insert or update on public.culture_items
  for each row execute function public.touch_server_updated_at();

alter table public.culture_items enable row level security;
drop policy if exists "own culture" on public.culture_items;
create policy "own culture" on public.culture_items for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on public.culture_items from anon;
grant select, insert, update, delete on public.culture_items to authenticated;

-- Sync with culture items as well. The two-argument version above stays for older app versions.
create or replace function public.push_changes_v2(p_tasks jsonb, p_categories jsonb, p_culture jsonb)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Not signed in';
  end if;

  perform public.push_changes(p_tasks, p_categories);

  insert into culture_items (user_id, id, kind, title, notes, sort_key, done_at, created_at, updated_at, deleted_at)
  select uid, r.id, r.kind, r.title, coalesce(r.notes, ''), r.sort_key, r.done_at, r.created_at, r.updated_at, r.deleted_at
  from jsonb_to_recordset(coalesce(p_culture, '[]'::jsonb))
       as r(id uuid, kind text, title text, notes text, sort_key double precision, done_at timestamptz,
            created_at timestamptz, updated_at timestamptz, deleted_at timestamptz)
  on conflict (user_id, id) do update set
    kind = excluded.kind, title = excluded.title, notes = excluded.notes, sort_key = excluded.sort_key,
    done_at = excluded.done_at, updated_at = excluded.updated_at, deleted_at = excluded.deleted_at
  where culture_items.updated_at < excluded.updated_at;

  delete from culture_items
   where user_id = uid and coalesce(deleted_at, done_at) < now() - interval '30 days';
end $$;

revoke all on function public.push_changes_v2(jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.push_changes_v2(jsonb, jsonb, jsonb) to authenticated;

-- ─── Daily checks (morning / evening routine, resets every morning) ───────

create table if not exists public.daily_checks (
  user_id           uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id                text not null check (char_length(id) <= 80),   -- '<day>:<item>'
  day               date not null,
  item              text not null check (char_length(item) <= 40),
  done              boolean not null default false,
  updated_at        timestamptz not null,
  deleted_at        timestamptz,
  server_updated_at timestamptz not null default clock_timestamp(),
  primary key (user_id, id)
);
create index if not exists checks_pull_idx on public.daily_checks (user_id, server_updated_at);

drop trigger if exists checks_touch on public.daily_checks;
create trigger checks_touch before insert or update on public.daily_checks
  for each row execute function public.touch_server_updated_at();

alter table public.daily_checks enable row level security;
drop policy if exists "own checks" on public.daily_checks;
create policy "own checks" on public.daily_checks for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on public.daily_checks from anon;
grant select, insert, update, delete on public.daily_checks to authenticated;

create or replace function public.push_checks(p_checks jsonb)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Not signed in';
  end if;

  insert into daily_checks (user_id, id, day, item, done, updated_at, deleted_at)
  select uid, r.id, r.day, r.item, coalesce(r.done, false), r.updated_at, r.deleted_at
  from jsonb_to_recordset(coalesce(p_checks, '[]'::jsonb))
       as r(id text, day date, item text, done boolean, updated_at timestamptz, deleted_at timestamptz)
  on conflict (user_id, id) do update set
    done = excluded.done, updated_at = excluded.updated_at, deleted_at = excluded.deleted_at
  where daily_checks.updated_at < excluded.updated_at;

  -- Only recent days matter.
  delete from daily_checks where user_id = uid and day < current_date - 30;
end $$;

revoke all on function public.push_checks(jsonb) from public, anon;
grant execute on function public.push_checks(jsonb) to authenticated;

-- ─── Checklists (groceries, big shopping, travel) ─────────────────────────

create table if not exists public.checklist_items (
  user_id           uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id                uuid not null,
  list              text not null check (char_length(list) <= 40),
  title             text not null check (char_length(title) between 1 and 500),
  checked           boolean not null default false,
  sort_key          double precision not null default 0,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null,
  deleted_at        timestamptz,
  server_updated_at timestamptz not null default clock_timestamp(),
  primary key (user_id, id)
);
create index if not exists checklist_pull_idx on public.checklist_items (user_id, server_updated_at);

drop trigger if exists checklist_touch on public.checklist_items;
create trigger checklist_touch before insert or update on public.checklist_items
  for each row execute function public.touch_server_updated_at();

alter table public.checklist_items enable row level security;
drop policy if exists "own checklist" on public.checklist_items;
create policy "own checklist" on public.checklist_items for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on public.checklist_items from anon;
grant select, insert, update, delete on public.checklist_items to authenticated;

create or replace function public.push_checklist(p_items jsonb)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Not signed in';
  end if;

  insert into checklist_items (user_id, id, list, title, checked, sort_key, created_at, updated_at, deleted_at)
  select uid, r.id, r.list, r.title, coalesce(r.checked, false), coalesce(r.sort_key, 0),
         coalesce(r.created_at, now()), r.updated_at, r.deleted_at
  from jsonb_to_recordset(coalesce(p_items, '[]'::jsonb))
       as r(id uuid, list text, title text, checked boolean, sort_key double precision,
            created_at timestamptz, updated_at timestamptz, deleted_at timestamptz)
  on conflict (user_id, id) do update set
    list = excluded.list, title = excluded.title, checked = excluded.checked, sort_key = excluded.sort_key,
    updated_at = excluded.updated_at, deleted_at = excluded.deleted_at
  where checklist_items.updated_at < excluded.updated_at;

  -- Forget deleted items after 30 days.
  delete from checklist_items where user_id = uid and deleted_at < now() - interval '30 days';
end $$;

revoke all on function public.push_checklist(jsonb) from public, anon;
grant execute on function public.push_checklist(jsonb) to authenticated;

-- ─── Reports: one row per day with how many tasks were in each lane ──────

create table if not exists public.board_snapshots (
  user_id           uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id                text not null check (char_length(id) <= 20),   -- the day, 'YYYY-MM-DD'
  day               date not null,
  backlog           integer not null default 0,
  week              integer not null default 0,
  today             integer not null default 0,
  updated_at        timestamptz not null,
  server_updated_at timestamptz not null default clock_timestamp(),
  primary key (user_id, id)
);
create index if not exists snapshots_pull_idx on public.board_snapshots (user_id, server_updated_at);

drop trigger if exists snapshots_touch on public.board_snapshots;
create trigger snapshots_touch before insert or update on public.board_snapshots
  for each row execute function public.touch_server_updated_at();

alter table public.board_snapshots enable row level security;
drop policy if exists "own snapshots" on public.board_snapshots;
create policy "own snapshots" on public.board_snapshots for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on public.board_snapshots from anon;
grant select, insert, update, delete on public.board_snapshots to authenticated;

create or replace function public.push_snapshots(p_rows jsonb)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Not signed in';
  end if;

  insert into board_snapshots (user_id, id, day, backlog, week, today, updated_at)
  select uid, r.id, r.day, coalesce(r.backlog, 0), coalesce(r.week, 0), coalesce(r.today, 0), r.updated_at
  from jsonb_to_recordset(coalesce(p_rows, '[]'::jsonb))
       as r(id text, day date, backlog integer, week integer, today integer, updated_at timestamptz)
  on conflict (user_id, id) do update set
    backlog = excluded.backlog, week = excluded.week, today = excluded.today, updated_at = excluded.updated_at
  where board_snapshots.updated_at < excluded.updated_at;
end $$;

revoke all on function public.push_snapshots(jsonb) from public, anon;
grant execute on function public.push_snapshots(jsonb) to authenticated;

-- ─── Overall weather: your own 1–10 rating, morning and evening ───────────

create table if not exists public.daily_ratings (
  user_id           uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id                text not null check (char_length(id) <= 40),   -- '<day>:<period>'
  day               date not null,
  period            text not null check (period in ('am', 'pm')),
  value             smallint check (value between 1 and 10),     -- null = cleared
  updated_at        timestamptz not null,
  deleted_at        timestamptz,
  server_updated_at timestamptz not null default clock_timestamp(),
  primary key (user_id, id)
);
create index if not exists ratings_pull_idx on public.daily_ratings (user_id, server_updated_at);

drop trigger if exists ratings_touch on public.daily_ratings;
create trigger ratings_touch before insert or update on public.daily_ratings
  for each row execute function public.touch_server_updated_at();

alter table public.daily_ratings enable row level security;
drop policy if exists "own ratings" on public.daily_ratings;
create policy "own ratings" on public.daily_ratings for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on public.daily_ratings from anon;
grant select, insert, update, delete on public.daily_ratings to authenticated;

create or replace function public.push_ratings(p_rows jsonb)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Not signed in';
  end if;

  insert into daily_ratings (user_id, id, day, period, value, updated_at, deleted_at)
  select uid, r.id, r.day, r.period, r.value, r.updated_at, r.deleted_at
  from jsonb_to_recordset(coalesce(p_rows, '[]'::jsonb))
       as r(id text, day date, period text, value smallint, updated_at timestamptz, deleted_at timestamptz)
  on conflict (user_id, id) do update set
    value = excluded.value, updated_at = excluded.updated_at, deleted_at = excluded.deleted_at
  where daily_ratings.updated_at < excluded.updated_at;
end $$;

revoke all on function public.push_ratings(jsonb) from public, anon;
grant execute on function public.push_ratings(jsonb) to authenticated;

-- ─── Plants: watering schedule ────────────────────────────────────────────

create table if not exists public.plants (
  user_id           uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id                uuid not null,
  name              text not null check (char_length(name) between 1 and 200),
  water_every       integer not null default 7 check (water_every between 1 and 365),   -- days
  watered_on        date,                                                             -- last watering
  notes             text not null default '' check (char_length(notes) <= 2000),
  sort_key          double precision not null default 0,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null,
  deleted_at        timestamptz,
  server_updated_at timestamptz not null default clock_timestamp(),
  primary key (user_id, id)
);
create index if not exists plants_pull_idx on public.plants (user_id, server_updated_at);
-- Care activities (watering, fertilising, repotting, ...): [{key, name, every, last, task}]
-- Null means "not sent" (older app versions), so an update without it keeps what is stored.
alter table public.plants add column if not exists care jsonb;
alter table public.plants alter column care drop not null;

drop trigger if exists plants_touch on public.plants;
create trigger plants_touch before insert or update on public.plants
  for each row execute function public.touch_server_updated_at();

alter table public.plants enable row level security;
drop policy if exists "own plants" on public.plants;
create policy "own plants" on public.plants for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on public.plants from anon;
grant select, insert, update, delete on public.plants to authenticated;

create or replace function public.push_plants(p_rows jsonb)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Not signed in';
  end if;

  insert into plants (user_id, id, name, water_every, watered_on, notes, care, sort_key, created_at, updated_at, deleted_at)
  select uid, r.id, r.name, coalesce(r.water_every, 7), r.watered_on, coalesce(r.notes, ''), r.care,
         coalesce(r.sort_key, 0), coalesce(r.created_at, now()), r.updated_at, r.deleted_at
  from jsonb_to_recordset(coalesce(p_rows, '[]'::jsonb))
       as r(id uuid, name text, water_every integer, watered_on date, notes text, care jsonb, sort_key double precision,
            created_at timestamptz, updated_at timestamptz, deleted_at timestamptz)
  on conflict (user_id, id) do update set
    name = excluded.name, water_every = excluded.water_every, watered_on = excluded.watered_on,
    notes = excluded.notes, care = coalesce(excluded.care, plants.care), sort_key = excluded.sort_key,
    updated_at = excluded.updated_at, deleted_at = excluded.deleted_at
  where plants.updated_at < excluded.updated_at;

  -- Forget deleted plants after 30 days.
  delete from plants where user_id = uid and deleted_at < now() - interval '30 days';
end $$;

revoke all on function public.push_plants(jsonb) from public, anon;
grant execute on function public.push_plants(jsonb) to authenticated;

-- ─── Meals: the weekly menu ───────────────────────────────────────────────

create table if not exists public.meals (
  user_id           uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id                text not null check (char_length(id) <= 40),   -- '<day>:<slot>'
  day               date not null,
  slot              text not null check (slot in ('breakfast', 'lunch', 'dinner')),
  recipe            text check (char_length(recipe) <= 40),        -- key in js/recipes.js; null = your own meal
  title             text not null default '' check (char_length(title) <= 200),
  ingredients       text not null default '' check (char_length(ingredients) <= 4000),   -- one per line
  steps             text not null default '' check (char_length(steps) <= 4000),         -- one per line
  updated_at        timestamptz not null,
  deleted_at        timestamptz,
  server_updated_at timestamptz not null default clock_timestamp(),
  primary key (user_id, id)
);
create index if not exists meals_pull_idx on public.meals (user_id, server_updated_at);

drop trigger if exists meals_touch on public.meals;
create trigger meals_touch before insert or update on public.meals
  for each row execute function public.touch_server_updated_at();

alter table public.meals enable row level security;
drop policy if exists "own meals" on public.meals;
create policy "own meals" on public.meals for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on public.meals from anon;
grant select, insert, update, delete on public.meals to authenticated;

create or replace function public.push_meals(p_rows jsonb)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Not signed in';
  end if;

  insert into meals (user_id, id, day, slot, recipe, title, ingredients, steps, updated_at, deleted_at)
  select uid, r.id, r.day, r.slot, r.recipe, coalesce(r.title, ''), coalesce(r.ingredients, ''), coalesce(r.steps, ''),
         r.updated_at, r.deleted_at
  from jsonb_to_recordset(coalesce(p_rows, '[]'::jsonb))
       as r(id text, day date, slot text, recipe text, title text, ingredients text, steps text,
            updated_at timestamptz, deleted_at timestamptz)
  on conflict (user_id, id) do update set
    recipe = excluded.recipe, title = excluded.title, ingredients = excluded.ingredients, steps = excluded.steps,
    updated_at = excluded.updated_at, deleted_at = excluded.deleted_at
  where meals.updated_at < excluded.updated_at;

  -- Only recent weeks matter.
  delete from meals where user_id = uid and day < current_date - 30;
end $$;

revoke all on function public.push_meals(jsonb) from public, anon;
grant execute on function public.push_meals(jsonb) to authenticated;

-- Let the API see the new function right away.
notify pgrst, 'reload schema';
