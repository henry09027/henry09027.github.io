// Network calls. Schedules come from AeroDataBox with the user's own key.
// Weather, routes and live positions come from open services with no key.
import { ap, parseNo, ref } from './model.js';
import { MIN, HOUR, DAY, spanMin, localDate, uid } from './util.js';

export const PROVIDERS = {
  rapid: { name: 'RapidAPI', base: 'https://aerodatabox.p.rapidapi.com', head: k => ({ 'X-RapidAPI-Key': k, 'X-RapidAPI-Host': 'aerodatabox.p.rapidapi.com' }), url: 'https://rapidapi.com/aedbx-aedbx/api/aerodatabox' },
  market: { name: 'API.Market', base: 'https://prod.api.market/api/v1/aedbx/aerodatabox', head: k => ({ 'x-api-market-key': k }), url: 'https://api.market/store/aedbx/aerodatabox' }
};
export const cfg = { key: '', provider: 'rapid', onCall() {} };
export class ApiError extends Error { constructor(m, code) { super(m); this.code = code; } }

const cache = new Map();
async function memo(k, ttl, fn) {
  const c = cache.get(k); if (c && Date.now() - c.at < ttl) return c.v;
  const v = fn(); cache.set(k, { at: Date.now(), v });
  try { return await v; } catch (e) { cache.delete(k); throw e; }
}
async function get(url, headers, ms = 15000) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), ms);
  try { return await fetch(url, { headers, signal: c.signal }); }
  catch { throw new ApiError(navigator.onLine === false ? 'You are offline. Showing the last saved details.' : 'The data service could not be reached. Try again in a minute.', 'net'); }
  finally { clearTimeout(t); }
}
let chain = Promise.resolve();
/** Calls run one at a time, about one a second, because free plans allow little more. */
function adb(path, units = 2) {
  if (!cfg.key) return Promise.reject(new ApiError('Add a flight data key in Settings to look this up.', 'key'));
  const run = chain.then(async () => {
    const p = PROVIDERS[cfg.provider]; cfg.onCall(units);
    const r = await get(p.base + path, p.head(cfg.key));
    await new Promise(z => setTimeout(z, 1100));
    if (r.status === 204 || r.status === 404) return null;
    if (r.status === 401 || r.status === 403) throw new ApiError('The flight data key was refused. Check the key and the provider in Settings.', 'key');
    if (r.status === 429) throw new ApiError('Your flight data plan has hit its limit for now.', 'limit');
    if (r.status === 400) throw new ApiError('The data service does not cover that flight or date.', 'bad');
    if (!r.ok) throw new ApiError(`The data service returned an error (${r.status}).`, 'srv');
    return r.json();
  });
  chain = run.catch(() => {}); return run;
}

