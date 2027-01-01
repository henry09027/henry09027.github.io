// Pure helpers: time zones, formatting, escaping. No DOM, no state.
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const MIN = 6e4, HOUR = 36e5, DAY = 864e5;
export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

const dtf = new Map();
function parts(ts, tz) {
  let f = dtf.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    dtf.set(tz, f);
  }
  const o = {};
  for (const p of f.formatToParts(ts)) o[p.type] = +p.value;
  return o;
}
/** Minutes that `tz` is ahead of UTC at instant `ts`. */
export function tzOffset(ts, tz) {
  const p = parts(ts, tz);
  return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ts / 1000) * 1000) / MIN);
}
/** "2027-01-02" + "09:30" on the clock in `tz` -> UTC milliseconds. */
export function localToUtc(date, time, tz) {
  const [y, m, d] = date.split('-').map(Number), [h, n] = (time || '12:00').split(':').map(Number);
  const wall = Date.UTC(y, m - 1, d, h, n);
  let ts = wall - tzOffset(wall, tz) * MIN;
  return wall - tzOffset(ts, tz) * MIN;
}
const pad = n => String(n).padStart(2, '0');
export const localDate = (ts, tz) => { const p = parts(ts, tz); return `${p.year}-${pad(p.month)}-${pad(p.day)}`; };
export function clock(ts, tz, h12 = false) {
  if (ts == null) return '--:--';
  const p = parts(ts, tz);
  return h12 ? `${p.hour % 12 || 12}:${pad(p.minute)}${p.hour < 12 ? 'am' : 'pm'}` : `${pad(p.hour)}:${pad(p.minute)}`;
}
export const day = (ts, tz, o = { weekday: 'short', day: 'numeric', month: 'short' }) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, ...o }).format(ts);
export function dur(ms) {
  const m = Math.round(Math.abs(ms) / MIN);
  if (m >= 2880) return `${Math.round(m / 1440)} days`;
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${pad(m % 60)}m`;
}
export const median = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), i = s.length >> 1; return s.length % 2 ? s[i] : (s[i - 1] + s[i]) / 2; };
/** "00:12:30", "-00:03:00" or "1.02:00:00" -> minutes. */
export function spanMin(s) {
  const m = /^(-)?(?:(\d+)\.)?(\d+):(\d+)/.exec(s || '');
  return m ? (m[1] ? -1 : 1) * ((+m[2] || 0) * 1440 + +m[3] * 60 + +m[4]) : null;
}
export function parseCsv(t) {
  const R = []; let r = [], c = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const x = t[i];
    if (q) { if (x === '"') { if (t[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += x; }
    else if (x === '"') q = true;
    else if (x === ',') { r.push(c); c = ''; }
    else if (x === '\n') { r.push(c); R.push(r); r = []; c = ''; }
    else if (x !== '\r') c += x;
  }
  if (c || r.length) { r.push(c); R.push(r); }
  return R;
}
export const b64 = s => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const unb64 = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)));
