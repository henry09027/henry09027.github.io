// Everything lives in this browser. Nothing is sent anywhere except the lookups in api.js.
import { clean } from './model.js';
const K = 'windsock.v1';
export const blank = () => ({ flights: [], people: [], stars: [], set: { key: '', provider: 'rapid', unit: 'km', temp: 'C', h12: false, theme: 'auto', alerts: false, quiet: false, name: '' }, use: { m: '', n: 0 } });
export let S = blank(); export let saved = true;
const merge = d => {
  const b = blank(); if (!d || typeof d !== 'object') return b;
  const keep = (x, raw) => x && Object.assign(x, { inbound: raw.inbound || undefined, stats: raw.stats || undefined, loc: raw.loc || undefined, arch: !!raw.arch });
  const L = a => (Array.isArray(a) ? a : []).map(f => keep(clean(f), f)).filter(Boolean);
  const s = { ...b.set }; for (const k in s) if (typeof d.set?.[k] === typeof s[k]) s[k] = d.set[k];
  if (!['rapid', 'market'].includes(s.provider)) s.provider = 'rapid';
  return { flights: L(d.flights), people: (Array.isArray(d.people) ? d.people : []).map(p => ({ name: String(p?.name || 'Friend').slice(0, 40), flights: L(p?.flights) })), stars: (Array.isArray(d.stars) ? d.stars : []).filter(x => /^[A-Z]{3}$/.test(x)), set: s, use: { m: String(d.use?.m || ''), n: +d.use?.n || 0 } };
};
export function load() { try { S = merge(JSON.parse(localStorage.getItem(K) || 'null')); } catch { S = blank(); } }
export function save() { try { localStorage.setItem(K, JSON.stringify(S)); saved = true; } catch { saved = false; } }
export function restore(d) { const key = S.set.key; S = merge(d); S.set.key ||= key; save(); }
export function wipe() { S = blank(); save(); }
/** Backup without the data key, so the file is safe to pass around. */
export const backup = () => JSON.stringify({ ...S, set: { ...S.set, key: '' } }, null, 1);