const ts = t => { const s = t?.utc; if (!s) return undefined; const v = Date.parse(s.replace(' ', 'T')); return Number.isFinite(v) ? v : undefined; };
const mv = m => ({ iata: m?.airport?.iata || ref.icao.get(m?.airport?.icao)?.iata, sched: ts(m?.scheduledTime), rev: ts(m?.revisedTime) ?? ts(m?.predictedTime), run: ts(m?.runwayTime), term: m?.terminal, gate: m?.gate, desk: m?.checkInDesk, belt: m?.baggageBelt });
export function fromAdb(r) {
  const p = parseNo(r?.number); if (!p) return null;
  const dep = mv(r.departure), arr = mv(r.arrival);
  if (!ap(dep.iata) || !ap(arr.iata)) return null;
  dep.sched ??= dep.rev ?? dep.run; arr.sched ??= arr.rev ?? arr.run;
  if (dep.sched == null || arr.sched == null) return null;
  const a = r.aircraft, im = a?.image, l = r.location;
  return { id: uid(), no: p.no, al: r.airline?.iata || p.al, cs: r.callSign || p.cs, dep, arr, status: r.status || '', source: 'api', updated: Date.now(), log: [],
    ac: a ? { model: a.model, reg: a.reg, hex: a.modeS, img: /^https:/.test(im?.url) ? im.url : undefined, by: im?.author, url: /^https:/.test(im?.webUrl) ? im.webUrl : undefined } : null,
    loc: l?.lat != null ? { lat: l.lat, lon: l.lon, alt: l.pressureAltitude?.feet ?? l.altitude?.feet, gs: l.groundSpeed?.kt, trk: l.trueTrack?.deg, at: Date.parse((l.reportedAtUtc || '').replace(' ', 'T')) || Date.now() } : null };
}
export async function byNumber(no, date) {
  const r = await adb(`/flights/number/${encodeURIComponent(no)}/${date}?withAircraftImage=true&withLocation=true&dateLocalRole=Departure`);
  return (Array.isArray(r) ? r : []).filter(x => x.codeshareStatus !== 'IsCodeshared' || r.length === 1).map(fromAdb).filter(Boolean);
}
/** The flight this aircraft operates just before `f`. */
export async function inbound(f) {
  if (!f.ac?.reg) return null;
  const tz = ap(f.dep.iata).tz, days = [...new Set([localDate(f.dep.sched, tz), localDate(f.dep.sched - 12 * HOUR, tz)])];
  for (const d of days) {
    const r = await adb(`/flights/reg/${encodeURIComponent(f.ac.reg)}/${d}?dateLocalRole=Both`);
    const c = (Array.isArray(r) ? r : []).map(fromAdb).filter(x => x && x.arr.iata === f.dep.iata && x.dep.sched < f.dep.sched && x.no !== f.no).sort((a, b) => b.arr.sched - a.arr.sched)[0];
    if (c) return { no: c.no, cs: c.cs, from: c.dep.iata, cancelled: c.status === 'Canceled', dep: { at: c.dep.run ?? c.dep.rev ?? c.dep.sched }, arr: { at: c.arr.run ?? c.arr.rev ?? c.arr.sched, sched: c.arr.sched }, loc: c.loc, at: Date.now() };
  }
  return null;
}
export async function delayStats(no, iata) {
  const r = await adb(`/flights/${encodeURIComponent(no)}/delays`, 6), icao = ap(iata)?.icao;
  const L = (r?.origins || []).filter(o => !o.airportIcao || o.airportIcao === icao); if (!L.length) return { n: 0 };
  const o = L.sort((a, b) => (b.numConsideredFlights || 0) - (a.numConsideredFlights || 0))[0];
  const late = (o.numFlightsDelayedInBrackets || o.delayPercentages || []).reduce?.((s, b) => s + ((spanMin(b.delayedFrom) ?? -1) >= 15 ? b.percentage || 0 : 0), 0);
  return { n: o.numConsideredFlights || 0, median: spanMin(o.medianDelay) ?? 0, late: Math.round(late || 0), at: Date.now() };
}
const side = s => s && { index: s.delayIndex ?? 0, median: spanMin(s.medianDelay) ?? 0, n: s.numTotal ?? 0, cx: s.numCancelled ?? 0 };
const dly = r => r && { icao: r.airportIcao, dep: side(r.departuresDelayInformation), arr: side(r.arrivalsDelayInformation) };
export const airportDelay = iata => memo('d' + iata, 20 * MIN, async () => dly(await adb(`/airports/iata/${iata}/delays`, 6)));
export const allDelays = () => memo('dall', 20 * MIN, async () => { const r = await adb('/airports/delays', 6); return (Array.isArray(r) ? r : []).map(dly).filter(d => ref.icao.has(d.icao)); });
export const board = (iata, from, to) => memo(`b${iata}${from}`, 4 * MIN, async () => {
  const r = await adb(`/flights/airports/iata/${iata}/${from}/${to}?direction=Both&withLeg=true&withCancelled=true&withCodeshared=false&withCargo=false&withPrivate=false&withLocation=false`);
  const row = other => x => { const d = x.departure || (other === 'arr' ? x.movement : null), a = x.arrival || (other === 'dep' ? x.movement : null), me = mv(other === 'arr' ? d : a), ot = mv(other === 'arr' ? a : d); return { no: x.number, al: x.airline?.name, status: x.status, other: ot.iata || '', otherName: (other === 'arr' ? a : d)?.airport?.name || '', at: me, model: x.aircraft?.model }; };
  const s = (a, b) => (a.at.sched || 0) - (b.at.sched || 0);
  return { dep: (r?.departures || []).map(row('arr')).sort(s), arr: (r?.arrivals || []).map(row('dep')).sort(s) };
});
/** Flights from A to B on a local date (two half-day boards). */
export async function byRoute(a, b, date) {
  const A = await board(a, `${date}T00:00`, `${date}T11:59`), B = await board(a, `${date}T12:00`, `${date}T23:59`);
  return [...A.dep, ...B.dep].filter(x => x.other === b);
}

