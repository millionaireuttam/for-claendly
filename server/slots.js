import { q } from './db.js';
import { zonedParts, zonedToUtc } from './tz.js';

const DAY = 86400000;
const parseJson = (s) => { try { return JSON.parse(s || '[]') || []; } catch { return []; } };

/**
 * Compute bookable slot start times for an event type in [from, to) (ms timestamps).
 * Availability is defined in the host's timezone; results are UTC ISO strings.
 */
export async function computeSlots(et, host, from, to, { excludeBookingId = null } = {}) {
  const tz = host.timezone || 'UTC';
  const now = Date.now();
  const earliest = Math.max(from, now + (et.min_notice_minutes || 0) * 60000);
  const latest = Math.min(to, now + (et.max_days_ahead || 60) * DAY);
  if (earliest >= latest) return [];

  const custom = et.availability_mode === 'custom';
  const rules = custom
    ? parseJson(et.weekly_hours)
    : await q.all('SELECT weekday, start_time, end_time FROM availability WHERE user_id = ?', host.id);
  const overrides = new Map(parseJson(et.date_overrides).map((o) => [o.date, o.ranges || []]));
  const rangeStart = et.date_range_start || null;
  const rangeEnd = et.date_range_end || null;
  const durMs = et.duration * 60000;
  const step = (et.slot_interval || et.duration) * 60000;
  const bufB = (et.buffer_before || 0) * 60000;
  const bufA = (et.buffer_after || 0) * 60000;
  const isGroup = et.kind === 'group';
  const max = isGroup ? Math.max(1, et.max_invitees) : 1;

  const bookings = (await q.all(
      `SELECT b.event_type_id, b.start_utc, b.end_utc, e.buffer_before, e.buffer_after
         FROM bookings b JOIN event_types e ON e.id = b.event_type_id
        WHERE b.user_id = ? AND b.status = 'confirmed' AND b.end_utc > ? AND b.start_utc < ? AND b.id IS NOT ?`,
      host.id,
      new Date(earliest - DAY).toISOString(),
      new Date(latest + DAY).toISOString(),
      excludeBookingId
    ))
    .map((b) => ({
      ...b,
      s: Date.parse(b.start_utc) - b.buffer_before * 60000,
      e: Date.parse(b.end_utc) + b.buffer_after * 60000,
      start: Date.parse(b.start_utc),
    }));

  const slots = [];
  let p = zonedParts(new Date(earliest - DAY), tz);
  let cursor = Date.UTC(p.year, p.month - 1, p.day);
  const stop = latest + DAY;

  while (cursor <= stop) {
    const d = new Date(cursor);
    const y = d.getUTCFullYear(), m = d.getUTCMonth() + 1, day = d.getUTCDate();
    const weekday = d.getUTCDay();
    const dateStr = `${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const outOfRange = (rangeStart && dateStr < rangeStart) || (rangeEnd && dateStr > rangeEnd);
    const dayRules = outOfRange ? [] : overrides.has(dateStr) ? overrides.get(dateStr) : rules.filter((x) => x.weekday === weekday);
    for (const r of dayRules) {
      const [sh, sm] = r.start_time.split(':').map(Number);
      const [eh, em] = r.end_time.split(':').map(Number);
      const winStart = zonedToUtc(y, m, day, sh, sm, tz);
      const winEnd = zonedToUtc(y, m, day, eh, em, tz);
      for (let t = winStart; t + durMs <= winEnd; t += step) {
        if (t < earliest || t >= latest) continue;
        const tEnd = t + durMs;
        const sameSlot = isGroup ? bookings.filter((b) => b.event_type_id === et.id && b.start === t) : [];
        if (sameSlot.length >= max) continue;
        const conflict = bookings.some(
          (b) => !(isGroup && b.event_type_id === et.id && b.start === t) && b.s < tEnd + bufA && b.e > t - bufB
        );
        if (conflict) continue;
        slots.push({ start: new Date(t).toISOString(), spots_left: isGroup ? max - sameSlot.length : null });
      }
    }
    cursor += DAY;
  }
  slots.sort((a, b) => a.start.localeCompare(b.start));
  // de-duplicate (overlapping availability rules)
  return slots.filter((s, i) => i === 0 || s.start !== slots[i - 1].start);
}
