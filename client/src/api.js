const TOKEN_KEY = 'slotly_token';

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY));

export async function api(path, { method = 'GET', body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`/api${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !path.startsWith('/auth') && !path.startsWith('/public')) {
    setToken(null);
    window.location.href = '/login';
  }
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { status: res.status, data });
  return data;
}

export const browserTz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

export const fmt = (date, tz, opts) => new Intl.DateTimeFormat('en-US', { timeZone: tz, ...opts }).format(new Date(date));

export const ALL_TIMEZONES = (() => {
  try {
    const list = Intl.supportedValuesOf('timeZone');
    const mine = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return mine && !list.includes(mine) ? [mine, ...list] : list;
  } catch {
    return ['UTC', 'Asia/Kolkata', 'America/New_York', 'Europe/London'];
  }
})();

export const LOCATION_OPTIONS = [
  { value: 'google_meet', label: 'Google Meet' },
  { value: 'zoom', label: 'Zoom' },
  { value: 'phone', label: 'Phone call' },
  { value: 'in_person', label: 'In-person meeting' },
  { value: 'custom', label: 'Custom link' },
];
export const locationLabel = (v) => LOCATION_OPTIONS.find((o) => o.value === v)?.label || 'Online';

export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function summarizeAvailability(rules) {
  if (!rules?.length) return 'No availability set';
  const byRange = {};
  for (const r of rules) (byRange[`${r.start_time} - ${r.end_time}`] ||= new Set()).add(r.weekday);
  return Object.entries(byRange)
    .map(([range, set]) => {
      const days = [...set].sort();
      const k = days.join(',');
      const label = k === '1,2,3,4,5' ? 'Weekdays' : k === '0,6' ? 'Weekends' : days.length === 7 ? 'Every day'
        : days.map((d) => DAY_NAMES[d].slice(0, 3)).join(', ');
      return `${label}, ${range}`;
    })
    .join(' · ');
}

export const humanOffset = (min) => {
  if (!min) return '';
  if (min % 1440 === 0) return `${min / 1440} day${min / 1440 > 1 ? 's' : ''}`;
  if (min % 60 === 0) return `${min / 60} hour${min / 60 > 1 ? 's' : ''}`;
  return `${min} min`;
};
