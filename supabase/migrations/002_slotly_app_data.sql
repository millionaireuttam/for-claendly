-- Slotly app data: event types, bookings, and the email / WhatsApp messages
-- sent by workflows. Rows are copied from Slotly by the `slotly-auth` Edge
-- Function (service role) and keyed by Slotly's own id (`slotly_id`).
-- `owner_id` links each row to the host's account in Authentication > Users;
-- a signed-in host can read only their own rows.

create table if not exists public.event_types (
  slotly_id         bigint primary key,
  owner_id          uuid references auth.users (id) on delete set null,
  slotly_user_id    bigint not null,
  name              text,
  slug              text,
  description       text,
  duration_minutes  integer,
  kind              text,            -- one_on_one | group
  max_invitees      integer,
  location_type     text,
  location_value    text,
  color             text,
  active            boolean,
  created_at        timestamptz,
  synced_at         timestamptz not null default now()
);
comment on table public.event_types is 'Slotly event types (copied from Slotly).';

create table if not exists public.bookings (
  slotly_id             bigint primary key,
  owner_id              uuid references auth.users (id) on delete set null,
  slotly_user_id        bigint not null,
  event_type_slotly_id  bigint,
  event_name            text,
  invitee_name          text,
  invitee_email         text,
  invitee_phone         text,
  invitee_timezone      text,
  notes                 text,
  start_at              timestamptz,
  end_at                timestamptz,
  status                text,        -- confirmed | cancelled
  cancel_reason         text,
  cancelled_by          text,
  created_at            timestamptz,
  synced_at             timestamptz not null default now()
);
comment on table public.bookings is 'Every Slotly booking (copied from Slotly).';
create index if not exists bookings_owner_start_idx on public.bookings (owner_id, start_at desc);
create index if not exists bookings_invitee_email_idx on public.bookings (lower(invitee_email));

create table if not exists public.messages (
  slotly_id          bigint primary key,
  owner_id           uuid references auth.users (id) on delete set null,
  slotly_user_id     bigint not null,
  booking_slotly_id  bigint,
  workflow_name      text,
  channel            text,           -- email | whatsapp
  recipient          text,
  status             text,           -- pending | sent | simulated | failed | cancelled | skipped
  delivery_status    text,           -- WhatsApp: sent | delivered | read | failed
  scheduled_for      timestamptz,
  sent_at            timestamptz,
  error              text,
  preview            text,
  created_at         timestamptz,
  synced_at          timestamptz not null default now()
);
comment on table public.messages is 'Email and WhatsApp messages sent by Slotly workflows (copied from Slotly).';
create index if not exists messages_owner_created_idx on public.messages (owner_id, created_at desc);
create index if not exists messages_booking_idx on public.messages (booking_slotly_id);

-- People who booked, built from bookings (respects the bookings security rules).
create or replace view public.contacts with (security_invoker = true) as
select
  owner_id,
  slotly_user_id,
  lower(invitee_email)                                   as email,
  (array_agg(invitee_name order by created_at desc))[1]  as name,
  (array_agg(invitee_phone order by created_at desc) filter (where invitee_phone is not null))[1] as phone,
  count(*)::int                                          as bookings,
  count(*) filter (where status = 'cancelled')::int      as cancelled,
  min(start_at)                                          as first_booking_at,
  max(start_at)                                          as last_booking_at
from public.bookings
group by owner_id, slotly_user_id, lower(invitee_email);
comment on view public.contacts is 'Everyone who booked, with booking counts.';

-- ---------- Row level security ----------
alter table public.event_types enable row level security;
alter table public.bookings enable row level security;
alter table public.messages enable row level security;

drop policy if exists "Hosts can read their own event types" on public.event_types;
create policy "Hosts can read their own event types" on public.event_types
  for select to authenticated using ((select auth.uid()) = owner_id);
drop policy if exists "Hosts can read their own bookings" on public.bookings;
create policy "Hosts can read their own bookings" on public.bookings
  for select to authenticated using ((select auth.uid()) = owner_id);
drop policy if exists "Hosts can read their own messages" on public.messages;
create policy "Hosts can read their own messages" on public.messages
  for select to authenticated using ((select auth.uid()) = owner_id);

-- ---------- Link rows to the host's account ----------
create or replace function public.set_row_owner()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.owner_id is null or not exists (select 1 from public.profiles where id = new.owner_id) then
    select id into new.owner_id from public.profiles where slotly_user_id = new.slotly_user_id limit 1;
  end if;
  return new;
end;
$$;

drop trigger if exists event_types_set_owner on public.event_types;
create trigger event_types_set_owner before insert or update on public.event_types
  for each row execute function public.set_row_owner();
drop trigger if exists bookings_set_owner on public.bookings;
create trigger bookings_set_owner before insert or update on public.bookings
  for each row execute function public.set_row_owner();
drop trigger if exists messages_set_owner on public.messages;
create trigger messages_set_owner before insert or update on public.messages
  for each row execute function public.set_row_owner();

-- When an account appears (or changes), claim rows that arrived before it.
create or replace function public.claim_rows_for_profile()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.slotly_user_id is not null then
    update public.event_types set owner_id = new.id where owner_id is null and slotly_user_id = new.slotly_user_id;
    update public.bookings    set owner_id = new.id where owner_id is null and slotly_user_id = new.slotly_user_id;
    update public.messages    set owner_id = new.id where owner_id is null and slotly_user_id = new.slotly_user_id;
  end if;
  return null;
end;
$$;

drop trigger if exists profiles_claim_rows on public.profiles;
create trigger profiles_claim_rows after insert or update of slotly_user_id on public.profiles
  for each row execute function public.claim_rows_for_profile();

create index if not exists profiles_slotly_user_idx on public.profiles (slotly_user_id);

revoke all on function public.set_row_owner() from public, anon, authenticated;
revoke all on function public.claim_rows_for_profile() from public, anon, authenticated;
