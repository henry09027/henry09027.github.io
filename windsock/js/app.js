import { S, load, save, saved, restore, wipe, backup } from './store.js';
import * as M from './model.js';
import * as A from './api.js';
import * as V from './views.js';
import { Globe, between, bearing } from './map.js';
import { MIN, HOUR, DAY, uid, esc, localToUtc, localDate, clock, b64, unb64 } from './util.js';

const $ = (s, r = document) => r.querySelector(s), view = $('#view'), dlg = $('#dlg'), now = () => Date.now();
const ui = { year: 'all', heat: false, dir: 'dep', busy: new Set(), all: null }, X = {}, AX = {};
let globe, found = [], pending = null;
const LL = c => { const a = M.ap(c); return a && [a.lon, a.lat]; };
const route = () => location.hash.replace(/^#\/?/, '').split('/');

/* ---------- basics ---------- */
let tt; function toast(t) { const e = $('#toast'); e.textContent = t; e.hidden = false; clearTimeout(tt); tt = setTimeout(() => e.hidden = true, 4500); }
function commit() { save(); if (!saved) toast('This browser would not save your changes. Save a backup.'); render(); }
function open(html) { dlg.innerHTML = html; if (!dlg.open) dlg.showModal(); fillList(); }
const close = () => dlg.close();
function fillList() { const d = $('#apl', dlg); if (d) d.innerHTML = [...M.ref.ap.values()].filter(a => a.size > 0).map(a => `<option value="${a.iata}">${esc(a.city)}, ${esc(a.name)}</option>`).join(''); }
function download(name, text, type) { const a = document.createElement('a'); a.href = text instanceof Blob ? URL.createObjectURL(text) : URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2e4); }
function theme() { const t = S.set.theme, d = t === 'dark' || (t === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches); document.documentElement.dataset.theme = d ? 'dark' : 'light'; $('meta[name=theme-color]').content = d ? '#0c1922' : '#eaf2f5'; globe?.draw(); }
function syncCfg() { A.cfg.key = S.set.key; A.cfg.provider = S.set.provider; }
A.cfg.onCall = n => { const m = new Date().toISOString().slice(0, 7); if (S.use.m !== m) S.use = { m, n: 0 }; S.use.n += n; save(); };
/** The flight on screen: mine, or one shared by someone. */
function current() { const [p, a, b] = route(); return p === 'flight' ? { f: S.flights.find(f => f.id === a), mine: true } : p === 'friend' ? { f: S.people[a]?.flights.find(f => f.id === b), mine: false } : {}; }
const everyone = () => [...S.flights, ...S.people.flatMap(p => p.flights)];

