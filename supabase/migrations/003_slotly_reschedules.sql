-- Slotly: meetings can now be rescheduled. Keep where each booking moved from, when, how often and by whom.
alter table public.bookings
  add column if not exists previous_start_at  timestamptz,
  add column if not exists rescheduled_at     timestamptz,
  add column if not exists reschedule_count   integer not null default 0,
  add column if not exists rescheduled_by     text,        -- invitee | host
  add column if not exists reschedule_reason  text;

comment on column public.bookings.previous_start_at is 'Start time before the most recent reschedule.';
comment on column public.bookings.reschedule_count is 'How many times the meeting has been moved.';
