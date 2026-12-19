# Slotly — scheduling with email + WhatsApp reminder workflows

A scheduling app for **1:1 and group sessions**. Invitees book from a public page.
**Workflows** send automated **email** and **WhatsApp (WABA)** messages before and after each session.

## Permanent local link: http://localhost:4000

The built app runs in the background on **http://localhost:4000**:
- It starts automatically when you log in to Windows (`Startup\Slotly.vbs` → `scripts\start-slotly.vbs`).
- It restarts itself within a few seconds if it crashes. Logs go to `data\server.log`.

| Script (double-click) | What it does |
|---|---|
| `scripts\update-app.cmd` | Rebuild the web app and restart the server after code changes |
| `scripts\stop-slotly.cmd` | Stop the server until your next login |
| `scripts\start-slotly.vbs` | Start it again now |

To turn off auto-start, delete `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\Slotly.vbs`.

> If PowerShell says *"running scripts is disabled"*, type `npm.cmd` instead of `npm` (e.g. `npm.cmd run dev`).

## Live on Vercel: https://for-claendly-brzt.vercel.app

The same app runs online on Vercel (project `for-claendly-brzt`, deployed from this repo's `main` branch).
- **Data:** stored directly in the Supabase project, in the **`slotly_app`** schema (Table Editor → schema `slotly_app`): `users`, `event_types`, `bookings`, `workflows`, `workflow_runs`, `scheduled_messages`, `payment_accounts` and so on.
  - The app connects as its own database login, `slotly_app`, which can only use that schema.
  - This data is separate from your local app's data (`data/slotly.db`).
- **Login data:** sign-ups and logins also go to Authentication → Users, `profiles` and `login_events`, the same as for the local app. This needs `SUPABASE_FUNCTION_SECRET` set in Vercel.
- **Reminders:** Vercel can't run a background timer. A Supabase cron job (`slotly-scheduler-tick`, using pg_cron + pg_net) calls `/api/cron/tick` every minute, so steps fire within about a minute of their time.
- **How it runs:** `api/index.js` runs the Express app as a Vercel function in Seoul (`icn1`), next to the database; `vercel.json` routes `/api/*` to it.
  - The server picks Postgres when `DATABASE_URL` is set (`server/db-pg.js`) and SQLite otherwise (`server/db-sqlite.js`).
  - The SQL is the same for both: `?` placeholders are converted for Postgres.
- **Vercel environment variables:**
  - `DATABASE_URL`, `JWT_SECRET`, `CRON_SECRET` (marked sensitive)
  - `APP_URL`, `PUBLIC_URL`
  - `SUPABASE_URL`, from the Supabase integration
  - `SUPABASE_FUNCTION_SECRET`, the same value as in `.env`
- **Setup** (already done for this project):
  - Run [`004_slotly_cloud_app.sql`](supabase/migrations/004_slotly_cloud_app.sql) and [`005_slotly_cloud_cron.sql`](supabase/migrations/005_slotly_cloud_cron.sql).
  - Give the `slotly_app` role `LOGIN` and a password.
  - Add the Vault secrets `slotly_cron_secret` (= `CRON_SECRET`) and `slotly_app_url`.

## Run it (development)

Requires Node.js 22.13+ (it uses the built-in `node:sqlite`, so there's no database to install).

```powershell
npm.cmd install          # installs server + client
npm.cmd run dev          # API on :4100, hot-reloading web app on http://localhost:5173
```

Production: `npm run build` and then `npm start`. Express serves the built app and the API on one port, `PORT` (default 4000).
Set `APP_URL` to your public URL so links in messages work.

A demo account (`demo@slotly.test`) was created during local development. You can also sign up a new one.

## Features

| Area | What it does |
|---|---|
| **Scheduling** | Event types (1:1 or group with max seats), duration, location (Meet/Zoom/phone/in person/custom), color, min notice, booking window, buffers, start-time increments, on/off, duplicate, copy link |
| **Single-use links** | Links that can be booked only once (`/d/<token>`) |
| **Public pages** | `/<username>` landing page, `/<username>/<event>` calendar + time picker in the invitee's time zone, a confirmation page, and invitee links to reschedule or cancel |
| **Rescheduling** | Invitees (from their link) and hosts (from Meetings) can move a meeting to another free time. The old time, reason and who moved it are kept, and waiting reminders move with the meeting |
| **Meetings** | Upcoming / past / cancelled, invitee details, host reschedule and cancel, each meeting's reminder status |
| **Availability** | Default weekly hours, several intervals per day, time zone |
| **Per-event date & time** | Each event can use your default hours or its own: custom weekly hours, date-specific hours (add extra hours or block a day), and an optional bookable date range |
| **WABA** | Connect one or more WhatsApp Business API numbers. Each is verified with Meta. You see its display number, verified name and quality rating, and its message templates are synced. Set a default, send tests |
| **Email** | Connect senders with presets for Zoho Mail (by region, personal or custom domain), Zoho ZeptoMail, Gmail, Outlook or any SMTP. The connection is checked, you set a default and send tests |
| **Contacts** | Built automatically from invitees |
| **Workflows** | Triggers: *Event booked*, *Meeting cancelled*, *Meeting rescheduled*, each for the event types you pick. Actions: email, WhatsApp, delays, wait-until, conditions, webhooks. Insert variables, preview live, start from recipes |
| **Activity** | Log of every scheduled, sent, simulated or failed message with its rendered content |
| **Workflow senders** | Each workflow can pick which WhatsApp number or email sender it uses. Otherwise: your default account, then the platform `.env`, then simulated |

### Workflow builder (trigger → actions)
A workflow has one or more **triggers** and a chain of **actions**, edited on a visual canvas.

- **Triggers** (each one asks *which event is it for?*: all event types, or the ones you tick):
  - *Event booked*. Optionally also starts for meetings that were already booked when the workflow is switched on.
  - *Meeting cancelled*
  - *Meeting rescheduled*
  - Reminders before or after a meeting are *Event booked* + a timing step (e.g. *Before event*: 24 hours).
    Each timing step tied to a moment says what to do if that moment has already passed: stop, or continue right away.
- **Actions:**
  - *Send WABA message* (template or text)
  - *Send email*
  - Timing:
    - *Delay*: wait X minutes, hours or days
    - *Before event*: until X before the meeting starts (or ends), e.g. 24 hours before
    - *After event*: until X after the meeting ends (or starts), e.g. 1 hour after
    - *Wait until (time)*: until a clock time, e.g. 9:00 AM on the meeting day, N days before or after it, the next 9:00 AM,
      or a specific date. Uses the invitee's or your time zone.
  - Logic:
    - *If / Else (branch)*: checks a rule, then runs the **YES** path or the **NO** path (drawn side by side), and continues below both.
      Paths can hold any step except another If / Else.
    - *Condition (filter)*: continue only if a rule is true, otherwise stop
    - *Stop workflow*: end the run here (e.g. at the end of a path)
  - *Send webhook*: POSTs JSON to Zapier, Make or a CRM (can retry if the URL fails)
- **Rules** (for If / Else and Condition): first booking with you, the answer to a booking form question, hours until the meeting,
  times rescheduled, meeting weekday, event type / kind, invitee phone / email / name / notes / time zone.
  Number rules can use *is more than* / *is less than*.
- **Sending options** on email and WhatsApp steps:
  - *Only send during set hours* (invitee's or your time, every day or weekdays only): a message due outside the hours waits for them.
  - *If sending fails*: try again up to 3 times, 10 minutes apart.
  - *Attach a calendar invite (.ics)* (email): updates the time after a reschedule, removes the meeting after a cancellation.
  - *Send test to me*: sends the step to your own email / WhatsApp, filled in with your latest booking.

How it runs:
- When a trigger fires for a booking, a **run** is created (`workflow_runs`).
- The scheduler (`server/workflows.js`, every 15 seconds) executes the steps in order:
  - Timing steps park the run until their time.
  - A Condition that isn't met, or a Stop step, stops the run. An If / Else jumps to its YES or NO path.
  - Progress is saved after every step, so a restart never repeats a message.
- If the booking is cancelled, unfinished runs are cancelled too. Runs started by the *Meeting cancelled* trigger are the exception.
- If the booking is rescheduled, runs parked at a timing step tied to the meeting (Before/After event, or a clock time on/around the meeting day) move to the new time (or stop, if that moment has now passed and the step says *stop*). Then *Meeting rescheduled* workflows start.
- Switching a workflow off pauses its unfinished runs; switching it back on resumes them for meetings that are still upcoming.
- Older workflows with *Before event* / *After event* triggers are converted automatically to *Event booked* + a *Before event* / *After event* step. Older "Wait until X before/after" steps become *Before event* / *After event*.
- **Workflows → Activity** shows each run's step-by-step log and every message sent.
- With no sender connected, messages are **simulated**. They are rendered and logged but not delivered.

### WhatsApp (WABA page)
- **Apply for WhatsApp API:** Meta's *Embedded Signup* popup. The business logs in with Facebook, creates or picks its WABA, and verifies a number. The number is then connected automatically.
  - This needs `META_APP_ID`, `META_APP_SECRET` and `META_CONFIG_ID` in `.env`, from a Meta app that is a WhatsApp **Tech Provider** and has a Facebook Login for Business configuration for Embedded Signup.
- **Numbers:**
  - Connect manually, set a default and send tests.
  - Register a number with a PIN.
  - See every number in the WABA and connect more of them.
- **Templates:** list and sync from Meta, create with a builder and live phone preview (header, body variables with sample values, footer, buttons), and delete.
- **Business profile:** edit the about text, description, category, address, email and websites.
- **Message log:** sent, delivered, read and failed counts.
- **Setup & webhook:** callback URL `/api/webhooks/whatsapp`.
  - Set `WA_WEBHOOK_VERIFY_TOKEN`, and `PUBLIC_URL` for a public HTTPS domain.
  - Meta can't call `localhost`.

Scheduled reminders must use **approved templates**. Free-form text is only delivered within 24 hours of the customer's last message to you.

### Supabase: receive logins, bookings and other data
When `SUPABASE_URL` and `SUPABASE_FUNCTION_SECRET` are set in `.env`, Slotly copies its data into that Supabase project:

- **Authentication → Users:** every Slotly account, with the same password once the person next signs up or logs in. "Last signed in" is kept up to date.
- **`profiles` table:** name, URL username, timezone, login count and last login for each account.
- **`login_events` table:** every sign-up, login and failed login, with email, IP address, browser and time. Failed logins say why (`wrong_password` or `unknown_email`).
- **`bookings` table:** every booking: event, invitee name, email and phone, time, notes, status, cancel reason, and reschedules (previous time, count, who moved it and why).
- **`event_types` table:** each host's event types.
- **`messages` table:** every email and WhatsApp message sent by workflows, with its status, WhatsApp delivery status and content.
- **`contacts` view:** everyone who booked, with booking and cancellation counts.

Each row is linked to its host's account (`owner_id`). Changes and deletions in Slotly are mirrored.

How it works:
- Slotly's own login stays in charge, so Supabase being slow, down or paused never blocks anyone from logging in.
- Each change is saved locally first (`supabase_outbox` table) and uploaded in the background:
  - Logins come from the auth routes.
  - Bookings, event types and messages come from SQLite triggers, which are created only while sync is on.
  - Failed uploads retry with backoff, and a retried upload is never stored twice.
- On first connection, all existing accounts, event types, bookings and messages are uploaded.
- Only the `slotly-auth` Edge Function can write to these tables. It accepts calls only with the shared secret. Row level security lets a signed-in user read only their own rows.
- Passwords are sent over HTTPS to Supabase Auth only, which stores them hashed. They are never written to a table or to Slotly's outbox.

Setup (sync stays off until both `.env` values are set):
1. Create a Supabase project.
2. Run [`001_slotly_login_data.sql`](supabase/migrations/001_slotly_login_data.sql), [`002_slotly_app_data.sql`](supabase/migrations/002_slotly_app_data.sql) and [`003_slotly_reschedules.sql`](supabase/migrations/003_slotly_reschedules.sql), in that order, in the SQL editor.
3. Run `node scripts/supabase-secret.mjs`. It saves `SUPABASE_FUNCTION_SECRET` in `.env` and prints a hash.
4. Put that hash in place of `__SECRET_SHA256__` in [`supabase/functions/slotly-auth/index.ts`](supabase/functions/slotly-auth/index.ts). Deploy the function with JWT verification **off**, because it checks the secret itself: `supabase functions deploy slotly-auth --no-verify-jwt`.
5. Set `SUPABASE_URL=https://<project-ref>.supabase.co` in `.env`, then run `scripts\update-app.cmd`.

### Sign up / log in with a phone number
The sign-up and login pages have an **Email | Phone number** switch.
- **Sign up with a phone:** full name, email (for booking notifications) and mobile number with country code
  → **Send code** → type the code from the SMS → the account is created. No password needed.
- **Log in with a phone:** mobile number → code → logged in. Works for accounts created with a phone.
- Supabase Auth creates and checks the codes; the SMS goes out through Supabase's **Send SMS hook**
  (here MyOTP.App). Slotly only needs `SUPABASE_URL` and the public `SUPABASE_PUBLISHABLE_KEY`
  (or `SUPABASE_ANON_KEY`); no SMS-provider key is stored in the app. Without them the Phone tab is hidden.
- The verified number is saved as the account's login phone (`users.login_phone`, unique) and as its WhatsApp number.
- Supabase's own limits apply (one code per number every 60 seconds by default, and limits on attempts).
- Sign-ups and logins by phone appear in `login_events` with reason `phone`.

### Forgot password
The login page has a **Forgot password?** link (`/forgot-password`) with two ways to reset:
- **Email:** enter the account email → Slotly emails a one-time link to `/reset-password?token=…`.
  The link expires in 30 minutes, works once, and a new request cancels older links (at most one per minute).
  Only a SHA-256 of the token is stored (`password_resets` table). The answer is the same whether or not
  the email has an account. The email goes out from the platform mailbox in `SMTP_HOST`, `SMTP_PORT`,
  `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`; without these, only the phone option is shown.
  Links point to `PUBLIC_URL` (or `APP_URL`).
- **Phone:** enter the account's phone number → SMS code (same Supabase flow as phone login) → code +
  new password → logged in. The account is found by its login phone, or by the phone saved in its profile.
- After a reset you are logged in right away; the old password stops working.

### Confirm your email (sent at sign-up)
Every new account (email or phone sign-up) gets a **"Welcome to Slotly — please confirm your email"** message
with a **Confirm my email** button (link to `/confirm-email?token=…`, valid 3 days) and the new booking page link.
- **Email sign-up:** the user is NOT logged in. They see "Confirm your email — we've sent a link to …" with
  **Resend link**. Logging in before clicking the link is refused with the same message and a resend button.
  After the link: "Email confirmed — you can log in now". Resetting the password by emailed link also confirms the email.
- **Phone sign-up:** the phone is already proven by the SMS code, so the account opens right away; the email is
  still sent and a small reminder with **Resend** shows in the app until the link is clicked.
- Resend is limited to once a minute; a new link replaces older ones.
- Uses the same platform mailbox as password resets (`SMTP_*`). Without it, no email is sent and no reminder shows.
- `users.email_confirmed`: empty = account from before this feature (no reminder), 0 = waiting, 1 = confirmed.
  Links are stored as a SHA-256 hash in `email_confirmations`.

### Booking form (per event)
Open an event and click **Booking form**, next to One-on-one / Group. There you choose the questions invitees answer when they book that event. Other events keep their own forms.
- Answer types: short answer, paragraph, email, phone number, number, checkboxes (pick many), radio buttons (pick one), dropdown, date, link/URL.
- Each question can be required. Choice questions have their own options. Questions can be reordered, duplicated and removed.
- Built-in fields:
  - **Name** and **Email** are always asked.
  - **WhatsApp number** and **Notes** can be relabelled or removed. If a WhatsApp workflow needs the number, the page still asks for it.
- The server checks every answer: required questions, valid email, phone, URL and date, and options from the list only.
- Answers are saved on the booking with the question's label at the time. Meetings → Details shows them.
- In messages, use `{{answers}}` (one "Question: answer" per line). Webhooks get `booking.answers`. Supabase stores them in `bookings.answers` (jsonb).

### Template variables
`invitee_name`, `invitee_first_name`, `invitee_email`, `invitee_phone`, `event_name`, `event_date`, `event_time`,
`event_end_time`, `event_duration`, `timezone`, `location`, `host_name`, `host_email`, `notes`, `cancel_link`, `reschedule_link`,
`previous_event_date`, `previous_event_time` (the time before the latest reschedule), `booking_page`, `answers` (booking form answers)

## Structure
```
server/            Express API (ESM)
  app.js           the Express app (index.js = local server, api/index.js = Vercel function)
  db.js            picks the database: db-sqlite.js (local, data/slotly.db) or db-pg.js (Postgres on Supabase)
  pg-schema.sql    the Postgres tables (same columns as SQLite)
  routes-cron.js   /api/cron/tick: runs due workflow steps in the cloud (called every minute by Supabase)
  slots.js         availability → bookable slots (timezone-aware, buffers, group seats)
  workflows.js     scheduling + rendering + delivery of workflow messages
  notify.js        SMTP (nodemailer) and WhatsApp Cloud API senders
  supabase.js      sends logins, bookings, event types and messages to Supabase (outbox + retries)
  routes-*.js      private (JWT) and public booking APIs
client/            React + Vite frontend
supabase/          SQL migrations + slotly-auth Edge Function for the Supabase project
```
