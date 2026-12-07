-- Slotly login data: who signed up, who logged in, and when.
--
-- Accounts are created in Supabase Auth (Authentication -> Users) by the
-- `slotly-auth` Edge Function. Each account gets a row in `profiles`
-- automatically, and every sign-up / login / failed login is stored in
-- `login_events`. Only the Edge Function (service role) can write; a signed-in
-- user can read only their own rows.

-- ---------- Tables ----------
create table if not exists public.profiles (
  id              uuid primary key references auth.users (id) on delete cascade,
  email           text,
  name            text,
  username        text,
  timezone        text,
  slotly_user_id  bigint,
  login_count     integer not null default 0,
  last_login_at   timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
comment on table public.profiles is 'One row per Slotly account (filled automatically from Authentication > Users).';
create index if not exists profiles_email_idx on public.profiles (email);

create table if not exists public.login_events (
  id              bigint generated always as identity primary key,
  event_uid       text unique,                 -- sent by Slotly so a retried upload is never stored twice
  event           text not null check (event in ('signup', 'login', 'login_failed')),
  success         boolean not null default true,
  email           text,
  user_id         uuid references auth.users (id) on delete set null,
  slotly_user_id  bigint,
  reason          text,                        -- why a login failed: wrong_password | unknown_email
  ip              text,
  user_agent      text,
  created_at      timestamptz not null default now()
);
comment on table public.login_events is 'Every Slotly sign-up, login and failed login.';
create index if not exists login_events_created_idx on public.login_events (created_at desc);
create index if not exists login_events_user_idx on public.login_events (user_id, created_at desc);
create index if not exists login_events_email_idx on public.login_events (email);

-- ---------- Row level security ----------
alter table public.profiles enable row level security;
alter table public.login_events enable row level security;

drop policy if exists "Users can read their own profile" on public.profiles;
create policy "Users can read their own profile" on public.profiles
  for select to authenticated using ((select auth.uid()) = id);

drop policy if exists "Users can read their own login history" on public.login_events;
create policy "Users can read their own login history" on public.login_events
  for select to authenticated using ((select auth.uid()) = user_id);

-- ---------- Login counters ----------
create or replace function public.refresh_login_stats(uid uuid)
returns void language sql security definer set search_path = '' as $$
  update public.profiles p set
    login_count   = s.n,
    last_login_at = s.last_at
  from (
    select count(*)::int as n, max(created_at) as last_at
    from public.login_events
    where user_id = uid and event = 'login' and success
  ) s
  where p.id = uid;
$$;

-- ---------- Keep profiles in sync with Authentication > Users ----------
create or replace function public.handle_auth_user_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
begin
  insert into public.profiles as p (id, email, name, username, timezone, slotly_user_id, created_at)
  values (
    new.id, lower(new.email), meta->>'name', meta->>'username', meta->>'timezone',
    case when meta->>'slotly_user_id' ~ '^[0-9]{1,15}$' then (meta->>'slotly_user_id')::bigint end,
    coalesce(new.created_at, now())
  )
  on conflict (id) do update set
    email          = excluded.email,
    name           = excluded.name,
    username       = excluded.username,
    timezone       = excluded.timezone,
    slotly_user_id = coalesce(excluded.slotly_user_id, p.slotly_user_id),
    updated_at     = now();

  -- events that arrived before the account existed get linked now
  update public.login_events set user_id = new.id
  where user_id is null and email = lower(new.email);
  perform public.refresh_login_stats(new.id);
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_auth_user_change();

drop trigger if exists on_auth_user_updated on auth.users;
create trigger on_auth_user_updated
  after update of email, raw_user_meta_data on auth.users
  for each row execute function public.handle_auth_user_change();

-- ---------- Link each event to its account and update the counters ----------
create or replace function public.handle_login_event()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.email := lower(new.email);
  if new.user_id is not null and not exists (select 1 from public.profiles where id = new.user_id) then
    new.user_id := null;
  end if;
  if new.user_id is null and new.email is not null then
    select id into new.user_id from public.profiles where email = new.email limit 1;
  end if;
  return new;
end;
$$;

create or replace function public.handle_login_event_stats()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.event = 'login' and new.user_id is not null then
    perform public.refresh_login_stats(new.user_id);
  end if;
  return null;
end;
$$;

drop trigger if exists login_events_link_user on public.login_events;
create trigger login_events_link_user
  before insert on public.login_events
  for each row execute function public.handle_login_event();

drop trigger if exists login_events_stats on public.login_events;
create trigger login_events_stats
  after insert on public.login_events
  for each row execute function public.handle_login_event_stats();

-- These helpers run only from triggers; nobody calls them through the API.
revoke all on function public.refresh_login_stats(uuid) from public, anon, authenticated;
revoke all on function public.handle_auth_user_change() from public, anon, authenticated;
revoke all on function public.handle_login_event() from public, anon, authenticated;
revoke all on function public.handle_login_event_stats() from public, anon, authenticated;
