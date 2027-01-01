// Canvas globe: drag to turn, pinch or wheel to zoom, tap a marker to open it.
/* global d3, topojson */
const RM = matchMedia('(prefers-reduced-motion: reduce)');
export class Globe {
  constructor(el, onPick) {
    this.el = el; this.cv = el.querySelector('canvas'); this.cx = this.cv.getContext('2d'); this.onPick = onPick;
    this.proj = d3.geoOrthographic().clipAngle(90).precision(.4); this.path = d3.geoPath(this.proj, this.cx);
    this.rot = [0, -35, 0]; this.zoom = 1; this.data = { routes: [], points: [], planes: [] };
    new ResizeObserver(() => this.size()).observe(el); this.drag(); this.size();
  }
  async load(base) {
    const g = async n => { const t = await (await fetch(`${base}countries-${n}.json`)).json(); return { land: topojson.feature(t, t.objects.land), edge: topojson.mesh(t, t.objects.countries, (a, b) => a !== b) }; };
    this.lo = await g('110m'); this.draw(); this.hi = await g('50m').catch(() => null); this.draw();
  }
  size() {
    const r = this.el.getBoundingClientRect(); if (!r.width || !r.height) return;
    const d = Math.min(devicePixelRatio || 1, 2); this.w = r.width; this.h = r.height;
    this.cv.width = r.width * d; this.cv.height = r.height * d; this.cx.setTransform(d, 0, 0, d, 0, 0); this.draw();
  }
  set(data, focus) { this.data = { routes: [], points: [], planes: [], ...data }; if (focus) this.fit(focus); else this.draw(); }
  /** Turn and zoom so that every [lon, lat] in `pts` is in view. */
  fit(pts) {
    pts = pts.filter(Boolean); if (!pts.length) return this.draw();
    const c = pts.length === 2 ? d3.geoInterpolate(...pts)(.5) : pts.length === 1 ? pts[0] : d3.geoCentroid({ type: 'MultiPoint', coordinates: pts });
    const far = Math.max(...pts.map(p => d3.geoDistance(c, p)), .04);
    const z = far > 1.3 ? 1 : Math.min(14, .78 / Math.sin(far));
    this.fly([-c[0], -c[1], 0], z);
  }
  fly(rot, z) {
    cancelAnimationFrame(this.raf);
    if (RM.matches || !this.w) { this.rot = rot; this.zoom = z; return this.draw(); }
    const a = this.rot, z0 = this.zoom, t0 = performance.now(), dl = ((rot[0] - a[0] + 540) % 360 + 360) % 360 - 180;
    const step = t => { const k = Math.min(1, (t - t0) / 700), e = 1 - (1 - k) ** 3; this.rot = [a[0] + dl * e, a[1] + (rot[1] - a[1]) * e, 0]; this.zoom = z0 + (z - z0) * e; this.moving = k < 1; this.draw(); if (k < 1) this.raf = requestAnimationFrame(step); };
    this.raf = requestAnimationFrame(step);
  }
  drag() {
    const P = new Map(); let moved = 0, pinch = 0;
    const redraw = () => { cancelAnimationFrame(this.raf); this.raf = requestAnimationFrame(() => this.draw()); };
    this.cv.addEventListener('pointerdown', e => { cancelAnimationFrame(this.raf); this.cv.setPointerCapture(e.pointerId); P.set(e.pointerId, [e.clientX, e.clientY]); moved = 0; pinch = 0; });
    this.cv.addEventListener('pointermove', e => {
      const o = P.get(e.pointerId); if (!o) return;
      const n = [e.clientX, e.clientY]; P.set(e.pointerId, n); this.moving = true;
      if (P.size === 2) { const [a, b] = [...P.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) this.zoom = Math.min(24, Math.max(.8, this.zoom * d / pinch)); pinch = d; moved = 99; }
      else { const k = 57.3 / this.proj.scale(); moved += Math.abs(n[0] - o[0]) + Math.abs(n[1] - o[1]); this.rot = [this.rot[0] + (n[0] - o[0]) * k, Math.max(-88, Math.min(88, this.rot[1] - (n[1] - o[1]) * k)), 0]; }
      redraw();
    });
    const up = e => { P.delete(e.pointerId); pinch = 0; if (P.size) return; this.moving = false; redraw(); if (e.type === 'pointerup' && moved < 6) this.pick(e); };
    this.cv.addEventListener('pointerup', up); this.cv.addEventListener('pointercancel', up);
    this.cv.addEventListener('wheel', e => { e.preventDefault(); this.zoom = Math.min(24, Math.max(.8, this.zoom * Math.exp(-e.deltaY * .0015))); redraw(); }, { passive: false });
  }
  seen(p) { return d3.geoDistance(p, [-this.rot[0], -this.rot[1]]) < 1.55; }
  pick(e) {
    const r = this.cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; let best = [22, null];
    for (const p of [...this.data.planes, ...this.data.points]) { if (!p.href || !this.seen(p.at)) continue; const q = this.proj(p.at), d = Math.hypot(q[0] - x, q[1] - y); if (d < best[0]) best = [d, p]; }
    if (best[1]) this.onPick(best[1]);
  }
  draw() {
    if (!this.w) return;
    const { cx: c, proj, path, w, h } = this, css = getComputedStyle(document.documentElement), v = k => css.getPropertyValue(k).trim(), R = Math.min(w, h) / 2 * .92;
    proj.translate([w / 2, h / 2]).scale(R * this.zoom).rotate(this.rot);
    c.clearRect(0, 0, w, h);
    c.beginPath(); path({ type: 'Sphere' }); c.fillStyle = v('--sea'); c.fill();
    c.beginPath(); path(d3.geoGraticule().step(this.zoom > 4 ? [5, 5] : [15, 15])()); c.strokeStyle = v('--grid'); c.lineWidth = .6; c.stroke();
    const g = (this.moving || !this.hi) ? this.lo : this.hi;
    if (g) { c.beginPath(); path(g.land); c.fillStyle = v('--land'); c.fill(); c.strokeStyle = v('--coast'); c.lineWidth = .8; c.stroke(); c.beginPath(); path(g.edge); c.strokeStyle = v('--border'); c.lineWidth = .6; c.stroke(); }
    // Night side: a 90 degree circle around the point opposite the sun.
    const n = new Date(), doy = (n - Date.UTC(n.getUTCFullYear(), 0, 0)) / 864e5, dec = -23.44 * Math.cos(2 * Math.PI * (doy + 10) / 365.25), lon = 180 - (n.getUTCHours() + n.getUTCMinutes() / 60) * 15;
    c.beginPath(); path(d3.geoCircle().center([lon + 180, -dec]).radius(90)()); c.fillStyle = v('--night'); c.fill();
    c.beginPath(); path({ type: 'Sphere' }); c.strokeStyle = v('--coast'); c.lineWidth = 1; c.stroke();
    for (const r of this.data.routes) {
      c.beginPath(); path({ type: 'LineString', coordinates: [r.a, r.b] }); c.strokeStyle = v(r.color || '--route'); c.globalAlpha = r.alpha ?? 1; c.lineWidth = r.width || 2; c.setLineDash(r.dash ? [5, 5] : []); c.stroke(); c.setLineDash([]); c.globalAlpha = 1;
    }
    c.font = '700 12.5px B612, sans-serif'; const used = [];
    for (const p of this.data.points) {
      if (!this.seen(p.at)) continue; const [x, y] = proj(p.at); if (x < -20 || y < -20 || x > w + 20 || y > h + 20) continue;
      c.beginPath(); c.arc(x, y, p.r || 4.5, 0, 7); c.fillStyle = p.fill ? v(p.fill) : v('--paper'); c.globalAlpha = p.alpha ?? 1; c.fill(); c.globalAlpha = 1; c.strokeStyle = v(p.color || '--ring'); c.lineWidth = 1.8; c.stroke();
      if (p.label) { const W = c.measureText(p.label).width, left = x + 9 + W > w - 4, b = [left ? x - 9 - W : x + 9, y - 7, W, 14]; if (!used.some(u => b[0] < u[0] + u[2] && u[0] < b[0] + b[2] && b[1] < u[1] + u[3] && u[1] < b[1] + b[3])) { used.push(b); c.lineWidth = 3.5; c.lineJoin = 'round'; c.strokeStyle = v('--halo'); c.strokeText(p.label, b[0], y + 4); c.fillStyle = v('--ink'); c.fillText(p.label, b[0], y + 4); } }
    }
    for (const p of this.data.planes) {
      if (!this.seen(p.at)) continue; const [x, y] = proj(p.at), t = p.trk * Math.PI / 180, f = proj([p.at[0] + Math.sin(t) * .02 / Math.max(.1, Math.cos(p.at[1] * Math.PI / 180)), p.at[1] + Math.cos(t) * .02]);
      c.save(); c.translate(x, y); c.rotate(Math.atan2(f[1] - y, f[0] - x)); c.beginPath(); c.moveTo(13, 0); c.lineTo(-8, 8); c.lineTo(-4, 0); c.lineTo(-8, -8); c.closePath(); c.fillStyle = v(p.color || '--route'); c.strokeStyle = v('--paper'); c.lineWidth = 2.5; c.lineJoin = 'round'; c.stroke(); c.fill(); c.restore();
    }
  }
}
export const between = (a, b, t) => d3.geoInterpolate(a, b)(t);
export function bearing(a, b) { const r = Math.PI / 180, y = Math.sin((b[0] - a[0]) * r) * Math.cos(b[1] * r), x = Math.cos(a[1] * r) * Math.sin(b[1] * r) - Math.sin(a[1] * r) * Math.cos(b[1] * r) * Math.cos((b[0] - a[0]) * r); return (Math.atan2(y, x) / r + 360) % 360; }