/* ---------- screen ---------- */
let lastRoute = null;
function render() {
  const r = route(), [p, a, b] = r, fresh = lastRoute !== location.hash; let h, nomap = false;
  if (p === 'people') h = V.people();
  else if (p === 'flight' || p === 'friend') { const { f, mine } = current(); h = f ? V.flight(f, X[f.id] ||= {}, mine, ui.busy.has(f.id)) : '<p>That flight is no longer here.</p><a href="#/flights">Your flights</a>'; }
  else if (p === 'connect') h = V.connect(S.flights.find(f => f.id === a), S.flights.find(f => f.id === b));
  else if (p === 'log') h = V.log(ui.year, ui.heat);
  else if (p === 'airports') h = V.airports({ all: ui.all, err: ui.allErr });
  else if (p === 'airport' && M.ap(a)) h = V.airport(M.ap(a), AX[a] ||= {}, ui.dir);
  else if (p === 'settings') { h = V.settings(); nomap = true; }
  else h = V.flights();
  view.innerHTML = h; document.body.classList.toggle('nomap', nomap);
  const tab = { flight: 'flights', connect: 'flights', friend: 'people', airport: 'airports', '': 'flights' }[p] || p;
  document.querySelectorAll('nav a').forEach(n => n.hash === '#/' + tab ? n.setAttribute('aria-current', 'page') : n.removeAttribute('aria-current'));
  if (fresh) { scrollTo(0, 0); lastRoute = location.hash; if (p) view.focus({ preventScroll: true }); enter(p, a); }
  drawMap(fresh);
}
const routeOf = (f, o = {}) => ({ a: LL(f.dep.iata), b: LL(f.arr.iata), ...o });
const dot = (c, o = {}) => ({ at: LL(c), label: c, href: '#/airport/' + c, ...o });
function plane(f, href) {
  const t = now(), p = M.phase(f, t), L = X[f.id]?.pos || f.loc;
  if (L && t - L.at < 15 * MIN && ['air', 'taxi', 'boarding'].includes(p) && f.source !== 'sample') return { at: [L.lon, L.lat], trk: L.trk ?? 0, href };
  if (p !== 'air') return null; const a = LL(f.dep.iata), b = LL(f.arr.iata), at = between(a, b, M.progress(f, t)); return { at, trk: bearing(at, b), href };
}
function drawMap(refit) {
  if (!globe) return; const [p, a] = route(); let routes = [], points = [], planes = [], fit = null;
  const many = (L, pre, color) => { for (const f of L) { routes.push(routeOf(f, { color, dash: M.phase(f) === 'scheduled' })); for (const c of [f.dep.iata, f.arr.iata]) if (!points.some(x => x.label === c)) points.push(dot(c)); const q = plane(f, pre + f.id); if (q) planes.push({ ...q, color }); } };
  if (p === 'flight' || p === 'friend') { const { f } = current(); if (f) { routes = [routeOf(f)]; points = [dot(f.dep.iata), dot(f.arr.iata)]; if (f.inbound && M.phase(f) !== 'landed' && M.ap(f.inbound.from)) { routes.push({ a: LL(f.inbound.from), b: LL(f.dep.iata), color: '--ring', dash: true, width: 1.5 }); points.push(dot(f.inbound.from)); } const q = plane(f); if (q) planes = [q]; fit = [LL(f.dep.iata), LL(f.arr.iata)]; } }
  else if (p === 'log') { const L = M.logbook(S.flights.filter(f => ui.year === 'all' || localDate(f.dep.sched, M.ap(f.dep.iata).tz).startsWith(ui.year))), m = L.routes[0]?.[1] || 1; routes = L.routes.map(([k, n]) => { const [x, y] = k.split('–'); return { a: LL(x), b: LL(y), width: ui.heat ? 1 + 5 * n / m : 1.5, alpha: ui.heat ? .35 + .65 * n / m : .8 }; }); points = L.airports.map(([c, n], i) => dot(c, { r: ui.heat ? 3 + 6 * n / L.airports[0][1] : 3.5, label: i < 12 ? c : '' })); fit = points.map(x => x.at); }
  else if (p === 'airports' && ui.all) { points = ui.all.map(d => { const c = M.ap(d.icao), s = Math.max(d.dep?.index || 0, d.arr?.index || 0), k = s >= 3.5 ? '--bad' : s >= 2 ? '--warn' : '--ok'; return dot(c.iata, { label: s >= 2 ? c.iata : '', r: 3 + s * 1.5, fill: k, color: k, alpha: .6 }); }); }
  else if (p === 'airport' && M.ap(a)) { points = [dot(a, { r: 6 })]; fit = [LL(a)]; }
  else if (p === 'people') { S.people.forEach((x, i) => many(V.upcoming(x.flights), `#/friend/${i}/`, '--ring')); many(V.upcoming(S.flights), '#/flight/'); fit = points.map(x => x.at); }
  else { many(V.upcoming(S.flights), '#/flight/'); fit = points.map(x => x.at); }
  globe.set({ routes, points, planes }, refit && fit?.length ? fit : null);
  if (refit && p === 'airport' && fit) globe.fly([-fit[0][0], -fit[0][1], 0], 5);
}
/** Things a screen looks up when it opens. Only free services, apart from a due status check. */
async function enter(p, a) {
  if (p === 'flight' || p === 'friend') { const { f } = current(); if (f) { extras(f); if (due(f)) refresh(f); } }
  if (p === 'airport' && M.ap(a) && !AX[a]?.wx) { const x = AX[a] ||= {}; try { x.wx = await A.weather(a); x.wxErr = !x.wx; } catch { x.wxErr = true; } if (route()[1] === a) render(); }
}
async function extras(f) {
  const x = X[f.id] ||= {}, t = now(), jobs = [];
  if (M.arrT(f) > t - 3 * HOUR) for (const [k, c, at] of [['depWx', f.dep.iata, M.depT(f)], ['arrWx', f.arr.iata, M.arrT(f)]]) if (!x[k]) jobs.push(A.weather(c, at).then(w => x[k] = w).catch(() => {}));
  if (f.source !== 'sample') {
    if (f.ac?.reg && !f.ac.img && !x.ph) { x.ph = 1; jobs.push(A.photo(f.ac.reg).then(r => { if (r) { f.ac.img = r.img; f.ac.model ||= r.model; f.ac.hex ||= r.hex; if (r.img) { f.ac.by = 'airport-data.com'; f.ac.url = undefined; } save(); } }).catch(() => {})); }
    if (['air', 'taxi'].includes(M.phase(f)) && (!x.pos || t - x.pos.at > MIN)) jobs.push(A.position(f).then(q => { if (!q) return; x.pos = q; if (!f.ac?.reg && q.reg) { f.ac = { ...f.ac, reg: q.reg, model: f.ac?.model || q.type, hex: q.hex }; save(); } }));
  }
  if (jobs.length) { await Promise.all(jobs); quietRender(); }
}
/** Re-draw without disturbing someone who is typing. */
function quietRender() { if (!/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) || dlg.open) { const y = scrollY, act = document.activeElement?.dataset?.act; render(); scrollTo(0, y); if (act && !dlg.open) $(`[data-act="${act}"]`, view)?.focus({ preventScroll: true }); } else drawMap(); }

