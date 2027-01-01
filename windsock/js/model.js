// Flight logic: phases, delays, predictions, connections, statistics, import and export.
import { MIN, HOUR, DAY, dur, uid, localToUtc, localDate, clock, parseCsv, median } from './util.js';

const rad = Math.PI / 180;
export function km(a, b) {
  if (!a || !b) return 0;
  const h = Math.sin((b.lat - a.lat) * rad / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lon - a.lon) * rad / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
export const estMinutes = d => Math.round(d / 840 * 60 + 35);

export const ref = { ap: new Map(), al: {}, icao: new Map(), alIcao: new Map() };
export function setReference(airports, airlines) {
  ref.ap.clear(); ref.icao.clear(); ref.alIcao.clear();
  for (const [iata, icao, name, city, cc, lat, lon, tz, size] of airports) {
    const a = { iata, icao, name, city: city || name, cc, lat, lon, tz, size };
    ref.ap.set(iata, a); if (icao) ref.icao.set(icao, a);
  }
  ref.al = airlines;
  for (const [k, v] of Object.entries(airlines)) if (!ref.alIcao.has(v[0])) ref.alIcao.set(v[0], k);
}
export const ap = c => ref.ap.get(c) || ref.icao.get(c) || null;
export const airlineName = c => ref.al[c]?.[1] || c || 'Unknown airline';
// Airports listed under their own town, findable by the city they serve.
const METRO = { tokyo: 'HND NRT', london: 'LHR LGW STN LTN LCY SEN', 'new york': 'JFK LGA EWR', paris: 'CDG ORY BVA', milan: 'MXP LIN BGY', rome: 'FCO CIA', taipei: 'TPE TSA', seoul: 'ICN GMP', osaka: 'KIX ITM UKB', washington: 'IAD DCA BWI', chicago: 'ORD MDW', shanghai: 'PVG SHA', beijing: 'PEK PKX', bangkok: 'BKK DMK', istanbul: 'IST SAW', stockholm: 'ARN BMA NYO', oslo: 'OSL TRF', brussels: 'BRU CRL', frankfurt: 'FRA HHN', 'san francisco': 'SFO OAK SJC', 'los angeles': 'LAX BUR LGB SNA ONT', 'sao paulo': 'GRU CGH VCP', 'kuala lumpur': 'KUL SZB', dubai: 'DXB DWC', moscow: 'SVO DME VKO', jakarta: 'CGK HLP', dallas: 'DFW DAL', houston: 'IAH HOU', miami: 'MIA FLL PBI', toronto: 'YYZ YTZ YHM' };
export function findAirports(q, n = 8) {
  q = q.trim().toLowerCase(); if (!q) return [];
  const metro = q.length > 2 ? Object.entries(METRO).filter(([k]) => k.startsWith(q)).flatMap(([, v]) => v.split(' ')) : [], out = [];
  for (const a of ref.ap.values()) {
    const s = a.iata.toLowerCase() === q || metro.includes(a.iata) ? 0 : a.city.toLowerCase().startsWith(q) ? 1 : a.name.toLowerCase().includes(q) || a.city.toLowerCase().includes(q) ? 2 : a.icao.toLowerCase() === q ? 1 : 9;
    if (s < 9) out.push([s * 10 - a.size * 4, a]);
  }
  return out.sort((x, y) => x[0] - y[0]).slice(0, n).map(x => x[1]);
}
/** "ba 0117", "BAW117" -> {al:'BA', num:'117', no:'BA117', cs:'BAW117'} */
export function parseNo(s) {
  s = String(s || '').toUpperCase().replace(/[\s-]+/g, '');
  let m = /^([A-Z]{3})(\d{1,4}[A-Z]?)$/.exec(s), al, n;
  if (m && ref.alIcao.has(m[1])) { al = ref.alIcao.get(m[1]); n = m[2]; }
  else { m = /^([A-Z][A-Z0-9]|[0-9][A-Z])(\d{1,4}[A-Z]?)$/.exec(s); if (!m) return null; al = m[1]; n = m[2]; }
  n = n.replace(/^0+(?=\d)/, '');
  return { al, num: n, no: al + n, cs: (ref.al[al]?.[0] || al) + n };
}

/* ---------- times ---------- */
export const depT = f => f.dep.rev ?? f.dep.sched;
export const arrT = f => f.arr.rev ?? f.arr.sched;
export const delay = m => m.rev == null || m.sched == null ? 0 : Math.round((m.rev - m.sched) / MIN);
export const offT = f => f.dep.run ?? depT(f) + 15 * MIN;
export const onT = f => f.arr.run ?? Math.max(arrT(f) - 8 * MIN, offT(f) + 10 * MIN);
const FIXED = { Canceled: 'cancelled', CanceledUncertain: 'cancelled', Diverted: 'diverted', Arrived: 'landed' };
/** cancelled | diverted | landed | air | taxi | boarding | scheduled */
export function phase(f, now = Date.now()) {
  if (FIXED[f.status]) return FIXED[f.status];
  if (f.arr.run && f.arr.run <= now) return 'landed';
  if (now >= arrT(f) + (f.source === 'api' && ['EnRoute', 'Approaching', 'Departed'].includes(f.status) ? 3 * HOUR : 0)) return 'landed';
  if (['EnRoute', 'Approaching'].includes(f.status)) return 'air';
  if (f.status === 'Departed') return now >= offT(f) ? 'air' : 'taxi';
  // An API flight that the airline has not marked as departed is still on the ground.
  const waiting = f.source === 'api' && ['Expected', 'CheckIn', 'Boarding', 'GateClosed', 'Delayed'].includes(f.status) && now - f.updated < 30 * MIN;
  if (!waiting && now >= offT(f)) return 'air';
  if (!waiting && now >= depT(f)) return 'taxi';
  if (f.status === 'Boarding' || f.status === 'GateClosed' || now >= depT(f) - 40 * MIN) return 'boarding';
  return 'scheduled';
}
export const progress = (f, now = Date.now()) => {
  const p = phase(f, now);
  return p === 'landed' ? 1 : p !== 'air' ? 0 : Math.min(.99, Math.max(.01, (now - offT(f)) / (onT(f) - offT(f))));
};
export function statusLine(f, now = Date.now()) {
  const p = phase(f, now), d = delay(f.dep), a = delay(f.arr);
  const late = m => m >= 5 ? `${dur(m * MIN)} late` : m <= -5 ? `${dur(m * MIN)} early` : 'on time';
  const known = f.source !== 'manual';
  switch (p) {
    case 'cancelled': return { t: 'Cancelled', c: 'bad' };
    case 'diverted': return { t: 'Diverted', c: 'bad' };
    case 'landed': return { t: known ? `Landed ${late(a)}` : 'Landed', c: a >= 15 ? 'warn' : 'ok' };
    case 'air': return { t: known ? `In the air, ${late(a)}` : 'In the air', c: a >= 15 ? 'warn' : 'ok' };
    case 'taxi': return { t: 'Left the gate', c: 'ok' };
    case 'boarding': return { t: f.status === 'GateClosed' ? 'Gate closed' : d >= 5 ? `Delayed ${dur(d * MIN)}` : 'Boarding soon', c: d >= 5 ? 'warn' : 'ok' };
    default: return d >= 5 ? { t: `Delayed ${dur(d * MIN)}`, c: d >= 45 ? 'bad' : 'warn' } : { t: known ? 'On time' : 'Scheduled', c: 'ok' };
  }
}
export function countdown(f, now = Date.now()) {
  const p = phase(f, now);
  if (p === 'scheduled' || p === 'boarding') return { k: 'Departs in', v: depT(f) > now ? dur(depT(f) - now) : 'moments' };
  if (p === 'taxi') return { k: 'Lands in', v: dur(onT(f) - now) };
  if (p === 'air') return { k: 'Lands in', v: onT(f) > now ? dur(onT(f) - now) : 'moments' };
  return { k: p === 'landed' ? 'Landed' : 'Was due', v: day2(f) };
}
const day2 = f => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: ap(f.arr.iata)?.tz || 'UTC' }).format(arrT(f));
export const distance = f => km(ap(f.dep.iata), ap(f.arr.iata));

