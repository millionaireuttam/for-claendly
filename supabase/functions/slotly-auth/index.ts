// slotly-auth: receives sign-ups and logins from the Slotly server.
//
// Only the Slotly server calls this function. It proves itself with the
// `x-slotly-secret` header, whose SHA-256 must be one of SECRET_SHA256S below (the
// secret itself lives only in each server's env as SUPABASE_FUNCTION_SECRET).
// The hashes are filled in at deploy time (comma-separated): `node scripts/supabase-secret.mjs` prints one.
//
// Actions (POST JSON { action, ... }):
//   ping                               -> { ok: true }
//   upsert_user { user, password? }    -> create/update the account in Authentication > Users
//   sign_in     { email, password }    -> real Supabase sign-in, so "Last signed in" is accurate
//   log_events  { events: [...] }      -> store sign-up / login / failed-login rows in login_events
//   sync_rows   { table, rows, deletes } -> copy event_types / bookings / messages rows (by slotly_id)
import "jsr:@supabase/functions-js/edge-runtime.d.ts";

// One hash per Slotly server allowed to call (e.g. the local app and the Vercel app), comma-separated.
const SECRET_SHA256S = "__SECRET_SHA256__".split(",").map((s) => s.trim()).filter(Boolean);
const SB_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || firstSecretKey();
const EVENTS = new Set(["signup", "login", "login_failed"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function firstSecretKey(): string {
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    return String(keys.default ?? Object.values(keys)[0] ?? "");
  } catch {
    return "";
  }
}

class HttpError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function sameString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

type CallOpts = { method?: string; body?: unknown; token?: string; prefer?: string };

async function call(path: string, opts: CallOpts = {}) {
  const headers: Record<string, string> = { apikey: SERVICE_KEY, "Content-Type": "application/json" };
  const bearer = opts.token ?? (SERVICE_KEY.startsWith("eyJ") ? SERVICE_KEY : undefined);
  if (bearer) headers.Authorization = `Bearer ${bearer}`;
  if (opts.prefer) headers.Prefer = opts.prefer;
  const res = await fetch(`${SB_URL}${path}`, {
    method: opts.method ?? "GET",
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { message: text };
  }
  return { ok: res.ok, status: res.status, data };
}

const errCode = (d: any): string => String(d?.error_code ?? d?.code ?? d?.error ?? "error");
const errMsg = (d: any): string => String(d?.msg ?? d?.message ?? d?.error_description ?? d?.error ?? "Unknown error");
const fail = (r: { status: number; data: any }) => new HttpError(r.status, errCode(r.data), errMsg(r.data));
const isEmailTaken = (r: { data: any }) =>
  errCode(r.data) === "email_exists" || /already (been )?registered/i.test(errMsg(r.data));
const isPasswordRejected = (r: { data: any }) => /password/i.test(errCode(r.data)) || /password/i.test(errMsg(r.data));

type SlotlyUser = {
  slotly_id: number;
  supabase_id?: string | null;
  email: string;
  name?: string | null;
  username?: string | null;
  timezone?: string | null;
};

async function saveUser(id: string | null, attrs: Record<string, unknown>) {
  return id
    ? await call(`/auth/v1/admin/users/${id}`, { method: "PUT", body: attrs })
    : await call("/auth/v1/admin/users", { method: "POST", body: attrs });
}

async function upsertUser(u: SlotlyUser, password?: string) {
  if (!u || typeof u.email !== "string" || !u.email.includes("@") || !Number.isInteger(u.slotly_id)) {
    throw new HttpError(400, "bad_user", "user.email and user.slotly_id are required");
  }
  const base: Record<string, unknown> = {
    email: u.email.toLowerCase(),
    email_confirm: true,
    user_metadata: {
      name: u.name ?? null,
      username: u.username ?? null,
      timezone: u.timezone ?? null,
      slotly_user_id: u.slotly_id,
      source: "slotly",
    },
  };
  const withPw = password ? { ...base, password } : base;

  // Try with the password first; if Supabase's password rules reject it, save the account without it.
  const attempt = async (id: string | null) => {
    let r = await saveUser(id, withPw);
    let passwordSynced = !!password && r.ok;
    if (!r.ok && password && r.status === 422 && isPasswordRejected(r) && !isEmailTaken(r)) {
      r = await saveUser(id, base);
      passwordSynced = false;
    }
    return { r, passwordSynced };
  };

  let id = u.supabase_id && UUID_RE.test(u.supabase_id) ? u.supabase_id : null;
  if (id) {
    const { r, passwordSynced } = await attempt(id);
    if (r.ok) return { supabase_id: id, password_synced: passwordSynced };
    if (r.status !== 404) throw fail(r);
    id = null; // deleted in Supabase: create it again
  }

  const { r, passwordSynced } = await attempt(null);
  if (r.ok) return { supabase_id: r.data.id, password_synced: passwordSynced, created: true };
  if (!isEmailTaken(r)) throw fail(r);

  // An account with this email already exists in Supabase: link Slotly to it.
  const p = await call(`/rest/v1/profiles?select=id&email=eq.${encodeURIComponent(String(base.email))}`);
  const existing = p.ok && Array.isArray(p.data) ? p.data[0]?.id : null;
  if (!existing) throw fail(r);
  const linked = await attempt(existing);
  if (!linked.r.ok) throw fail(linked.r);
  return { supabase_id: existing, password_synced: linked.passwordSynced, linked: true };
}

async function signIn(email: string, password: string) {
  if (typeof email !== "string" || typeof password !== "string") throw new HttpError(400, "bad_request", "email and password are required");
  const r = await call("/auth/v1/token?grant_type=password", { method: "POST", body: { email: email.toLowerCase(), password } });
  if (!r.ok) return { ok: false, code: errCode(r.data) };
  // Slotly keeps its own session; end the Supabase one right away so sessions don't pile up.
  // Best effort: the sign-in itself already succeeded and was recorded.
  try {
    await call("/auth/v1/logout?scope=local", { method: "POST", token: r.data.access_token });
  } catch (e) {
    console.warn("logout failed", e);
  }
  return { ok: true };
}

const clip = (v: unknown, n: number) => (v === undefined || v === null || v === "" ? null : String(v).slice(0, n));

async function logEvents(events: unknown) {
  if (!Array.isArray(events)) throw new HttpError(400, "bad_request", "events must be an array");
  const rows = events
    .filter((e: any) => e && EVENTS.has(e.event))
    .slice(0, 500)
    .map((e: any) => ({
      event_uid: clip(e.uid, 64),
      event: e.event,
      success: e.success !== false,
      email: clip(e.email, 320)?.toLowerCase() ?? null,
      user_id: typeof e.supabase_id === "string" && UUID_RE.test(e.supabase_id) ? e.supabase_id : null,
      slotly_user_id: Number.isInteger(e.slotly_user_id) ? e.slotly_user_id : null,
      reason: clip(e.reason, 200),
      ip: clip(e.ip, 64),
      user_agent: clip(e.user_agent, 400),
      created_at: typeof e.at === "string" && !Number.isNaN(Date.parse(e.at)) ? e.at : new Date().toISOString(),
    }));
  if (!rows.length) return { received: 0 };
  const r = await call("/rest/v1/login_events?on_conflict=event_uid", {
    method: "POST",
    body: rows,
    prefer: "return=minimal,resolution=ignore-duplicates",
  });
  if (!r.ok) throw fail(r);
  return { received: rows.length };
}

// Slotly app data that may be copied, and the columns Slotly may set (owner_id is set by a trigger).
const TABLES: Record<string, string[]> = {
  event_types: ["slotly_user_id", "name", "slug", "description", "duration_minutes", "kind", "max_invitees",
    "location_type", "location_value", "color", "active", "created_at"],
  bookings: ["slotly_user_id", "event_type_slotly_id", "event_name", "invitee_name", "invitee_email", "invitee_phone",
    "invitee_timezone", "notes", "start_at", "end_at", "status", "cancel_reason", "cancelled_by", "created_at",
    "previous_start_at", "rescheduled_at", "reschedule_count", "rescheduled_by", "reschedule_reason", "answers"],
  messages: ["slotly_user_id", "booking_slotly_id", "workflow_name", "channel", "recipient", "status", "delivery_status",
    "scheduled_for", "sent_at", "error", "preview", "created_at"],
};

async function syncRows(table: string, rows: unknown, deletes: unknown) {
  const cols = TABLES[table];
  if (!cols) throw new HttpError(400, "bad_table", "Unknown table");
  const ids = (Array.isArray(deletes) ? deletes : []).filter((v) => Number.isSafeInteger(v)).slice(0, 1000);
  const syncedAt = new Date().toISOString();
  const clean = (Array.isArray(rows) ? rows : [])
    .filter((r: any) => r && Number.isSafeInteger(r.slotly_id) && Number.isSafeInteger(r.slotly_user_id))
    .slice(0, 500)
    .map((r: any) => {
      const out: Record<string, unknown> = { slotly_id: r.slotly_id, synced_at: syncedAt };
      for (const c of cols) {
        const v = r[c];
        out[c] = v === undefined ? null : typeof v === "string" ? v.slice(0, 5000) : v;
      }
      // booking form answers: a list of {id, label, type, value}; anything else is dropped
      if ("answers" in out) out.answers = Array.isArray(out.answers) ? out.answers.slice(0, 50) : null;
      if ("reschedule_count" in out && !Number.isSafeInteger(out.reschedule_count)) out.reschedule_count = 0;
      return out;
    });
  if (clean.length) {
    const r = await call(`/rest/v1/${table}?on_conflict=slotly_id`, {
      method: "POST",
      body: clean,
      prefer: "return=minimal,resolution=merge-duplicates",
    });
    if (!r.ok) throw fail(r);
  }
  if (ids.length) {
    const r = await call(`/rest/v1/${table}?slotly_id=in.(${ids.join(",")})`, { method: "DELETE", prefer: "return=minimal" });
    if (!r.ok) throw fail(r);
  }
  return { upserted: clean.length, deleted: ids.length };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return reply(405, { error: "method_not_allowed" });
  const given = req.headers.get("x-slotly-secret") ?? "";
  const givenHash = given ? await sha256Hex(given) : "";
  if (!givenHash || !SECRET_SHA256S.some((h) => sameString(givenHash, h))) return reply(401, { error: "unauthorized" });
  if (!SB_URL || !SERVICE_KEY) return reply(500, { error: "missing_service_key", message: "Service key not available to the function" });

  let body: any;
  try {
    body = await req.json();
  } catch {
    return reply(400, { error: "bad_json" });
  }

  try {
    switch (body?.action) {
      case "ping":
        return reply(200, { ok: true });
      case "upsert_user":
        return reply(200, await upsertUser(body.user, typeof body.password === "string" ? body.password : undefined));
      case "sign_in":
        return reply(200, await signIn(body.email, body.password));
      case "log_events":
        return reply(200, await logEvents(body.events));
      case "sync_rows":
        return reply(200, await syncRows(body.table, body.rows, body.deletes));
      default:
        return reply(400, { error: "unknown_action" });
    }
  } catch (e) {
    if (e instanceof HttpError) {
      const status = e.status >= 400 && e.status < 600 ? e.status : 502;
      return reply(status, { error: e.code, message: e.message });
    }
    console.error(e);
    return reply(500, { error: "internal", message: String((e as Error)?.message ?? e) });
  }
});