/* ---------- live updates ---------- */
/** How long a reading stays fresh: short near departure and landing, long otherwise, to spare the data plan. */
function ttl(f) { const t = now(), d = M.depT(f) - t, p = M.phase(f); if (['air', 'taxi', 'boarding'].includes(p)) return 10 * MIN; if (d < 3 * HOUR) return 10 * MIN; if (d < DAY) return HOUR; return 12 * HOUR; }
function due(f) { const t = now(); if (!S.set.key || f.source === 'sample' || ui.busy.has(f.id) || t - (X[f.id]?.tried || 0) < 5 * MIN) return false; if (M.depT(f) - t > 7 * DAY) return false; if (M.arrT(f) < t - 2 * HOUR && (f.status === 'Arrived' || f.updated > M.arrT(f) + HOUR || M.arrT(f) < t - DAY)) return false; return t - f.updated > ttl(f); }
async function refresh(f, loud) {
  const x = X[f.id] ||= {}; if (ui.busy.has(f.id)) return; x.tried = now(); x.err = '';
  if (f.source === 'sample') return loud && toast('Sample flights don’t update.');
  if (!S.set.key) { x.pos = null; await extras(f); return loud && toast('Add a flight data key in Settings for live times.'); }
  ui.busy.add(f.id); quietRender();
  try {
    const L = await A.byNumber(f.no, localDate(f.dep.sched, M.ap(f.dep.iata).tz)), n = L.find(y => y.dep.iata === f.dep.iata && Math.abs(y.dep.sched - f.dep.sched) < 12 * HOUR);
    if (n) {
      const ch = f.source === 'api' ? M.diff(f, n) : []; f.log = [...(f.log || []), ...ch.map(c => ({ at: now(), t: c.t }))].slice(-40);
      const ac = n.ac ? { ...(f.ac?.reg === n.ac.reg ? f.ac : {}), ...Object.fromEntries(Object.entries(n.ac).filter(e => e[1])) } : f.ac;
      Object.assign(f, { dep: n.dep, arr: n.arr, status: n.status, cs: n.cs, al: n.al, ac, loc: n.loc, source: 'api', updated: now() });
      ch.filter(c => c.big || !S.set.quiet).forEach(c => notify(c.t, f)); if (loud) toast(ch.length ? ch.at(-1).t : 'Up to date. Nothing has changed.');
      const d = M.depT(f) - now(); if (f.ac?.reg && d > 0 && d < 25 * HOUR && now() - (f.inbound?.at || x.inbAt || 0) > 45 * MIN) { x.inbAt = now(); f.inbound = await A.inbound(f) || f.inbound; }
    } else x.err = 'The data service has no record of this flight on that date yet.';
  } catch (e) { x.err = e.message; }
  ui.busy.delete(f.id); save(); quietRender(); extras(f);
}
async function notify(t, f) {
  if (!S.set.alerts || !('Notification' in window) || Notification.permission !== 'granted') return toast(t);
  const i = S.people.findIndex(p => p.flights.includes(f)), url = location.pathname + (i < 0 ? `#/flight/${f.id}` : `#/friend/${i}/${f.id}`), reg = await navigator.serviceWorker?.getRegistration();
  try { reg ? reg.showNotification(t, { body: `${f.dep.iata} to ${f.arr.iata}`, tag: f.id + t, icon: 'icons/icon-192.png', data: url }) : new Notification(t); } catch { toast(t); }
}
async function tick() { if (document.hidden) return; if (!dlg.open) quietRender(); for (const f of everyone()) if (due(f)) await refresh(f); const { f } = current(); if (f) extras(f); }

