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
| **Public pages** | `/<username>` landing page, `/<username>/<event>` calendar + time picker in the invitee's time zone, a confirmation page, and an invitee self-cancel link |
| **Meetings** | Upcoming / past / cancelled, invitee details, host cancel, each meeting's reminder status |
| **Availability** | Default weekly hours, several intervals per day, time zone |
| **Per-event date & time** | Each event can use your default hours or its own: custom weekly hours, date-specific hours (add extra hours or block a day), and an optional bookable date range |
| **WABA** | Connect one or more WhatsApp Business API numbers. Each is verified with Meta. You see its display number, verified name and quality rating, and its message templates are synced. Set a default, send tests |
| **Email** | Connect senders with presets for Zoho Mail (by region, personal or custom domain), Zoho ZeptoMail, Gmail, Outlook or any SMTP. The connection is checked, you set a default and send tests |
| **Contacts** | Built automatically from invitees |
| **Workflows** | Trigger: *before event*, *after event*, *on booking*, or *on cancel*, with a minutes/hours/days offset. Channel: Email or WhatsApp. Recipient: invitee or host. Choose which event types it applies to. Insert variables, preview live, start from templates |
| **Activity** | Log of every scheduled, sent, simulated or failed message with its rendered content |
| **Workflow senders** | Each workflow can pick which WhatsApp number or email sender it uses. Otherwise: your default account, then the platform `.env`, then simulated |

### Workflow builder (trigger → actions)
A workflow has one or more **triggers** and a chain of **actions**, edited on a visual canvas.

- **Triggers:**
  - *Event booked*
  - *Before event starts* (with an offset)
  - *After event ends* (with an offset)
  - *Event cancelled*
- **Actions:**
  - *Send WABA message* (template or text)
  - *Send email*
  - *Delay*: wait X minutes, hours or days
  - *Wait until*: X before or after the event start or end
  - *Condition*: continue only if a rule is true
  - *Send webhook*: POSTs JSON to Zapier, Make or a CRM

How it runs:
- When a trigger fires for a booking, a **run** is created (`workflow_runs`).
- The scheduler (`server/workflows.js`, every 15 seconds) executes the steps in order:
  - Delay and Wait-until park the run until their time.
  - A Condition that isn't met stops the run.
  - Progress is saved after every step, so a restart never repeats a message.
- If the booking is cancelled, unfinished runs are cancelled too. Runs started by the *Event cancelled* trigger are the exception.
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
- **`bookings` table:** every booking: event, invitee name, email and phone, time, notes, status and cancel reason.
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
2. Run [`001_slotly_login_data.sql`](supabase/migrations/001_slotly_login_data.sql), then [`002_slotly_app_data.sql`](supabase/migrations/002_slotly_app_data.sql), in the SQL editor.
3. Run `node scripts/supabase-secret.mjs`. It saves `SUPABASE_FUNCTION_SECRET` in `.env` and prints a hash.
4. Put that hash in place of `__SECRET_SHA256__` in [`supabase/functions/slotly-auth/index.ts`](supabase/functions/slotly-auth/index.ts). Deploy the function with JWT verification **off**, because it checks the secret itself: `supabase functions deploy slotly-auth --no-verify-jwt`.
5. Set `SUPABASE_URL=https://<project-ref>.supabase.co` in `.env`, then run `scripts\update-app.cmd`.

### Template variables
`invitee_name`, `invitee_first_name`, `invitee_email`, `invitee_phone`, `event_name`, `event_date`, `event_time`,
`event_end_time`, `event_duration`, `timezone`, `location`, `host_name`, `host_email`, `notes`, `cancel_link`, `booking_page`

## Structure
```
server/            Express API (ESM)
  db.js            SQLite schema (data/slotly.db)
  slots.js         availability → bookable slots (timezone-aware, buffers, group seats)
  workflows.js     scheduling + rendering + delivery of workflow messages
  notify.js        SMTP (nodemailer) and WhatsApp Cloud API senders
  supabase.js      sends logins, bookings, event types and messages to Supabase (outbox + retries)
  routes-*.js      private (JWT) and public booking APIs
client/            React + Vite frontend
supabase/          SQL migrations + slotly-auth Edge Function for the Supabase project
```