/* ---------- delay reading ---------- */
/** Evidence-based outlook. Every line names what it rests on. */
export function outlook(f, x = {}, now = Date.now()) {
  const out = [], p = phase(f, now), d = delay(f.dep);
  let risk = 0;
  const inb = f.inbound;
  if (inb && !['landed', 'air', 'taxi', 'cancelled'].includes(p)) {
    const ready = inb.arr.at + 45 * MIN, slip = Math.round((ready - f.dep.sched) / MIN);
    if (inb.cancelled) { out.push({ c: 'bad', t: `The plane's previous flight, ${inb.no}, is cancelled, so a different aircraft may be needed.` }); risk = 3; }
    else if (slip > 10) { out.push({ c: 'bad', t: `Your plane is still coming from ${inb.from} on ${inb.no}. Allowing 45 minutes to turn it round, leaving about ${dur(slip * MIN)} late looks likely.` }); risk = 3; }
    else out.push({ c: 'ok', t: `Your plane ${inb.arr.at < now ? 'arrived' : 'is due'} from ${inb.from} on ${inb.no} with enough time to turn round.` });
  }
  for (const [k, where] of [['depDelay', f.dep.iata], ['arrDelay', f.arr.iata]]) {
    const i = x[k]; if (!i) continue;
    const s = k === 'depDelay' ? i.dep : i.arr;
    if (s?.index >= 2.5) { out.push({ c: 'warn', t: `${where} is running late today: ${k === 'depDelay' ? 'departures' : 'arrivals'} are ${Math.max(0, s.median)} minutes behind on average.` }); risk = Math.max(risk, 2); }
  }
  for (const [k, where] of [['depWx', f.dep.iata], ['arrWx', f.arr.iata]]) {
    const w = x[k]; if (!w || p === 'landed') continue;
    const bad = w.code >= 95 ? 'thunderstorms' : [71, 73, 75, 77, 85, 86].includes(w.code) ? 'snow' : [56, 57, 66, 67].includes(w.code) ? 'freezing rain' : [45, 48].includes(w.code) ? 'fog' : w.gust >= 70 ? `gusts of ${Math.round(w.gust)} km/h` : null;
    if (bad) { out.push({ c: 'warn', t: `The forecast shows ${bad} at ${where} around your flight time.` }); risk = Math.max(risk, 2); }
  }
  const s = f.stats;
  if (s?.n) { out.push({ c: s.late >= 40 ? 'warn' : 'ok', t: `${f.no} has left late on ${s.late}% of ${s.n} recent flights, with a typical delay of ${Math.max(0, s.median)} minutes.` }); if (s.late >= 40) risk = Math.max(risk, 1); }
  const head = p === 'cancelled' ? 'Cancelled' : ['landed', 'air', 'taxi'].includes(p) ? null : d >= 15 ? 'Delay confirmed' : risk >= 3 ? 'Delay likely' : risk === 2 ? 'Delay possible' : out.length ? 'No sign of delay' : null;
  return { head, c: d >= 15 || risk >= 3 ? 'bad' : risk >= 1 ? 'warn' : 'ok', items: out };
}

