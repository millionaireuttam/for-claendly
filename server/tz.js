// Small, dependency-free timezone helpers built on Intl.
const cache = new Map();
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function dtf(tz) {
  if (!cache.has(tz)) {
    cache.set(
      tz,
      new Intl.DateTimeFormat('en-US', {
        timeZone: tz, hourCycle: 'h23', weekday: 'short',
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit',
      })
    );
  }
  return cache.get(tz);
}

export function isValidTz(tz) {
  if (typeof tz !== 'string' || !tz.trim()) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function zonedParts(date, tz) {
  const o = {};
  for (const p of dtf(tz).formatToParts(date)) o[p.type] = p.value;
  return {
    year: +o.year, month: +o.month, day: +o.day,
    hour: +o.hour % 24, minute: +o.minute, second: +o.second,
    weekday: WEEKDAYS.indexOf(o.weekday),
  };
}

function offsetMs(ts, tz) {
  const p = zonedParts(new Date(ts), tz);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ts / 1000) * 1000;
}

/** Convert a wall-clock time in `tz` into a UTC timestamp (ms). */
export function zonedToUtc(y, m, d, hh, mm, tz) {
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const off = offsetMs(guess, tz);
  let ts = guess - off;
  const off2 = offsetMs(ts, tz);
  if (off2 !== off) ts = guess - off2;
  return ts;
}

export function fmt(date, tz, opts) {
  return new Intl.DateTimeFormat('en-US', { timeZone: tz, ...opts }).format(new Date(date));
}