/* ---------- open services ---------- */
export const WX = c => c === 0 ? 'Clear' : c <= 2 ? 'Partly cloudy' : c === 3 ? 'Overcast' : c <= 48 ? 'Fog' : c <= 57 ? 'Drizzle' : c <= 67 ? 'Rain' : c <= 77 ? 'Snow' : c <= 82 ? 'Showers' : c <= 86 ? 'Snow showers' : 'Thunderstorms';
/** Hourly forecast at an airport at instant `at`. Null outside the forecast window. */
export async function weather(iata, at = Date.now()) {
  const a = ap(iata); if (!a || at > Date.now() + 15 * DAY || at < Date.now() - DAY) return null;
  const r = await memo('w' + iata, 30 * MIN, async () => { const x = await get(`https://api.open-meteo.com/v1/forecast?latitude=${a.lat}&longitude=${a.lon}&hourly=temperature_2m,weather_code,wind_speed_10m,wind_gusts_10m,wind_direction_10m,visibility,precipitation_probability&timeformat=unixtime&timezone=UTC&past_days=1&forecast_days=16`); if (!x.ok) throw new ApiError('No forecast', 'wx'); return x.json(); });
  const h = r.hourly, i = h.time.findIndex(t => t * 1000 > at - 30 * MIN); if (i < 0) return null;
  return { temp: h.temperature_2m[i], code: h.weather_code[i], wind: h.wind_speed_10m[i], gust: h.wind_gusts_10m[i], dir: h.wind_direction_10m[i], vis: h.visibility[i], rain: h.precipitation_probability[i] };
}
const adsbdb = p => memo('a' + p, DAY, async () => { const r = await get('https://api.adsbdb.com/v1/' + p); return r.ok ? (await r.json()).response : null; });
/** Usual route for a flight number: no times, no key needed. */
export async function usualRoute(no) {
  const p = parseNo(no); if (!p) return null;
  for (const c of new Set([p.no, p.cs])) { const r = (await adsbdb('callsign/' + c))?.flightroute; if (ap(r?.origin?.iata_code) && ap(r?.destination?.iata_code)) return { from: r.origin.iata_code, to: r.destination.iata_code, cs: r.callsign_icao || p.cs }; }
  return null;
}
export async function photo(reg) { const a = (await adsbdb('aircraft/' + encodeURIComponent(reg)))?.aircraft; return a ? { img: a.url_photo || undefined, model: `${a.manufacturer} ${a.type}`, hex: a.mode_s } : null; }
const LIVE = ['https://api.airplanes.live/v2', 'https://api.adsb.lol/v2'];
/** Last transmitted position, by aircraft address when known, else by callsign. */
export async function position(f) {
  const q = f.ac?.hex ? `/hex/${f.ac.hex.toLowerCase()}` : `/callsign/${f.cs}`;
  for (const b of LIVE) try {
    const r = await get(b + q, undefined, 8000); if (!r.ok) continue;
    const a = (await r.json()).ac?.find(x => x.lat != null); if (!a) continue;
    return { lat: a.lat, lon: a.lon, alt: a.alt_baro === 'ground' ? 0 : a.alt_baro, gs: a.gs, trk: a.track, at: Date.now() - (a.seen_pos || 0) * 1000, reg: a.r, type: a.desc || a.t, hex: a.hex };
  } catch { /* try the next feed */ }
  return null;
}