/** What changed between two readings of one flight. */
export function diff(a, b) {
  const L = [], n = b.no;
  const say = (t, big = true) => L.push({ t, big });
  if (a.status !== b.status && b.status) {
    const w = { Canceled: 'is cancelled', Diverted: 'has diverted', Boarding: 'is boarding', GateClosed: 'gate has closed', Departed: 'has left the gate', EnRoute: 'is in the air', Approaching: 'is approaching', Arrived: 'has landed' }[b.status];
    if (w) say(`${n} ${w}`);
  }
  for (const [k, v] of [['dep', 'Departure'], ['arr', 'Arrival']]) {
    for (const [g, l] of [['term', 'terminal'], ['gate', 'gate'], ['belt', 'baggage belt'], ['desk', 'check-in desk']])
      if (b[k][g] && a[k][g] !== b[k][g]) say(a[k][g] ? `${n} ${v.toLowerCase()} ${l} changed from ${a[k][g]} to ${b[k][g]}` : `${n} ${v.toLowerCase()} ${l}: ${b[k][g]}`, g !== 'desk');
    const o = a[k].rev ?? a[k].sched, t = b[k].rev ?? b[k].sched;
    if (Math.abs(t - o) >= 5 * MIN) say(`${n} ${v.toLowerCase()} now ${clock(t, ap(b[k].iata)?.tz || 'UTC')}, ${dur(t - o)} ${t > o ? 'later' : 'earlier'}`);
  }
  if (b.ac?.model && a.ac?.model && a.ac.model !== b.ac.model) say(`${n} aircraft changed to ${b.ac.model}`, false);
  return L;
}