/* ---------- adding ---------- */
function addFlight(f) { const L = S.flights, i = L.findIndex(x => M.same(x, f)); if (i >= 0) { const { seat, cabin, pnr, notes, id, log } = L[i]; L[i] = { ...L[i], ...f, id, log, seat: f.seat || seat, cabin: f.cabin || cabin, pnr: f.pnr || pnr, notes: f.notes || notes }; return L[i]; } L.push(f); return f; }
const showFound = (h, err) => { const e = $('#found', dlg); if (e) e.innerHTML = err ? `<p class="err" role="alert">${esc(h)}</p>` : h; };
const mode = (m, pre) => { dlg.querySelectorAll('[data-act=mode]').forEach(b => b.setAttribute('aria-pressed', b.dataset.m === m)); $('[data-form=find]', dlg).hidden = m !== 'num'; $('[data-form=route]', dlg).hidden = m !== 'route'; const h = $('[data-form-hand]', dlg); h.hidden = m !== 'hand'; h.innerHTML = m === 'hand' ? V.dlg.hand(null, pre) : ''; showFound(''); };
const forms = {
  async find(d) {
    const p = M.parseNo(d.no); if (!p) return showFound('That doesn’t look like a flight number. Try something like BA117.', 1);
    showFound('<p>Looking…</p>');
    if (!S.set.key) { let r = null; try { r = await A.usualRoute(p.no); } catch { /* offline */ } if (!dlg.open) return; mode('hand', { no: p.no, date: d.date, ...r }); return showFound(r ? `<p>${esc(p.no)} usually flies ${r.from} to ${r.to}. Check that and add the times from your ticket. With a flight data key, Windsock fills these in.</p>` : '<p>Add the details from your ticket. With a flight data key, Windsock fills these in.</p>'); }
    found = await A.byNumber(p.no, d.date);
    showFound(found.length ? `<ul class="list">${found.map((f, i) => `<li><button class="item" data-act="pick" data-i="${i}"><span class="grow"><b class="num">${f.dep.iata} ${clock(f.dep.sched, M.ap(f.dep.iata).tz)} → ${f.arr.iata} ${clock(f.arr.sched, M.ap(f.arr.iata).tz)}</b><br><span class="small soft">${esc(M.airlineName(f.al))} ${esc(f.no)}</span></span><span>Add</span></button></li>`).join('')}</ul>` : '<p>No flight with that number on that date. Check the date at the departure airport, or add it by hand.</p>');
  },
  async route(d) {
    const a = M.ap(d.from.trim().toUpperCase()), b = M.ap(d.to.trim().toUpperCase()); if (!a || !b) return showFound('Use three-letter airport codes, such as LHR.', 1);
    showFound('<p>Looking…</p>'); const L = await A.byRoute(a.iata, b.iata, d.date);
    showFound(L.length ? `<ul class="list">${L.map(r => `<li><button class="item" data-act="pickno" data-no="${esc(r.no)}" data-date="${d.date}"><b class="num">${clock(r.at.sched, a.tz)}</b><span class="grow">${esc(r.al || '')}<br><span class="small soft">${esc(r.no)}</span></span><span>Choose</span></button></li>`).join('')}</ul>` : '<p>No direct flights found for that day.</p>');
  },
  hand(d, form) {
    const bad = t => { const e = $('[data-err]', form); e.textContent = t; e.hidden = false; }, a = M.ap(d.from.trim().toUpperCase()), b = M.ap(d.to.trim().toUpperCase()), p = M.parseNo(d.no);
    if (!p) return bad('That doesn’t look like a flight number. Try something like BA117.'); if (!a || !b) return bad('Use three-letter airport codes, such as LHR.'); if (a === b) return bad('The two airports are the same.');
    const dep = localToUtc(d.dd, d.dh, a.tz); let arr = d.ah ? localToUtc(d.ad || d.dd, d.ah, b.tz) : dep + M.estMinutes(M.km(a, b)) * MIN; if (!d.ad) while (arr <= dep) arr += DAY;
    if (arr <= dep) return bad('The arrival is before the departure. Check the dates, using local time at each airport.');
    const old = S.flights.find(f => f.id === form.dataset.id), own = { seat: d.seat.toUpperCase(), cabin: d.cabin, pnr: d.pnr.toUpperCase(), notes: d.notes };
    const moved = !old || old.no !== p.no || old.dep.iata !== a.iata || old.arr.iata !== b.iata || Math.abs(old.dep.sched - dep) >= MIN || Math.abs(old.arr.sched - arr) >= MIN;
    let f;
    if (old && !moved) f = Object.assign(old, own, { ac: d.model ? { ...old.ac, model: d.model } : old.ac });
    else { f = M.clean({ id: old?.id, no: p.no, dep: { iata: a.iata, sched: dep }, arr: { iata: b.iata, sched: arr }, ac: d.model ? { model: d.model } : null, ...own }); if (old) { S.flights[S.flights.indexOf(old)] = f; delete X[f.id]; } else f = addFlight(f); }
    close(); save(); location.hash = '#/flight/' + f.id; render();
  },
  paste(d, form) { const m = /#\/add\/([\w-]+)/.exec(d.url); if (!m || !offer(m[1])) { const e = $('[data-err]', form); e.textContent = 'That isn’t a Windsock link, or part of it is missing.'; e.hidden = false; } }
};
function shareLink(L) { return `${location.origin}${location.pathname}#/add/${b64(JSON.stringify({ n: S.set.name || 'Friend', f: L.map(M.shareable) }))}`; }
async function share(L) { if (!L.length) return toast('Add a flight first, then share it.'); const url = shareLink(L.slice(0, 25)); try { if (navigator.share) return await navigator.share({ title: 'My flights', url }); await navigator.clipboard.writeText(url); toast('Link copied.'); } catch (e) { if (e.name !== 'AbortError') open(`<h1 id="dlg-t">Your link</h1><label class="f" style="margin-top:12px"><span>Copy this</span><textarea rows="5" readonly>${esc(url)}</textarea></label><button class="btn" data-act="close">Close</button>`); } }
function offer(code) {
  try { const d = JSON.parse(unb64(code)), L = (Array.isArray(d.f) ? d.f : []).slice(0, 25).map(f => M.clean({ ...f, id: undefined })).filter(Boolean); if (!L.length) return false;
    pending = { name: String(d.n || 'Friend').slice(0, 40), flights: L };
    open(V.dlg.ask(`Follow ${esc(pending.name)}?`, `The link has ${L.length} ${L.length === 1 ? 'flight' : 'flights'}: ${L.slice(0, 4).map(f => `${esc(f.no)} ${f.dep.iata} to ${f.arr.iata}`).join(', ')}${L.length > 4 ? ' and more' : ''}.`, 'Follow', 'follow')); return true;
  } catch { return false; }
}
function samples() {
  const t = Math.round(now() / (5 * MIN)) * 5 * MIN, mk = (no, a, b, start, mins, o = {}) => { const f = M.clean({ no, dep: { iata: a, sched: t + start * MIN, ...o.dep }, arr: { iata: b, sched: t + (start + mins) * MIN, ...o.arr }, source: 'sample', status: o.status, ac: o.ac, seat: o.seat, cabin: o.cabin, log: o.log }); return Object.assign(f, { inbound: o.inbound, stats: o.stats }); }, d = DAY / MIN;
  const v = (no, a, b, s, m, late, model) => mk(no, a, b, s, m, { status: 'Arrived', dep: { rev: t + (s + late) * MIN, run: t + (s + late + 16) * MIN }, arr: { rev: t + (s + m + late) * MIN, run: t + (s + m + late - 7) * MIN }, ac: { model, reg: 'SAMPLE' } });
  S.flights.push(
    mk('BR68', 'LHR', 'BKK', -240, 690, { status: 'EnRoute', dep: { rev: t - 222 * MIN, run: t - 204 * MIN, term: '2', gate: 'B36' }, arr: { rev: t + 462 * MIN, gate: 'D4', belt: '15' }, ac: { model: 'Boeing 777-300ER', reg: 'SAMPLE' }, seat: '32K', cabin: 'Economy', log: [{ at: t - 300 * MIN, t: 'BR68 departure gate: B36' }, { at: t - 250 * MIN, t: 'BR68 departure now 18m later' }] }),
    mk('BR68', 'BKK', 'TPE', 545, 225, { status: 'Expected', dep: { gate: 'D4' }, arr: { term: '2' }, ac: { model: 'Boeing 777-300ER', reg: 'SAMPLE' }, stats: { n: 40, late: 22, median: 6 } }),
    mk('BA178', 'JFK', 'LHR', 6 * d, 415, { status: 'Expected', dep: { term: '8' }, arr: { term: '5' } }),
    v('BA117', 'LHR', 'JFK', -20 * d, 480, 24, 'Boeing 777-200'), v('BA178', 'JFK', 'LHR', -15 * d, 415, -6, 'Boeing 777-200'), v('KL1008', 'LHR', 'AMS', -68 * d, 80, 3, 'Boeing 737-800'), v('KL1027', 'AMS', 'LHR', -66 * d, 85, 41, 'Embraer 190'), v('JL44', 'HND', 'LHR', -110 * d, 870, 12, 'Airbus A350-1000'), v('JL43', 'LHR', 'HND', -118 * d, 840, 0, 'Airbus A350-1000'), v('SQ317', 'LHR', 'SIN', -400 * d, 785, 9, 'Airbus A380'), v('QF2', 'SIN', 'LHR', -390 * d, 845, 35, 'Airbus A380'));
}
async function card() {
  const L = M.logbook(S.flights.filter(f => ui.year === 'all' || localDate(f.dep.sched, M.ap(f.dep.iata).tz).startsWith(ui.year))), c = document.createElement('canvas'), g = c.getContext('2d'), W = c.width = 1080; c.height = 1350; await document.fonts.ready;
  const v = k => getComputedStyle(document.documentElement).getPropertyValue(k).trim(); g.fillStyle = v('--bg'); g.fillRect(0, 0, W, 1350); const P = d3.geoNaturalEarth1().fitExtent([[40, 220], [1040, 780]], { type: 'Sphere' }), p = d3.geoPath(P, g);
  g.beginPath(); p({ type: 'Sphere' }); g.fillStyle = v('--sea'); g.fill(); if (globe.lo) { g.beginPath(); p(globe.lo.land); g.fillStyle = v('--land'); g.fill(); }
  g.strokeStyle = v('--route'); g.lineWidth = 3; for (const [k] of L.routes) { const [x, y] = k.split('–'); g.beginPath(); p({ type: 'LineString', coordinates: [LL(x), LL(y)] }); g.stroke(); }
  const tx = (t, x, y, f, col = '--ink') => { g.font = f; g.fillStyle = v(col); g.fillText(t, x, y, 980); };
  tx(S.set.name ? `${S.set.name}’s logbook` : 'My logbook', 50, 110, '700 58px B612'); tx(ui.year === 'all' ? 'All time' : ui.year, 50, 170, '400 38px B612', '--soft');
  [[V.dist(L.dist), 'flown'], [String(L.n), 'flights'], [`${Math.round(L.air / HOUR)}h`, 'travelling'], [String(L.airports.length), 'airports'], [String(L.countries.length), 'countries'], [L.airlines[0] ? M.airlineName(L.airlines[0][0]) : '–', 'most flown airline']].forEach(([a, b], i) => { const x = 50 + (i % 2) * 510, y = 890 + (i >> 1) * 150; g.font = '700 52px B612'; g.fillStyle = v('--ink'); g.fillText(a, x, y, 470); tx(b, x, y + 44, '400 32px B612', '--soft'); });
  tx('Made with Windsock', 50, 1310, '400 28px B612', '--soft'); const blob = await new Promise(r => c.toBlob(r, 'image/png')), file = new File([blob], 'logbook.png', { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) try { return await navigator.share({ files: [file] }); } catch (e) { if (e.name === 'AbortError') return; } download('logbook.png', blob);
}
async function importFile(file) {
  const msg = t => { const e = $('#impmsg', dlg); if (e) e.textContent = t; }; if (file.size > 2e7) return msg('That file is too big.');
  const t = await file.text();
  try {
    if (/^\s*\{/.test(t)) { const d = JSON.parse(t); if (!Array.isArray(d.flights)) throw 0; pending = d; return open(V.dlg.ask('Restore this backup?', `It has ${d.flights.length} flights. It replaces everything now in Windsock on this device.`, 'Replace', 'restore', 1)); }
    const r = /BEGIN:VCALENDAR/.test(t) ? M.fromIcs(t) : M.fromCsv(t), n = S.flights.length; r.flights.forEach(addFlight); commit();
    const miss = Array.isArray(r.bad) ? r.bad.length : r.bad; msg(r.flights.length ? `Added ${S.flights.length - n} flights.${r.flights.length - (S.flights.length - n) ? ' Ones you already had were merged.' : ''}${miss ? ` ${miss} couldn’t be read${Array.isArray(r.bad) ? ` (lines ${r.bad.slice(0, 8).join(', ')}${miss > 8 ? '…' : ''})` : ' because they name no airports'}.` : ''}` : 'No flights found in that file. Check that it has flight numbers and airport codes.');
  } catch { msg('That file couldn’t be read. Use a CSV, .ics or Windsock backup.'); }
}

/* ---------- actions ---------- */
const act = {
  add: () => open(V.dlg.add()), close, mode: e => mode(e.dataset.m), import: () => open(V.dlg.import()), paste: () => open(V.dlg.paste()),
  pick: e => { const f = addFlight(found[+e.dataset.i]); close(); save(); location.hash = '#/flight/' + f.id; refreshInbound(f); },
  pickno: e => { mode('num'); const f = $('[data-form=find]', dlg); f.no.value = e.dataset.no; f.date.value = e.dataset.date; f.requestSubmit(); },
  sample: () => { samples(); commit(); drawMap(true); }, unsample: () => { S.flights = S.flights.filter(f => f.source !== 'sample'); commit(); },
  share: () => share(V.upcoming(S.flights).filter(f => f.source !== 'sample')), share1: () => { const { f } = current(); f.source === 'sample' ? toast('Sample flights can’t be shared.') : share([f]); },
  ics: () => download('flights.ics', M.toIcs(V.upcoming(S.flights)), 'text/calendar'), ics1: () => { const { f } = current(); download(`${f.no}.ics`, M.toIcs([f]), 'text/calendar'); },
  csv: () => download('flights.csv', M.toCsv(S.flights), 'text/csv'), backup: () => download('windsock-backup.json', backup(), 'application/json'),
  refresh: () => refresh(current().f, true), edit: () => open('<h1 id="dlg-t" style="margin-bottom:14px">Edit flight</h1>' + V.dlg.hand(current().f)),
  del: () => open(V.dlg.ask('Delete this flight?', 'It will be removed from your flights and logbook.', 'Delete', 'del2', 1)), del2: () => { const { f } = current(); S.flights = S.flights.filter(x => x !== f); close(); save(); location.hash = '#/flights'; },
  async history() { const { f } = current(), x = X[f.id] ||= {}; ui.busy.add(f.id); render(); try { f.stats = await A.delayStats(f.no, f.dep.iata); x.depDelay = await A.airportDelay(f.dep.iata); x.arrDelay = await A.airportDelay(f.arr.iata); if (!f.stats.n && !x.depDelay) toast('No delay history for this flight.'); } catch (e) { x.err = e.message; } ui.busy.delete(f.id); save(); quietRender(); },
  follow: () => { const p = S.people.find(x => x.name === pending.name); if (p) { for (const f of pending.flights) { const i = p.flights.findIndex(y => M.same(y, f)); i < 0 ? p.flights.push(f) : null; } } else S.people.push(pending); pending = null; close(); save(); location.hash = '#/people'; render(); },
  unfriend: e => { const i = +e.dataset.i; open(V.dlg.ask(`Stop following ${esc(S.people[i].name)}?`, 'You can follow them again with their link.', 'Stop following', 'unfriend2', 1)); pending = i; }, unfriend2: () => { S.people.splice(pending, 1); close(); commit(); },
  year: e => { ui.year = e.dataset.y; render(); drawMap(true); }, heat: e => { ui.heat = e.checked; drawMap(); }, card,
  star: e => { const c = e.dataset.c; S.stars = S.stars.includes(c) ? S.stars.filter(x => x !== c) : [...S.stars, c]; commit(); }, dir: e => { ui.dir = e.dataset.d; render(); },
  async board() { const c = route()[1], x = AX[c], tz = M.ap(c).tz, a = now() - HOUR, l = t => `${localDate(t, tz)}T${clock(t, tz)}`; x.busy = true; x.err = ''; render(); try { x.board = await A.board(c, l(a), l(a + 11 * HOUR)); x.delay = await A.airportDelay(c); } catch (e) { x.err = e.message; } x.busy = false; quietRender(); },
  async alldelays(e) { e.disabled = true; e.textContent = 'Loading…'; ui.allErr = ''; try { ui.all = await A.allDelays(); } catch (x) { ui.allErr = x.message; } quietRender(); },
  key: () => { const k = $('#key').value.trim(); if (!k) return toast('Paste your key first.'); S.set.key = k; syncCfg(); commit(); toast('Key saved on this device.'); tick(); }, nokey: () => { S.set.key = ''; syncCfg(); commit(); },
  restore: () => { restore(pending); pending = null; close(); syncCfg(); theme(); location.hash = '#/flights'; render(); toast('Backup restored.'); },
  wipe: () => open(V.dlg.ask('Delete everything?', 'This removes your flights, logbook, people and key from this browser. It can’t be undone.', 'Delete everything', 'wipe2', 1)), wipe2: () => { wipe(); syncCfg(); theme(); close(); location.hash = '#/flights'; render(); }
};
async function refreshInbound(f) { const d = M.depT(f) - now(); if (f.ac?.reg && d > 0 && d < 25 * HOUR) try { f.inbound = await A.inbound(f); save(); quietRender(); } catch { /* shown on next refresh */ } }

document.addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (b && b.type !== 'checkbox') { e.preventDefault(); act[b.dataset.act]?.(b); } });
document.addEventListener('change', async e => {
  const t = e.target; if (t.id === 'file' && t.files[0]) return importFile(t.files[0]); if (t.dataset.act === 'heat') return act.heat(t); const k = t.dataset.set; if (!k) return;
  let v = t.type === 'checkbox' ? t.checked : k === 'h12' ? t.value === 'true' : t.value;
  if (k === 'alerts' && v) { if (!('Notification' in window)) { v = false; toast('On iPhone, add Windsock to your Home Screen first, then turn alerts on there.'); } else if (await Notification.requestPermission() !== 'granted') { v = false; toast('Notifications are blocked in your browser settings.'); } }
  S.set[k] = v; syncCfg(); theme(); commit();
});
document.addEventListener('input', e => { if (e.target.id !== 'apq') return; const r = $('#apr'), q = e.target.value.trim(); r.hidden = !q; r.innerHTML = q ? V.results(q) : ''; });
document.addEventListener('submit', async e => { e.preventDefault(); const f = e.target, b = $('.go', f); if (b.disabled) return; b.disabled = true; try { await forms[f.dataset.form](Object.fromEntries(new FormData(f)), f); } catch (x) { showFound(x.message || 'Something went wrong. Try again.', 1); } b.disabled = false; });
function go() { const r = route(); if (r[0] === 'add') { const ok = offer(r[1] || ''); history.replaceState(null, '', '#/people'); if (!ok) toast('That link is damaged or incomplete.'); } render(); }
addEventListener('hashchange', go); document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); }); matchMedia('(prefers-color-scheme: dark)').addEventListener('change', theme);
document.addEventListener('error', e => { if (e.target.classList?.contains('photo')) e.target.remove(); }, true);

(async () => {
  load(); theme();
  try { const [a, b] = await Promise.all(['airports', 'airlines'].map(n => fetch(`data/${n}.json`).then(r => { if (!r.ok) throw r; return r.json(); }))); M.setReference(a, b); } catch { view.innerHTML = '<p class="err">Windsock couldn’t load its airport list. Check your connection and reload.</p>'; return; }
  load(); syncCfg(); globe = new Globe($('#map'), p => { location.hash = p.href; }); go(); globe.load('data/').catch(() => toast('The map couldn’t load.'));
  setInterval(tick, 30 * 1000); setTimeout(tick, 1500); navigator.serviceWorker?.register('sw.js').catch(() => {});
})();
