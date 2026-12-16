-- Slotly: sign up / log in with a phone number (code sent through Supabase Auth's SMS hook).
alter table slotly_app.users
  add column if not exists login_phone text;   -- verified phone in E.164 (+919876543210); NULL = email-only account
create unique index if not exists idx_users_login_phone on slotly_app.users(login_phone);