/* ---------- connections ---------- */
export function connection(a, b) {
  if (!a || !b || a.arr.iata !== b.dep.iata) return null;
  const gap = Math.round((depT(b) - arrT(a)) / MIN);
  if (gap > 1440 || depT(b) < depT(a)) return null;
  const A = c => ap(c)?.cc, here = A(a.arr.iata), intl = A(a.dep.iata) !== here || A(b.arr.iata) !== here;
  const swap = a.arr.term && b.dep.term && a.arr.term !== b.dep.term;
  const need = (intl ? 75 : 45) + (swap ? 30 : 0);
  const steps = ['Leave the plane (about 10 min)'];
  if (A(a.dep.iata) !== here && here === A(b.arr.iata)) steps.push('Passport control, and usually customs');
  else if (intl) steps.push('Security or passport check, depending on the airport');
  if (swap) steps.push(`Move from terminal ${a.arr.term} to ${b.dep.term}`);
  steps.push(b.dep.gate ? `Gate ${b.dep.gate}, which often closes 15–20 min before departure` : 'Your gate, which often closes 15–20 min before departure');
  return { at: a.arr.iata, gap, need, steps, c: gap < need * .7 ? 'bad' : gap < need ? 'warn' : 'ok', t: gap < 0 ? 'Missed on current times' : gap < need * .7 ? 'Very tight' : gap < need ? 'Tight' : gap > 480 ? 'Long stopover' : 'Comfortable' };
}

/* ---------- logbook ---------- */
export function logbook(all, now = Date.now()) {
  const fl = all.filter(f => phase(f, now) === 'landed');
  const c = { ap: {}, al: {}, ac: {}, rt: {}, cc: {}, tail: {} }, add = (o, k) => { if (k) o[k] = (o[k] || 0) + 1; };
  let dist = 0, air = 0, late = 0, lost = 0; const ds = [], byMonth = Array(12).fill(0), byDay = Array(7).fill(0), taxi = [];
  for (const f of fl) {
    const d = distance(f); dist += d; air += Math.max(0, arrT(f) - depT(f)); ds.push([d, f]);
    for (const k of [f.dep.iata, f.arr.iata]) { add(c.ap, k); if (ap(k)) c.cc[ap(k).cc] = 1; }
    add(c.al, f.al); add(c.ac, f.ac?.model); add(c.tail, f.ac?.reg); add(c.rt, [f.dep.iata, f.arr.iata].sort().join('–'));
    const l = delay(f.arr); if (l >= 15) late++; if (l > 0) lost += l;
    const D = new Date(localDate(f.dep.sched, ap(f.dep.iata)?.tz || 'UTC')); byMonth[D.getUTCMonth()]++; byDay[(D.getUTCDay() + 6) % 7]++;
    if (f.dep.run && f.dep.rev && f.dep.run > f.dep.rev) taxi.push((f.dep.run - f.dep.rev) / MIN);
  }
  ds.sort((x, y) => x[0] - y[0]);
  const top = o => Object.entries(o).sort((x, y) => y[1] - x[1]);
  return { fl, n: fl.length, dist, air, late, lost, taxi: median(taxi), short: ds[0], long: ds.at(-1), airports: top(c.ap), airlines: top(c.al), aircraft: top(c.ac), tails: top(c.tail), routes: top(c.rt), countries: Object.keys(c.cc), byMonth, byDay };
}

/* ---------- cleaning untrusted records (share links, files) ---------- */
const S = (v, n = 40) => typeof v === 'string' || typeof v === 'number' ? String(v).slice(0, n) : undefined;
const N = v => Number.isFinite(v) ? v : undefined;
const U = v => typeof v === 'string' && /^https:\/\//.test(v) ? v.slice(0, 400) : undefined;
const mv = m => ({ iata: S(m?.iata, 4)?.toUpperCase(), sched: N(m?.sched), rev: N(m?.rev), run: N(m?.run), term: S(m?.term, 8), gate: S(m?.gate, 8), desk: S(m?.desk, 20), belt: S(m?.belt, 8) });
export function clean(f) {
  const p = parseNo(f?.no), dep = mv(f?.dep), arr = mv(f?.arr);
  if (!p || !ap(dep.iata) || !ap(arr.iata) || dep.sched == null || arr.sched == null) return null;
  dep.iata = ap(dep.iata).iata; arr.iata = ap(arr.iata).iata;
  return { id: S(f.id, 30)?.replace(/[^\w]/g, '') || uid(), no: p.no, al: p.al, cs: S(f.cs, 10) || p.cs, dep, arr, status: S(f.status, 20) || '', source: f.source === 'api' ? 'api' : f.source === 'sample' ? 'sample' : 'manual', updated: N(f.updated) || 0,
    ac: f.ac ? { model: S(f.ac.model, 60), reg: S(f.ac.reg, 12), hex: S(f.ac.hex, 8), img: U(f.ac.img), by: S(f.ac.by, 80), url: U(f.ac.url) } : null,
    seat: S(f.seat, 6), cabin: S(f.cabin, 20), pnr: S(f.pnr, 12), notes: S(f.notes, 2000),
    log: Array.isArray(f.log) ? f.log.slice(-40).map(l => ({ at: N(l?.at) || 0, t: S(l?.t, 200) || '' })) : [] };
}
export const same = (a, b) => a.no === b.no && a.dep.iata === b.dep.iata && Math.abs(a.dep.sched - b.dep.sched) < 12 * HOUR;
/** Share links leave out booking reference, seat, cabin and notes. */
export const shareable = f => { const { no, cs, dep, arr, status, source, updated } = f; return { no, cs, dep, arr, status, source, updated }; };

