-- Slotly: custom booking form questions per event, and the invitee's answers per booking.

-- Copy of local bookings (filled by the slotly-auth function)
alter table public.bookings
  add column if not exists answers jsonb;
comment on column public.bookings.answers is 'Booking form answers: [{id, label, type, value}].';

-- Cloud app's own tables
alter table slotly_app.event_types
  add column if not exists booking_form text;   -- JSON list of questions; NULL = default form
alter table slotly_app.bookings
  add column if not exists answers text;        -- JSON [{id, label, type, value}]
