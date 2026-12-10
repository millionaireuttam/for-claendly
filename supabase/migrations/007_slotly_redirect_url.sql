-- Slotly: optional page to send invitees to after they book an event.
alter table slotly_app.event_types
  add column if not exists redirect_url text;   -- full http(s) link; NULL = show the confirmation screen