/* ---------- files ---------- */
export function fromCsv(text) {
  const R = parseCsv(text.replace(/^\uFEFF/, '')), H = (R.shift() || []).map(h => h.trim().toLowerCase());
  const col = (...k) => { for (const x of k) { const i = H.indexOf(x); if (i >= 0) return i; } return -1; };
  const I = { date: col('date', 'flight date', 'departure date'), al: col('airline'), no: col('flight', 'flight number', 'flight no', 'number'), from: col('from', 'origin', 'departure airport'), to: col('to', 'destination', 'arrival airport'),
    ds: col('gate departure (scheduled)', 'scheduled departure', 'dep time', 'departure time'), da: col('gate departure (actual)', 'actual departure'), off: col('take off (actual)'), on: col('landing (actual)'),
    as: col('gate arrival (scheduled)', 'scheduled arrival', 'arr time', 'arrival time'), aa: col('gate arrival (actual)', 'actual arrival'), dt: col('dep terminal'), dg: col('dep gate'), at: col('arr terminal'), ag: col('arr gate'),
    cx: col('canceled', 'cancelled'), type: col('aircraft type name', 'aircraft', 'plane'), tail: col('tail number', 'registration'), pnr: col('pnr', 'booking reference'), seat: col('seat', 'seat number'), cabin: col('cabin class', 'cabin', 'class'), notes: col('notes', 'note') };
  const out = [], bad = [];
  R.forEach((r, n) => {
    if (r.length < 2) return;
    const g = k => I[k] >= 0 ? (r[I[k]] || '').trim() : '';
    const A = ap(g('from').slice(0, 4).toUpperCase().trim()), B = ap(g('to').slice(0, 4).toUpperCase().trim());
    const p = parseNo(g('no')) || parseNo(g('al') + g('no')), date = /^(\d{4}-\d\d-\d\d)/.exec(g('date'))?.[1];
    if (!A || !B || !p || !date) { bad.push(n + 2); return; }
    const T = (v, tz, base) => { const m = /(?:(\d{4}-\d\d-\d\d)[T ])?(\d{1,2}:\d\d)/.exec(v); return m ? localToUtc(m[1] || base, m[2], tz) : undefined; };
    const dep = { iata: A.iata, sched: T(g('ds'), A.tz, date) ?? localToUtc(date, '12:00', A.tz), rev: T(g('da'), A.tz, date), run: T(g('off'), A.tz, date), term: g('dt') || undefined, gate: g('dg') || undefined };
    let as = T(g('as'), B.tz, date) ?? dep.sched + estMinutes(km(A, B)) * MIN;
    while (as <= dep.sched) as += DAY;
    const arr = { iata: B.iata, sched: as, rev: T(g('aa'), B.tz, date), run: T(g('on'), B.tz, date), term: g('at') || undefined, gate: g('ag') || undefined };
    const f = clean({ no: p.no, dep, arr, status: /^(true|yes|1)$/i.test(g('cx')) ? 'Canceled' : '', source: dep.rev ? 'api' : 'manual', ac: g('type') || g('tail') ? { model: g('type'), reg: g('tail') } : null, seat: g('seat'), cabin: g('cabin'), pnr: g('pnr'), notes: g('notes') });
    if (f) out.push(f); else bad.push(n + 2);
  });
  return { flights: out, bad };
}
/** Finds flight numbers in calendar events. Airports come from "LHR-JFK" or "LHR to JFK" in the event text. */
export function fromIcs(text) {
  const out = []; let bad = 0;
  for (const ev of text.replace(/\r?\n[ \t]/g, '').split('BEGIN:VEVENT').slice(1)) {
    const g = k => new RegExp(`^${k}[^:\\n]*:(.*)$`, 'm').exec(ev)?.[1].trim() || '';
    const body = `${g('SUMMARY')} ${g('LOCATION')} ${g('DESCRIPTION')}`.replace(/\\[nN,;]/g, ' ');
    let no = null;
    for (const m of body.toUpperCase().matchAll(/\b([A-Z]{2}|[A-Z]\d|\d[A-Z])\s?(\d{1,4})\b/g)) if (ref.al[m[1]]) { no = m[1] + m[2]; break; }
    if (!no) continue;
    const codes = [...body.matchAll(/\b[A-Z]{3}\b/g)].map(m => m[0]).filter(c => ref.ap.has(c));
    const [A, B] = [ap(codes[0]), ap(codes.find(c => c !== codes[0]))];
    const t = (k, tz) => { const m = new RegExp(`^${k}(?:;TZID=([^:;\\n]+))?[^:\\n]*:(\\d{4})(\\d\\d)(\\d\\d)(?:T(\\d\\d)(\\d\\d)\\d\\d(Z)?)?`, 'm').exec(ev); if (!m) return; const d = `${m[2]}-${m[3]}-${m[4]}`, h = m[5] ? `${m[5]}:${m[6]}` : '12:00'; try { return localToUtc(d, h, m[7] ? 'UTC' : m[1] || tz); } catch { return localToUtc(d, h, tz); } };
    if (!A || !B) { bad++; continue; }
    const s = t('DTSTART', A.tz); let e = t('DTEND', B.tz); if (!(e > s) || e - s > 20 * HOUR) e = s + estMinutes(km(A, B)) * MIN;
    const f = clean({ no, dep: { iata: A.iata, sched: s }, arr: { iata: B.iata, sched: e } }); if (f) out.push(f); else bad++;
  }
  return { flights: out, bad };
}
const q = v => { v = String(v ?? ''); if (/^[=+\-@\t]/.test(v)) v = "'" + v; return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
export function toCsv(fl) {
  const L = (t, c) => t == null ? '' : `${localDate(t, ap(c).tz)}T${clock(t, ap(c).tz)}`;
  const H = ['Date', 'Airline', 'Flight', 'From', 'To', 'Dep Terminal', 'Dep Gate', 'Arr Terminal', 'Arr Gate', 'Canceled', 'Gate Departure (Scheduled)', 'Gate Departure (Actual)', 'Take off (Actual)', 'Landing (Actual)', 'Gate Arrival (Scheduled)', 'Gate Arrival (Actual)', 'Aircraft Type Name', 'Tail Number', 'PNR', 'Seat', 'Cabin Class', 'Notes'];
  return [H, ...fl.map(f => [localDate(f.dep.sched, ap(f.dep.iata).tz), airlineName(f.al), f.no, f.dep.iata, f.arr.iata, f.dep.term, f.dep.gate, f.arr.term, f.arr.gate, phase(f) === 'cancelled', L(f.dep.sched, f.dep.iata), L(f.dep.rev, f.dep.iata), L(f.dep.run, f.dep.iata), L(f.arr.run, f.arr.iata), L(f.arr.sched, f.arr.iata), L(f.arr.rev, f.arr.iata), f.ac?.model, f.ac?.reg, f.pnr, f.seat, f.cabin, f.notes])].map(r => r.map(q).join(',')).join('\r\n');
}
export function toIcs(fl) {
  const z = t => new Date(t).toISOString().replace(/[-:]|\.\d{3}/g, ''), e = s => String(s || '').replace(/([\\;,])/g, '\\$1').replace(/\n/g, '\\n');
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Windsock//EN', ...fl.flatMap(f => ['BEGIN:VEVENT', `UID:${f.id}@windsock`, `DTSTAMP:${z(Date.now())}`, `DTSTART:${z(depT(f))}`, `DTEND:${z(arrT(f))}`, `SUMMARY:${e(`${f.no} ${f.dep.iata}-${f.arr.iata}`)}`, `LOCATION:${e(ap(f.dep.iata).name)}`, `DESCRIPTION:${e([airlineName(f.al), f.dep.term && `Terminal ${f.dep.term}`, f.dep.gate && `Gate ${f.dep.gate}`, f.seat && `Seat ${f.seat}`].filter(Boolean).join(', '))}`, 'END:VEVENT']), 'END:VCALENDAR'].join('\r\n');
}
