import { useState } from 'react';
import { ChevronDown } from 'lucide-react';

/* Country calling codes. India first (the default); the rest by name. */
export const COUNTRIES = [
  ['IN', 'India', '+91'],
  ['AF', 'Afghanistan', '+93'], ['AU', 'Australia', '+61'], ['AT', 'Austria', '+43'], ['BH', 'Bahrain', '+973'],
  ['BD', 'Bangladesh', '+880'], ['BE', 'Belgium', '+32'], ['BT', 'Bhutan', '+975'], ['BR', 'Brazil', '+55'],
  ['CA', 'Canada', '+1'], ['CN', 'China', '+86'], ['DK', 'Denmark', '+45'], ['EG', 'Egypt', '+20'],
  ['FI', 'Finland', '+358'], ['FR', 'France', '+33'], ['DE', 'Germany', '+49'], ['GR', 'Greece', '+30'],
  ['HK', 'Hong Kong', '+852'], ['ID', 'Indonesia', '+62'], ['IE', 'Ireland', '+353'], ['IL', 'Israel', '+972'],
  ['IT', 'Italy', '+39'], ['JP', 'Japan', '+81'], ['KE', 'Kenya', '+254'], ['KW', 'Kuwait', '+965'],
  ['MY', 'Malaysia', '+60'], ['MV', 'Maldives', '+960'], ['MU', 'Mauritius', '+230'], ['MX', 'Mexico', '+52'],
  ['NP', 'Nepal', '+977'], ['NL', 'Netherlands', '+31'], ['NZ', 'New Zealand', '+64'], ['NG', 'Nigeria', '+234'],
  ['NO', 'Norway', '+47'], ['OM', 'Oman', '+968'], ['PK', 'Pakistan', '+92'], ['PH', 'Philippines', '+63'],
  ['PL', 'Poland', '+48'], ['PT', 'Portugal', '+351'], ['QA', 'Qatar', '+974'], ['RU', 'Russia', '+7'],
  ['SA', 'Saudi Arabia', '+966'], ['SG', 'Singapore', '+65'], ['ZA', 'South Africa', '+27'], ['KR', 'South Korea', '+82'],
  ['ES', 'Spain', '+34'], ['LK', 'Sri Lanka', '+94'], ['SE', 'Sweden', '+46'], ['CH', 'Switzerland', '+41'],
  ['TW', 'Taiwan', '+886'], ['TH', 'Thailand', '+66'], ['TR', 'Turkey', '+90'], ['AE', 'United Arab Emirates', '+971'],
  ['GB', 'United Kingdom', '+44'], ['US', 'United States', '+1'], ['VN', 'Vietnam', '+84'],
];
export const DEFAULT_COUNTRY = 'IN';
const byIso = Object.fromEntries(COUNTRIES.map((c) => [c[0], c]));

/** Split "+91 98765 43210" into { iso: 'IN', local: '98765 43210' } (longest matching code wins; +1 → US). */
function split(value) {
  const v = String(value || '').trim();
  if (!v.startsWith('+')) return { iso: null, local: v };
  const digits = v.replace(/[^\d]/g, '');
  const hit = COUNTRIES.filter((c) => digits.startsWith(c[2].slice(1)))
    .sort((a, b) => b[2].length - a[2].length || (a[0] === 'US' ? -1 : 1))[0];
  return hit ? { iso: hit[0], local: v.replace(/^\+\s*/, '').slice(hit[2].length - 1).trim() } : { iso: null, local: v };
}

/**
 * Mobile number with a country-code picker (India +91 by default).
 * `value` / `onChange` use the full number, e.g. "+91 9876543210".
 * Typing or pasting a number that starts with "+" switches the country to match.
 */
export default function PhoneInput({ value, onChange, autoFocus, required = true, id }) {
  const [iso, setIso] = useState(() => split(value).iso || DEFAULT_COUNTRY);
  const code = byIso[iso][2];
  const v = String(value || '');
  const local = !v ? '' : v.startsWith(code + ' ') ? v.slice(code.length + 1) : split(v).local;

  const emit = (nextIso, nextLocal) => {
    const n = String(nextLocal).trim();
    onChange(n ? `${byIso[nextIso][2]} ${n}` : '');
  };
  const typed = (e) => {
    const t = e.target.value;
    if (t.trim().startsWith('+')) {                 // full international number typed or pasted
      const s = split(t);
      if (s.iso) { setIso(s.iso); return emit(s.iso, s.local); }
      return onChange(t);
    }
    emit(iso, t.replace(/^0+/, ''));                // drop a leading trunk 0 (e.g. 098765… in India)
  };

  return (
    <div className="phone-input">
      <label className="phone-cc" title="Country code">
        <span aria-hidden="true">{iso} {code}</span><ChevronDown size={14} aria-hidden="true" />
        <select aria-label="Country code" value={iso} onChange={(e) => { setIso(e.target.value); emit(e.target.value, local); }}>
          {COUNTRIES.map(([i, name, c]) => <option key={i} value={i}>{`${name} (${c})`}</option>)}
        </select>
      </label>
      <input id={id} className="input" type="tel" inputMode="tel" value={local} onChange={typed}
        placeholder={iso === 'IN' ? '98765 43210' : 'Mobile number'} autoComplete="tel-national" autoFocus={autoFocus} required={required} />
    </div>
  );
}
