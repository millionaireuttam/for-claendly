import { useState } from 'react';
import { Plus, X, Copy, CalendarPlus, Trash2 } from 'lucide-react';
import { DAY_NAMES } from '../api.js';

const ORDER = [1, 2, 3, 4, 5, 6, 0];

/** rules: [{weekday, start_time, end_time}] → onChange(rules) */
export function WeeklyHours({ rules, onChange, onCopied }) {
  const byDay = (wd) => rules.filter((r) => r.weekday === wd);
  const setDay = (wd, list) => onChange([...rules.filter((r) => r.weekday !== wd), ...list.map((r) => ({ ...r, weekday: wd }))]);
  const copyToAll = (wd) => {
    const src = byDay(wd);
    const activeDays = ORDER.filter((d) => byDay(d).length);
    onChange(ORDER.flatMap((d) => (activeDays.includes(d) ? src.map((r) => ({ ...r, weekday: d })) : [])));
    onCopied?.();
  };

  return ORDER.map((wd) => {
    const list = byDay(wd);
    return (
      <div key={wd} className="av-row">
        <label className="av-day">
          <input type="checkbox" checked={list.length > 0}
            onChange={(e) => setDay(wd, e.target.checked ? [{ start_time: '09:00', end_time: '17:00' }] : [])} />
          {DAY_NAMES[wd].slice(0, 3).toUpperCase()}
        </label>
        <div className="av-ranges">
          {!list.length && <div className="muted" style={{ paddingTop: 8 }}>Unavailable</div>}
          {list.map((r, i) => (
            <div key={i} className="av-range">
              <input type="time" className="input" value={r.start_time}
                onChange={(e) => setDay(wd, list.map((x, j) => (j === i ? { ...x, start_time: e.target.value } : x)))} />
              <span>–</span>
              <input type="time" className="input" value={r.end_time}
                onChange={(e) => setDay(wd, list.map((x, j) => (j === i ? { ...x, end_time: e.target.value } : x)))} />
              <button type="button" className="icon-btn" title="Remove" onClick={() => setDay(wd, list.filter((_, j) => j !== i))}><X size={16} /></button>
              {i === 0 && (
                <>
                  <button type="button" className="icon-btn" title="Add another time range"
                    onClick={() => setDay(wd, [...list, { start_time: '18:00', end_time: '19:00' }])}><Plus size={16} /></button>
                  <button type="button" className="icon-btn" title="Copy these hours to all available days" onClick={() => copyToAll(wd)}><Copy size={16} /></button>
                </>
              )}
            </div>
          ))}
        </div>
      </div>
    );
  });
}

const todayStr = () => new Date().toLocaleDateString('en-CA');
const prettyDate = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });

/** overrides: [{date:'YYYY-MM-DD', ranges:[{start_time,end_time}]}] — empty ranges = unavailable that day */
export function DateOverrides({ overrides, onChange }) {
  const [date, setDate] = useState('');
  const add = () => {
    if (!date || overrides.some((o) => o.date === date)) return;
    onChange([...overrides, { date, ranges: [{ start_time: '09:00', end_time: '17:00' }] }].sort((a, b) => a.date.localeCompare(b.date)));
    setDate('');
  };
  const update = (d, ranges) => onChange(overrides.map((o) => (o.date === d ? { ...o, ranges } : o)));

  return (
    <div>
      <div className="row" style={{ marginBottom: 12 }}>
        <input type="date" className="input" style={{ width: 190 }} min={todayStr()} value={date} onChange={(e) => setDate(e.target.value)} />
        <button type="button" className="btn btn-sm" onClick={add} disabled={!date || overrides.some((o) => o.date === date)}>
          <CalendarPlus /> Add date
        </button>
      </div>
      {!overrides.length && <div className="muted small">No date-specific hours. Add a date to open extra hours or block a day off (holiday, leave, special session).</div>}
      {overrides.map((o) => (
        <div key={o.date} className="av-row">
          <div className="av-day" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}>
            <span>{prettyDate(o.date)}</span>
            <button type="button" className="btn-link small" onClick={() => onChange(overrides.filter((x) => x.date !== o.date))}>
              <Trash2 size={12} /> remove
            </button>
          </div>
          <div className="av-ranges">
            <label className="row small" style={{ gap: 6 }}>
              <input type="checkbox" checked={!o.ranges.length}
                onChange={(e) => update(o.date, e.target.checked ? [] : [{ start_time: '09:00', end_time: '17:00' }])} />
              Unavailable all day
            </label>
            {o.ranges.map((r, i) => (
              <div key={i} className="av-range">
                <input type="time" className="input" value={r.start_time}
                  onChange={(e) => update(o.date, o.ranges.map((x, j) => (j === i ? { ...x, start_time: e.target.value } : x)))} />
                <span>–</span>
                <input type="time" className="input" value={r.end_time}
                  onChange={(e) => update(o.date, o.ranges.map((x, j) => (j === i ? { ...x, end_time: e.target.value } : x)))} />
                <button type="button" className="icon-btn" onClick={() => update(o.date, o.ranges.filter((_, j) => j !== i))}><X size={16} /></button>
                {i === o.ranges.length - 1 && (
                  <button type="button" className="icon-btn" title="Add another time range"
                    onClick={() => update(o.date, [...o.ranges, { start_time: '18:00', end_time: '19:00' }])}><Plus size={16} /></button>
                )}
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
