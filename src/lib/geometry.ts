/* Balloon shape geometry — original vector paths for every balloon type.
   Path strings are valid SVG `d` data and canvas Path2D input. */
import { BalloonEl } from "./model";

const fmt = (n: number) => Math.round(n * 100) / 100;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerpPt = (p: number[], q: number[], t: number) => [lerp(p[0], q[0], t), lerp(p[1], q[1], t)];
const ellipsePt = (cx: number, cy: number, rx: number, ry: number, th: number) =>
  [cx + rx * Math.cos(th), cy + ry * Math.sin(th)];

/* Arc-warp layout for SFX text. Given each glyph's advance width and a warp
   amount (-100..100), returns each glyph's center offset (x,y from the arc
   midpoint) and tangent rotation in radians. Used identically by the on-canvas
   editor preview and the export renderer so warped text is WYSIWYG. */
export function arcTextLayout(widths: number[], amount: number): { x: number; y: number; rot: number }[] {
  const total = widths.reduce((a, b) => a + b, 0) || 1;
  const cum: number[] = [];
  let acc = 0;
  for (const w of widths) { cum.push(acc + w / 2); acc += w; }
  if (!amount) return widths.map((_, i) => ({ x: cum[i] - total / 2, y: 0, rot: 0 }));
  const dir = amount < 0 ? -1 : 1;
  const s = Math.min(Math.abs(amount) / 100, 1) * Math.PI * 0.9;
  const R = total / s;
  return cum.map((sMid) => {
    const theta = -s / 2 + sMid / R;
    const x = R * Math.sin(theta);
    const yUp = R - R * Math.cos(theta);
    return { x, y: dir > 0 ? yUp : -yUp, rot: dir > 0 ? theta : -theta };
  });
}

/* tiny deterministic prng for hand-drawn jitter */
function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function circleSub(cx: number, cy: number, r: number) {
  return ` M ${fmt(cx + r)} ${fmt(cy)} A ${fmt(r)} ${fmt(r)} 0 1 1 ${fmt(cx - r)} ${fmt(cy)} A ${fmt(r)} ${fmt(r)} 0 1 1 ${fmt(cx + r)} ${fmt(cy)} Z`;
}

const linePath = (pts: number[][], close = true) =>
  `M ${pts.map((p) => `${fmt(p[0])} ${fmt(p[1])}`).join(" L ")}${close ? " Z" : ""}`;

/* A bent tail leg from `from` to `to`. Without a tilt it is the classic
   single quadratic with `via` as its control point. With a tilt (the
   axis the letterer set by double-clicking the bend dot) the leg PASSES
   THROUGH `via` with tangent T there — two quadratics meeting at `via`,
   so the tail leans the way the axis points instead of bulging symmetrically. */
type Tilt = number[] | null | undefined;
function tiltFor(tail: { tx?: number; ty?: number } | null | undefined): Tilt {
  if (!tail || tail.tx == null || tail.ty == null) return null;
  const L = Math.hypot(tail.tx, tail.ty);
  return L < 0.01 ? null : [tail.tx / L, tail.ty / L];
}
function legCtrls(from: number[], via: number[], to: number[], T: Tilt): [number[], number[]] | null {
  if (!T) return null;
  /* orient the axis along this leg's direction of travel */
  const dx = to[0] - from[0], dy = to[1] - from[1];
  const t = T[0] * dx + T[1] * dy < 0 ? [-T[0], -T[1]] : T;
  const k1 = Math.hypot(via[0] - from[0], via[1] - from[1]) * 0.5;
  const k2 = Math.hypot(to[0] - via[0], to[1] - via[1]) * 0.5;
  return [[via[0] - t[0] * k1, via[1] - t[1] * k1], [via[0] + t[0] * k2, via[1] + t[1] * k2]];
}

/* The tail's OPENING is square to the bubble: where a leg meets the body
   it runs straight out along the outline's normal, and only then bends
   toward the bend point and the tip. Without this a bent leg's first
   tangent aimed at the bend point, so the whole root leaned sideways as
   the bend was dragged round the bubble. `n` is the outward unit normal at
   the exit point; `end` says which end of the leg sits on the body. */
type Root = { n: number[]; end: 0 | 1 } | null | undefined;
type Cubic = [number[], number[], number[], number[]];
const ROOT_REACH = 0.5;
/* a quadratic (control c) as the identical cubic */
const q2c = (p0: number[], c: number[], p1: number[]): Cubic => [
  p0,
  [p0[0] + (c[0] - p0[0]) * (2 / 3), p0[1] + (c[1] - p0[1]) * (2 / 3)],
  [p1[0] + (c[0] - p1[0]) * (2 / 3), p1[1] + (c[1] - p1[1]) * (2 / 3)],
  p1,
];
function legCubics(from: number[], via: number[], to: number[], T: Tilt, root?: Root): Cubic[] {
  const c = legCtrls(from, via, to, T);
  const segs: Cubic[] = c ? [q2c(from, c[0], via), q2c(via, c[1], to)] : [q2c(from, via, to)];
  if (root) {
    /* swing the body-end control onto the normal. Its reach is HALF the
       old control's: the root runs square to the edge for a short way and
       then turns, instead of pushing straight out and hooking back when
       the tip sits off the normal (a tail out of a wide bubble's side) */
    if (root.end === 0) {
      const s = segs[0];
      const k = Math.hypot(s[1][0] - s[0][0], s[1][1] - s[0][1]) * ROOT_REACH;
      s[1] = [s[0][0] + root.n[0] * k, s[0][1] + root.n[1] * k];
    } else {
      const s = segs[segs.length - 1];
      const k = Math.hypot(s[2][0] - s[3][0], s[2][1] - s[3][1]) * ROOT_REACH;
      s[2] = [s[3][0] + root.n[0] * k, s[3][1] + root.n[1] * k];
    }
  }
  return segs;
}
function legD(from: number[], via: number[], to: number[], T: Tilt, root?: Root): string {
  return legCubics(from, via, to, T, root)
    .map((s) => ` C ${fmt(s[1][0])} ${fmt(s[1][1])} ${fmt(s[2][0])} ${fmt(s[2][1])} ${fmt(s[3][0])} ${fmt(s[3][1])}`)
    .join("");
}
const cubicAt = (s: Cubic, t: number): number[] => {
  const u = 1 - t;
  return [
    u * u * u * s[0][0] + 3 * u * u * t * s[1][0] + 3 * u * t * t * s[2][0] + t * t * t * s[3][0],
    u * u * u * s[0][1] + 3 * u * u * t * s[1][1] + 3 * u * t * t * s[2][1] + t * t * t * s[3][1],
  ];
};
/* the same leg as sampled points (excluding `from`, including `to`) */
function legPts(from: number[], via: number[], to: number[], T: Tilt, n = 12, root?: Root): number[][] {
  const segs = legCubics(from, via, to, T, root);
  const per = Math.ceil(n / segs.length);
  const out: number[][] = [];
  for (const s of segs) for (let i = 1; i <= per; i++) out.push(cubicAt(s, i / per));
  return out;
}
/* a point a fraction f along a leg (0 = from, 1 = to) */
function legAt(from: number[], via: number[], to: number[], T: Tilt, f: number, root?: Root): number[] {
  const segs = legCubics(from, via, to, T, root);
  if (segs.length === 1) return cubicAt(segs[0], f);
  return f < 0.5 ? cubicAt(segs[0], f * 2) : cubicAt(segs[1], (f - 0.5) * 2);
}

/* Where a tail leaves an ellipse: the parametric angle of the point on the
   LINE from the center to the aim point (dx, dy relative to the center —
   the bend point when set, else the tip). atan2(dy, dx) is only that on
   a circle: on a wide bubble it put the opening well to one side of that
   line ("over to the left", and sliding too far round as the tip moved).
   The point nearest the aim is not it either — on a wide bubble that
   swings even further along the flat bottom. */
function ellipseFootAngle(dx: number, dy: number, rx: number, ry: number): number {
  return Math.atan2(dy / (ry || 1), dx / (rx || 1));
}
/* the exit point of a single (un-joined) tail aimed at (dx, dy), relative
   to the balloon's center — shared with the bend-dot overlay and the drag
   seeds so the dot and the geometry agree */
export function tailExitPt(w: number, h: number, dx: number, dy: number): [number, number] {
  const rx = w / 2, ry = h / 2;
  const t = ellipseFootAngle(dx, dy, rx, ry);
  return [rx * Math.cos(t), ry * Math.sin(t)];
}
/* outward unit normal of the ellipse at a point on it */
function ellipseNormal(cx: number, cy: number, rx: number, ry: number, P: number[]): number[] {
  const nx = (P[0] - cx) / (rx * rx || 1), ny = (P[1] - cy) / (ry * ry || 1);
  const L = Math.hypot(nx, ny) || 1;
  return [nx / L, ny / L];
}

/* sampled quadratic bezier (excluding the start point) */
function quadPts(p0: number[], c: number[], p1: number[], n = 14): number[][] {
  const out: number[][] = [];
  for (let i = 1; i <= n; i++) {
    const t = i / n, u = 1 - t;
    out.push([
      u * u * p0[0] + 2 * u * t * c[0] + t * t * p1[0],
      u * u * p0[1] + 2 * u * t * c[1] + t * t * p1[1],
    ]);
  }
  return out;
}

/* One curved edge of a joined-balloon connector: from base point P through
   Mside (the offset bend point) to the far point Tp, with tangent T at the
   bend so the tilt axis controls the curve's lean. */
function bentSide(P: number[], Mside: number[], Tp: number[], T: number[]): number[][] {
  const k1 = 0.5 * Math.hypot(P[0] - Mside[0], P[1] - Mside[1]);
  const k2 = 0.5 * Math.hypot(Tp[0] - Mside[0], Tp[1] - Mside[1]);
  const c1 = [Mside[0] - T[0] * k1, Mside[1] - T[1] * k1];
  const c2 = [Mside[0] + T[0] * k2, Mside[1] + T[1] * k2];
  return [...quadPts(P, c1, Mside), ...quadPts(Mside, c2, Tp)];
}

/* Resolve the connector's bend geometry shared by all balloon shapes:
   bend point M, unit tangent T (flipped to point base→tip), tip-end spread
   points, and the two offset bend points for the band edges. */
function bendGeom(
  tail: { dx: number; dy: number; bx?: number; by?: number; tx?: number; ty?: number },
  cx: number, cy: number, tip: number[], E: number[], B: number[], bandHalf: number,
  tipHalf = bandHalf
) {
  const M = [cx + (tail.bx ?? tail.dx / 2), cy + (tail.by ?? tail.dy / 2)];
  let T = tail.tx != null && tail.ty != null
    ? [tail.tx, tail.ty]
    : [tip[0] - E[0], tip[1] - E[1]];
  let L = Math.hypot(T[0], T[1]);
  /* degenerate tilt (zero vector / tip on the edge) → fall back to the axis */
  if (L < 0.01) { T = [tip[0] - E[0], tip[1] - E[1]]; L = Math.hypot(T[0], T[1]) || 1; }
  T = [T[0] / L, T[1] / L];
  if (T[0] * (tip[0] - E[0]) + T[1] * (tip[1] - E[1]) < 0) T = [-T[0], -T[1]];
  const nrm = [-T[1], T[0]];
  const side = nrm[0] * (B[0] - M[0]) + nrm[1] * (B[1] - M[1]) >= 0 ? 1 : -1;
  const M_B = [M[0] + nrm[0] * side * bandHalf, M[1] + nrm[1] * side * bandHalf];
  const M_A = [M[0] - nrm[0] * side * bandHalf, M[1] - nrm[1] * side * bandHalf];
  /* tip-end spread perpendicular to the arrival direction */
  const av = [tip[0] - M[0], tip[1] - M[1]];
  const al = Math.hypot(av[0], av[1]) || 1;
  const ap = [-av[1] / al, av[0] / al];
  /* assign tip corners by SIDE (projection on the band normal), never by
     nearest-distance — a distance heuristic can swap them and cross the two
     edges into a twisted band */
  const apSide = (ap[0] * nrm[0] + ap[1] * nrm[1]) * side >= 0 ? 1 : -1;
  const tipB = [tip[0] + ap[0] * apSide * tipHalf, tip[1] + ap[1] * apSide * tipHalf];
  const tipA = [tip[0] - ap[0] * apSide * tipHalf, tip[1] - ap[1] * apSide * tipHalf];
  return { M_B, M_A, tipB, tipA, T };
}

export interface BalloonGeom {
  d: string;
  d2?: string; // decorative second outline (stroked only)
  /* decorative shapes filled with the stroke color (e.g. dot borders) */
  deco?: string;
  /* suppress stroking the main path (border drawn by deco instead) */
  noStroke?: boolean;
  /* joined-balloon connector, drawn as a separate OPEN band on top of both
     bodies: `bandFill` is the closed quad (filled, no stroke — it covers the
     outline segments it crosses so both junctions stay open), `bandEdges` are
     the two side curves (stroked only). */
  bandFill?: string;
  bandEdges?: string;
  textRect: [number, number, number, number];
  dash: number[] | null;
}

/* ---- polygon outlines (rects, rounded rects, pills) with optional tails ---- */

function roundRectPts(w: number, h: number, r: number, seg = 5): number[][] {
  r = Math.min(r, w / 2 - 0.5, h / 2 - 0.5);
  const pts: number[][] = [];
  const corner = (cx: number, cy: number, a0: number) => {
    for (let i = 0; i <= seg; i++) {
      const a = a0 + (i / seg) * (Math.PI / 2);
      pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
  };
  corner(w - r, r, -Math.PI / 2);      // top-right
  corner(w - r, h - r, 0);             // bottom-right
  corner(r, h - r, Math.PI / 2);       // bottom-left
  corner(r, r, Math.PI);               // top-left
  return pts;
}

/* Insert a tail into a closed polygon: find where the ray from the center to
   the tip exits, and splice base points + tail leg(s) into that edge. */
function polygonWithTail(
  pts: number[][], w: number, h: number,
  tail: { dx: number; dy: number; bx?: number; by?: number; tx?: number; ty?: number } | null,
  zigzag = false, band = false
): string {
  if (!tail) return linePath(pts);
  const cx = w / 2, cy = h / 2;
  const tip = [cx + tail.dx, cy + tail.dy];
  /* the bend point steers where the tail (or a joined connector's band)
     leaves the shape — dragging the lever walks the base round the outline */
  const aim = tail.bx != null && tail.by != null ? [cx + tail.bx, cy + tail.by] : tip;
  const dx = aim[0] - cx, dy = aim[1] - cy;
  const dLen = Math.hypot(dx, dy);
  if (dLen < 4) return linePath(pts);
  const D = [dx / dLen, dy / dLen];

  let bestI = -1, bestS = Infinity, bestU = 0;
  for (let i = 0; i < pts.length; i++) {
    const P = pts[i], Q = pts[(i + 1) % pts.length];
    const ex = Q[0] - P[0], ey = Q[1] - P[1];
    const den = D[0] * ey - D[1] * ex;
    if (Math.abs(den) < 1e-9) continue;
    /* solve P + u·edge = center + s·D for u (fraction along the edge) */
    const u = (D[0] * (cy - P[1]) - D[1] * (cx - P[0])) / den;
    const s = Math.abs(D[0]) > Math.abs(D[1])
      ? (P[0] + u * ex - cx) / D[0]
      : (P[1] + u * ey - cy) / D[1];
    if (u >= 0 && u <= 1 && s > 0 && s < bestS) { bestS = s; bestI = i; bestU = u; }
  }
  if (bestI < 0) return linePath(pts);

  /* the base spans real arc-length around the ring on both sides of the
     exit point, so it stays wide no matter how dense the polygon is */
  const n = pts.length;
  const cum: number[] = new Array(n);
  let per = 0;
  for (let i = 0; i < n; i++) {
    cum[i] = per;
    const q = pts[(i + 1) % n];
    per += Math.hypot(q[0] - pts[i][0], q[1] - pts[i][1]);
  }
  if (per < 8) return linePath(pts);
  const segLen = (i: number) => (i + 1 < n ? cum[i + 1] : per) - cum[i];
  const exitS = cum[bestI] + bestU * segLen(bestI);
  /* same base width as the standard speech balloon tail (delta 0.11 rad on
     an ellipse ≈ 0.055·(w+h) across), so every balloon's tail matches */
  const half = Math.min(per * 0.18, Math.max(6, (w + h) * 0.0275));
  const sB = (exitS - half + per) % per;
  const sA = (exitS + half) % per;
  const pointAt = (s: number): number[] => {
    for (let k = 0; k < n; k++) {
      const end = k + 1 < n ? cum[k + 1] : per;
      if (s >= cum[k] && s <= end) return lerpPt(pts[k], pts[(k + 1) % n], (s - cum[k]) / (segLen(k) || 1));
    }
    return pts[0];
  };
  const B = pointAt(sB), A = pointAt(sA);

  /* a bent tail: both legs curve through the bend point (the same
     construction as the ellipse family's tail) */
  const bent = !band && tail.bx != null && tail.by != null ? [cx + tail.bx, cy + tail.by] : null;
  const E = pointAt(exitS);
  const T = tiltFor(tail);
  /* outward normal of the edge the tail leaves through — a bent tail's
     opening is square to that edge */
  const eP = pts[bestI], eQ = pts[(bestI + 1) % n];
  let nrm = [eQ[1] - eP[1], -(eQ[0] - eP[0])];
  const nL = Math.hypot(nrm[0], nrm[1]) || 1;
  nrm = [nrm[0] / nL, nrm[1] / nL];
  if (nrm[0] * (E[0] - cx) + nrm[1] * (E[1] - cy) < 0) nrm = [-nrm[0], -nrm[1]];
  const leg = (from: number[], to: number[]): number[][] => {
    if (bent) {
      const edge = from === tip ? to : from;          // the base end of this leg
      const c = [bent[0] + (edge[0] - E[0]) * 0.35, bent[1] + (edge[1] - E[1]) * 0.35];
      const pts2 = legPts(from, c, to, T, 12, { n: nrm, end: from === tip ? 1 : 0 });
      pts2.pop();                                       // `to` is pushed by the caller
      if (!zigzag) return pts2;
      /* TV's lightning legs keep their kinks, riding the curve */
      const amp = Math.min(w, h) * 0.06;
      return pts2.map((p, i) => {
        const k = i === 3 ? amp : i === 7 ? -amp : 0;
        if (!k) return p;
        const q = pts2[i + 1] || to, vx = q[0] - p[0], vy = q[1] - p[1], len = Math.hypot(vx, vy) || 1;
        return [p[0] - vy / len * k, p[1] + vx / len * k];
      });
    }
    if (!zigzag) return [];
    const vx = to[0] - from[0], vy = to[1] - from[1];
    const len = Math.hypot(vx, vy) || 1;
    const nx = -vy / len, ny = vx / len;
    const amp = Math.min(w, h) * 0.06;
    return [
      [from[0] + vx * 0.35 + nx * amp, from[1] + vy * 0.35 + ny * amp],
      [from[0] + vx * 0.65 - nx * amp, from[1] + vy * 0.65 - ny * amp],
    ];
  };

  /* tail wedge — or, between joined balloons, a wide connector band curving
     through the bend point with the tilt axis as tangent */
  let out: number[][];
  if (band) {
    const E2 = pointAt(exitS);
    const bandHalf = half * 0.85;
    const g = bendGeom(tail, w / 2, h / 2, tip, E2, B, bandHalf);
    out = [
      B,
      ...bentSide(B, g.M_B, g.tipB, g.T),
      ...[...bentSide(A, g.M_A, g.tipA, g.T)].reverse(),
      A,
    ];
  } else {
    out = [B, ...leg(B, tip), tip, ...leg(tip, A), A];
  }
  const span = (sB - sA + per) % per;
  const body: [number, number][] = [];
  for (let k = 0; k < n; k++) {
    const rel = (cum[k] - sA + per) % per;
    if (rel > 1e-6 && rel < span - 1e-6) body.push([rel, k]);
  }
  body.sort((a, b) => a[0] - b[0]);
  for (const [, k] of body) out.push(pts[k]);
  return linePath(out);
}

/* ---- ellipse-family outlines with tails via angular splicing ---- */

function ellipseTailPath(
  el: BalloonEl, mode: "smooth" | "rough" | "buzz"
): string {
  const w = el.w, h = el.h, cx = w / 2, cy = h / 2, rx = w / 2, ry = h / 2;
  const tail = el.tail;
  if (!tail) {
    if (mode === "smooth") {
      return `M ${fmt(cx + rx)} ${fmt(cy)} A ${fmt(rx)} ${fmt(ry)} 0 1 1 ${fmt(cx - rx)} ${fmt(cy)} A ${fmt(rx)} ${fmt(ry)} 0 1 1 ${fmt(cx + rx)} ${fmt(cy)} Z`;
    }
    /* rough/buzz without tail: jittered ring */
    return jitterRing(el, mode, null);
  }
  if (mode !== "smooth") return jitterRing(el, mode, tail);

  const tip = [cx + tail.dx, cy + tail.dy];
  /* the bend lever steers where the tail exits the balloon — dragging it
     walks the tail base all the way around the perimeter */
  const bent0 = tail.bx != null && tail.by != null;
  /* joined connectors keep the center-ray exit (connectorBase agrees with
     it); a single tail leaves from the point nearest its aim */
  const t = el.band
    ? (bent0 ? Math.atan2(tail.by!, tail.bx!) : Math.atan2(tail.dy, tail.dx))
    : (bent0 ? ellipseFootAngle(tail.bx!, tail.by!, rx, ry) : ellipseFootAngle(tail.dx, tail.dy, rx, ry));
  /* slim, elegant tail: narrow base that tapers to a point */
  const delta = 0.11;
  const A = ellipsePt(cx, cy, rx, ry, t + delta);
  const B = ellipsePt(cx, cy, rx, ry, t - delta);
  const E = ellipsePt(cx, cy, rx, ry, t);
  const nrm = ellipseNormal(cx, cy, rx, ry, E);
  /* joined balloons: the connector is a near-parallel band, wide at both
     ends, curving through the bend point with the tilt axis as tangent */
  if (el.band) {
    const bandHalf = Math.hypot(A[0] - B[0], A[1] - B[1]) * 0.5;
    const g = bendGeom(tail, cx, cy, tip, E, B, bandHalf);
    const sideB = bentSide(B, g.M_B, g.tipB, g.T);
    const sideA = [...bentSide(A, g.M_A, g.tipA, g.T)].reverse();
    return `M ${fmt(A[0])} ${fmt(A[1])}` +
      ` A ${fmt(rx)} ${fmt(ry)} 0 1 1 ${fmt(B[0])} ${fmt(B[1])}` +
      sideB.map((p) => ` L ${fmt(p[0])} ${fmt(p[1])}`).join("") +
      sideA.map((p) => ` L ${fmt(p[0])} ${fmt(p[1])}`).join("") +
      " Z";
  }
  let mB: number[], mA: number[];
  let T: Tilt = null;
  if (tail.bx != null && tail.by != null) {
    /* user-bent tail: both edges curve through the bend point, leaning
       along the tilt axis when one is set */
    const M = [cx + tail.bx, cy + tail.by];
    mB = [M[0] + (B[0] - E[0]) * 0.35, M[1] + (B[1] - E[1]) * 0.35];
    mA = [M[0] + (A[0] - E[0]) * 0.35, M[1] + (A[1] - E[1]) * 0.35];
    T = tiltFor(tail);
  } else {
    /* gentle inward bow so the tail curves like hand-drawn lettering */
    mB = lerpPt(lerpPt(B, tip, 0.55), lerpPt(E, tip, 0.5), 0.65);
    mA = lerpPt(lerpPt(tip, A, 0.45), lerpPt(tip, E, 0.5), 0.65);
  }
  /* bent or not, the opening is square to the bubble: both legs set off
     along the normal at the exit point before they curve away */
  return `M ${fmt(A[0])} ${fmt(A[1])}` +
    ` A ${fmt(rx)} ${fmt(ry)} 0 1 1 ${fmt(B[0])} ${fmt(B[1])}` +
    legD(B, mB, tip, T, { n: nrm, end: 0 }) + legD(tip, mA, A, T, { n: nrm, end: 1 }) + " Z";
}

/* "rough": a hand-drawn outline — slow lumps around the ring (the tray
   icon's look). "sketchy": the faint second pass of the Sketchy kind, a
   near-ellipse with a little hand jitter. "buzz": the zigzag ring. */
function jitterRing(
  el: BalloonEl, mode: "rough" | "buzz" | "sketchy",
  tail: { dx: number; dy: number; bx?: number; by?: number; tx?: number; ty?: number } | null
): string {
  const w = el.w, h = el.h, cx = w / 2, cy = h / 2, rx = w / 2, ry = h / 2;
  /* the bend lever steers where the tail leaves the ring, as on a smooth
     balloon; its legs then curve through the bend point */
  const bent = tail && tail.bx != null && tail.by != null ? [cx + tail.bx, cy + tail.by] : null;
  const t = tail ? (bent ? ellipseFootAngle(tail.bx!, tail.by!, rx, ry) : ellipseFootAngle(tail.dx, tail.dy, rx, ry)) : 0;
  const delta = tail ? 0.1 : 0;
  const K = mode === "buzz" ? 40 : mode === "rough" ? 28 : 20;
  const rnd = prng(mode === "buzz" ? 77 : 13);
  /* rough: three slow waves with seeded phases — the lumps of a line
     drawn by hand, the same every render (±2.5% random jitter alone read
     as a plain ellipse: "the rough balloon doesn't work") */
  const p1 = rnd() * Math.PI * 2, p2 = rnd() * Math.PI * 2, p3 = rnd() * Math.PI * 2;
  const span = Math.PI * 2 - delta * 2;
  const pts: number[][] = [];
  for (let i = 0; i <= K; i++) {
    const a = t + delta + (i / K) * span;
    let f: number;
    if (mode === "buzz") f = i % 2 === 0 ? 1 : 0.93;
    else if (mode === "rough") f = 1 + 0.045 * Math.sin(3 * a + p1) + 0.03 * Math.sin(5 * a + p2) + 0.018 * Math.sin(8 * a + p3) + (rnd() - 0.5) * 0.02;
    else f = 1 + (rnd() - 0.5) * 0.05;
    pts.push(ellipsePt(cx, cy, rx * f, ry * f, a));
  }
  /* no tail: the ring ends where it began — the two ends sit at the same
     angle but drew different jitter, which left a visible step */
  if (!tail) pts[pts.length - 1] = pts[0];
  const tip = tail ? [cx + tail.dx, cy + tail.dy] : null;
  /* bent legs: both edges of the tail curve through the bend point */
  const E = ellipsePt(cx, cy, rx, ry, t);
  const nrm = ellipseNormal(cx, cy, rx, ry, E);
  const legs = (last: number[], first: number[]) => {
    if (!tip) return "";
    if (!bent) return ` L ${fmt(tip[0])} ${fmt(tip[1])}`;
    const mB = [bent[0] + (last[0] - E[0]) * 0.35, bent[1] + (last[1] - E[1]) * 0.35];
    const mA = [bent[0] + (first[0] - E[0]) * 0.35, bent[1] + (first[1] - E[1]) * 0.35];
    const T = tiltFor(tail);
    return legD(last, mB, tip, T, { n: nrm, end: 0 }) + legD(tip, mA, first, T, { n: nrm, end: 1 });
  };
  if (mode === "buzz") {
    return linePath(pts, false) + legs(pts[pts.length - 1], pts[0]) + " Z";
  }
  /* rough: smooth hand-drawn line through the jittered points */
  let d = `M ${fmt(pts[0][0])} ${fmt(pts[0][1])}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const mid = lerpPt(pts[i], pts[i + 1], 0.5);
    d += ` Q ${fmt(pts[i][0])} ${fmt(pts[i][1])} ${fmt(mid[0])} ${fmt(mid[1])}`;
  }
  /* the last stretch curves through the final control like the rest (a
     straight chord here skipped it and left a flat notch) */
  const last = pts[pts.length - 1], ctl = pts[pts.length - 2];
  d += ` Q ${fmt(ctl[0])} ${fmt(ctl[1])} ${fmt(last[0])} ${fmt(last[1])}`;
  d += legs(last, pts[0]);
  return d + " Z";
}

/* ---------------- open connector band (joined balloons) ---------------- */

/* Points where the connector meets the outline, for any balloon shape. */
function connectorBase(el: BalloonEl): { A: number[]; B: number[]; E: number[] } | null {
  const w = el.w, h = el.h, cx = w / 2, cy = h / 2;
  const tail = el.tail;
  if (!tail) return null;
  /* a bent band aims its opening at the OVERSHOT direction (tail.ax/ay,
     set by bandToward) so the opening walks around the bubble with the
     curve; plain bend point and straight tip are the fallbacks */
  const aim = tail.ax != null && tail.ay != null ? [cx + tail.ax, cy + tail.ay]
    : tail.bx != null && tail.by != null ? [cx + tail.bx, cy + tail.by]
    : [cx + tail.dx, cy + tail.dy];
  let pts: number[][] | null = null;
  switch (el.kind) {
    case "caption": case "square": pts = [[0, 0], [w, 0], [w, h], [0, h]]; break;
    case "rounded": pts = roundRectPts(w, h, Math.min(w, h) * 0.18, 6); break;
    case "extend": pts = roundRectPts(w, h, Math.min(w, h) / 2, 8); break;
    case "tv": pts = roundRectPts(w, h, Math.min(w, h) * 0.12, 4); break;
    case "custom": {
      const p2 = (el.pts || []).map(([nx, ny]) => [nx * w, ny * h]);
      if (p2.length >= 3) pts = p2;
      break;
    }
    default: pts = null; // ellipse family
  }
  if (!pts) {
    /* exact geometric ray-edge intersection — parametric angles skew off the
       true direction on non-circular balloons and angle the band */
    const rx = w / 2, ry = h / 2;
    const adx = aim[0] - cx, ady = aim[1] - cy;
    const aL = Math.hypot(adx, ady) || 1;
    const ux = adx / aL, uy = ady / aL;
    const rGeom = (rx * ry) / (Math.hypot(ry * ux, rx * uy) || 1);
    const E = [cx + ux * rGeom, cy + uy * rGeom];
    return { A: E, B: E, E };
  }
  /* polygon: ray exit + arc-length base (same maths as polygonWithTail) */
  const dx = aim[0] - cx, dy = aim[1] - cy;
  const dLen = Math.hypot(dx, dy);
  if (dLen < 4) return null;
  const D = [dx / dLen, dy / dLen];
  let bestI = -1, bestS = Infinity, bestU = 0;
  for (let i = 0; i < pts.length; i++) {
    const P = pts[i], Q = pts[(i + 1) % pts.length];
    const ex = Q[0] - P[0], ey = Q[1] - P[1];
    const den = D[0] * ey - D[1] * ex;
    if (Math.abs(den) < 1e-9) continue;
    const u = (D[0] * (cy - P[1]) - D[1] * (cx - P[0])) / den;
    const s = Math.abs(D[0]) > Math.abs(D[1])
      ? (P[0] + u * ex - cx) / D[0]
      : (P[1] + u * ey - cy) / D[1];
    if (u >= 0 && u <= 1 && s > 0 && s < bestS) { bestS = s; bestI = i; bestU = u; }
  }
  if (bestI < 0) return null;
  const n = pts.length;
  const cum: number[] = new Array(n);
  let per = 0;
  for (let i = 0; i < n; i++) {
    cum[i] = per;
    const q = pts[(i + 1) % n];
    per += Math.hypot(q[0] - pts[i][0], q[1] - pts[i][1]);
  }
  if (per < 8) return null;
  const segLen = (i: number) => (i + 1 < n ? cum[i + 1] : per) - cum[i];
  const exitS = cum[bestI] + bestU * segLen(bestI);
  const half = Math.min(per * 0.18, Math.max(6, (w + h) * 0.0275));
  const pointAt = (s: number): number[] => {
    s = ((s % per) + per) % per;
    for (let k = 0; k < n; k++) {
      const end = k + 1 < n ? cum[k + 1] : per;
      if (s >= cum[k] && s <= end) return lerpPt(pts[k], pts[(k + 1) % n], (s - cum[k]) / (segLen(k) || 1));
    }
    return pts[0];
  };
  const Epoly = pointAt(exitS);
  return { A: Epoly, B: Epoly, E: Epoly };
}

/* Local-coordinate midpoint of the visible connecting band, for placing the
   connector handle. The band spans from THIS balloon's edge (E) to the tip
   just inside the partner's edge, so its true middle is halfway between them —
   NOT center→tip, which the child's deep center pulls toward this balloon.
   A user bend takes over the midpoint once set. */
export function connectorMid(el: BalloonEl): [number, number] | null {
  const tail = el.tail;
  if (!tail) return null;
  const cx = el.w / 2, cy = el.h / 2;
  if (tail.bx != null && tail.by != null) return [cx + tail.bx, cy + tail.by];
  const base = connectorBase(el);
  const E = base ? base.E : [cx, cy];
  const tip = [cx + tail.dx, cy + tail.dy];
  return [(E[0] + tip[0]) / 2, (E[1] + tip[1]) / 2];
}

/* The open connector band between joined balloons. Drawn AFTER both bodies:
   the fill quad reaches a little inside this balloon and deep into the
   partner, covering both outline strokes where it crosses them, so each
   junction stays open — only the two (relatively parallel) sides get inked. */
function connectorBand(el: BalloonEl): { fill: string; edges: string } | null {
  const tail = el.tail;
  if (!tail) return null;
  const base = connectorBase(el);
  if (!base) return null;
  const { E } = base;
  const cx = el.w / 2, cy = el.h / 2;
  const tip = [cx + tail.dx, cy + tail.dy];
  const dLen = Math.hypot(tail.dx, tail.dy);
  if (dLen < 6) return null;
  /* A slim, RELATIVELY PARALLEL band (CLAUDE.md): both ends the same width,
     never a wedge. Width scales gently with the balloon but is capped, so a
     large balloon does not grow an absurdly fat connector — the old
     rr * 0.115 with a 1.3x flare read as thick and lopsided. */
  const rr = Math.hypot(E[0] - cx, E[1] - cy) || 1;
  /* half the width of the previous slim band (0.07, cap 16) — a thin neck */
  const halfW = Math.min(8, Math.max(4, rr * 0.035));
  const tipHalf = halfW;
  /* tuck the base points slightly INSIDE the outline — they sit on the
     tangent line, which floats just outside a curved edge and leaves a
     sliver gap between the side lines and the balloon outline */
  const tuck = el.strokeW * 1.5 + 2;
  const seat = (P: number[]) => {
    const vx = cx - P[0], vy = cy - P[1];
    const L = Math.hypot(vx, vy) || 1;
    return [P[0] + (vx / L) * tuck, P[1] + (vy / L) * tuck];
  };
  /* ONE centerline, then both sides are the SAME curve offset by ±halfW
     along its local normal. Offsetting one smooth line cannot cross itself
     when the band is far thinner than any bend's radius, whereas the old
     build — base points perpendicular to the straight center→tip line,
     bend points perpendicular to the tilt axis, tip points perpendicular
     to the arrival — put the two sides on different frames, and a long
     curved join twisted them over each other at the base.
     Two things still fold a band: a bend dragged right onto the balloon's
     edge (a tiny first leg skews the base width), and a hairpin bend whose
     two legs lie closer together than the band is wide. The tangent is
     therefore taken over a window as long as the band is wide, and if the
     sides STILL cross, the bend is eased back towards straight until they
     do not — a straight band can never cross. */
  const bent = tail.bx != null && tail.by != null;
  const mid = [(E[0] + tip[0]) / 2, (E[1] + tip[1]) / 2];
  const straightT = (() => { const L = Math.hypot(tip[0] - E[0], tip[1] - E[1]) || 1; return [(tip[0] - E[0]) / L, (tip[1] - E[1]) / L]; })();
  const bendT = bent ? bendGeom(tail, cx, cy, tip, E, E, 0, 0).T : straightT;
  const bendM = bent ? [cx + tail.bx!, cy + tail.by!] : mid;
  const build = (ease: number) => {
    let center: number[][];
    if (bent && ease < 1) {
      const M = [bendM[0] + (mid[0] - bendM[0]) * ease, bendM[1] + (mid[1] - bendM[1]) * ease];
      let T = [bendT[0] + (straightT[0] - bendT[0]) * ease, bendT[1] + (straightT[1] - bendT[1]) * ease];
      const tl = Math.hypot(T[0], T[1]);
      T = tl > 1e-6 ? [T[0] / tl, T[1] / tl] : straightT;
      const k1 = 0.5 * Math.hypot(E[0] - M[0], E[1] - M[1]);
      const k2 = 0.5 * Math.hypot(tip[0] - M[0], tip[1] - M[1]);
      const c1 = [M[0] - T[0] * k1, M[1] - T[1] * k1];
      const c2 = [M[0] + T[0] * k2, M[1] + T[1] * k2];
      center = [E, ...quadPts(E, c1, M), ...quadPts(M, c2, tip)];
    } else {
      /* DEAD STRAIGHT by default — no midpoint routing, no curve */
      center = [E, tip];
    }
    /* drop samples that sit on top of each other so every tangent is real */
    center = center.filter((q, i) => i === 0 || Math.hypot(q[0] - center[i - 1][0], q[1] - center[i - 1][1]) > 0.05);
    if (center.length < 2) return null;
    const n = center.length;
    const win = halfW * 1.5;
    const normalAt = (i: number): number[] => {
      let a = i, b = i;
      while (a > 0 && Math.hypot(center[i][0] - center[a][0], center[i][1] - center[a][1]) < win) a--;
      while (b < n - 1 && Math.hypot(center[b][0] - center[i][0], center[b][1] - center[i][1]) < win) b++;
      const tx = center[b][0] - center[a][0], ty = center[b][1] - center[a][1];
      const L = Math.hypot(tx, ty) || 1;
      return [-ty / L, tx / L];
    };
    const n0 = normalAt(0);
    const A = seat([E[0] + n0[0] * halfW, E[1] + n0[1] * halfW]);
    const B = seat([E[0] - n0[0] * halfW, E[1] - n0[1] * halfW]);
    const rawA: number[][] = [A], rawB: number[][] = [B];
    for (let i = 1; i < n; i++) {
      const nn = normalAt(i), q = center[i];
      const hw = i === n - 1 ? tipHalf : halfW;
      rawA.push([q[0] + nn[0] * hw, q[1] + nn[1] * hw]);
      rawB.push([q[0] - nn[0] * hw, q[1] - nn[1] * hw]);
    }
    /* a hairpin tighter than the band is wide folds the INNER side back on
       itself (the classic offset cusp) — drop every point that moves
       backwards against the centerline, so that side cuts the corner. The
       tip end always stays so the band still reaches the partner. */
    const clean = (raw: number[][]): number[][] => {
      const out: number[][] = [raw[0]];
      for (let i = 1; i < raw.length; i++) {
        const a = center[i - 1], b = center[i], last = out[out.length - 1];
        const fwd = (raw[i][0] - last[0]) * (b[0] - a[0]) + (raw[i][1] - last[1]) * (b[1] - a[1]);
        if (fwd > 0 || i === raw.length - 1) out.push(raw[i]);
      }
      return out.slice(1);
    };
    return { A, B, sideA: clean(rawA), sideB: clean(rawB) };
  };
  /* the two inked sides must never touch or cross — ease a bend that
     folds the band back towards straight until they are clear */
  const segCross = (p: number[], q: number[], r: number[], t: number[]) => {
    const o = (a: number[], b: number[], c: number[]) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
    const o1 = o(p, q, r), o2 = o(p, q, t), o3 = o(r, t, p), o4 = o(r, t, q);
    return o1 !== o2 && o3 !== o4 && o1 !== 0 && o3 !== 0;
  };
  const twisted = (g: { A: number[]; B: number[]; sideA: number[][]; sideB: number[][] }) => {
    const PA = [g.A, ...g.sideA], PB = [g.B, ...g.sideB];
    for (let i = 1; i < PA.length; i++) for (let j = 1; j < PB.length; j++) {
      if (segCross(PA[i - 1], PA[i], PB[j - 1], PB[j])) return true;
    }
    return false;
  };
  let built = build(0);
  for (const ease of [0.25, 0.5, 0.75, 1]) {
    if (!built || !twisted(built)) break;
    built = build(ease);
  }
  if (!built) return null;
  const { A, B, sideA, sideB } = built;
  const inset = Math.max(6, el.strokeW * 2);
  const inw = (P: number[]) => {
    const vx = cx - P[0], vy = cy - P[1];
    const L = Math.hypot(vx, vy) || 1;
    return [P[0] + (vx / L) * inset, P[1] + (vy / L) * inset];
  };
  const fillPts = [inw(B), B, ...sideB, ...[...sideA].reverse(), A, inw(A)];
  /* the FILL overlaps into the partner to cover its outline stroke, but the
     inked SIDE LINES must stop at the partner's outline — otherwise they
     poke into its interior as little protruding stubs */
  const pull = Math.max(8, el.strokeW * 2.5) + el.strokeW;
  const cut = (P: number[], samples: number[][]): number[][] => {
    const pts = [P, ...samples];
    let rem = pull;
    let i = pts.length - 1;
    while (i > 0 && rem > 0) {
      const a = pts[i - 1], b = pts[i];
      const segL = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (segL > rem) {
        const t = (segL - rem) / segL;
        pts[i] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        pts.length = i + 1;
        rem = 0;
      } else { rem -= segL; pts.length = i; i--; }
    }
    return pts.slice(1);
  };
  const edgeB = cut(B, sideB), edgeA = cut(A, sideA);
  const seg = (P: number[], samples: number[][]) =>
    `M ${fmt(P[0])} ${fmt(P[1])}` + samples.map((p) => ` L ${fmt(p[0])} ${fmt(p[1])}`).join("");
  return { fill: linePath(fillPts), edges: seg(B, edgeB) + " " + seg(A, edgeA) };
}

/* ---------------- main entry ---------------- */

export function balloonGeom(el: BalloonEl): BalloonGeom {
  /* joined balloons: the outline stays a plain closed shape — the connector
     is returned separately as an OPEN band drawn over both bodies */
  if (el.band && el.tail) {
    const plain = balloonGeom({ ...el, band: false, tail: null });
    const band = connectorBand(el);
    return band ? { ...plain, bandFill: band.fill, bandEdges: band.edges } : plain;
  }
  const w = el.w, h = el.h, cx = w / 2, cy = h / 2, rx = w / 2, ry = h / 2;
  const tail = el.tail;
  const tip = tail ? [cx + tail.dx, cy + tail.dy] : null;
  const padRect = (px: number, py: number): [number, number, number, number] =>
    [w * px, h * py, w * (1 - 2 * px), h * (1 - 2 * py)];
  const ellipseRect: [number, number, number, number] = [w * 0.17, h * 0.19, w * 0.66, h * 0.62];

  switch (el.kind) {
    case "caption": {
      const p = Math.max(8, Math.min(w, h) * 0.12);
      return { d: `M 0 0 H ${fmt(w)} V ${fmt(h)} H 0 Z`, textRect: [p, p, w - 2 * p, h - 2 * p], dash: null };
    }
    case "rounded": {
      const r = Math.min(w, h) * 0.18;
      return { d: linePath(roundRectPts(w, h, r, 6)), textRect: padRect(0.12, 0.14), dash: null };
    }
    case "square":
      return {
        d: polygonWithTail([[0, 0], [w, 0], [w, h], [0, h]], w, h, tail, false, !!el.band),
        textRect: padRect(0.1, 0.13), dash: null,
      };
    case "custom": {
      /* hand-drawn outline: the user's sketched polygon, tail spliced in */
      const pts = (el.pts || []).map(([nx, ny]) => [nx * w, ny * h]);
      if (pts.length < 3)
        return { d: linePath(roundRectPts(w, h, Math.min(w, h) * 0.18, 6)), textRect: padRect(0.12, 0.14), dash: null };
      const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
      const x0 = Math.min(...xs), x1 = Math.max(...xs);
      const y0 = Math.min(...ys), y1 = Math.max(...ys);
      const iw = Math.max(1, x1 - x0), ih = Math.max(1, y1 - y0);
      const textRect: [number, number, number, number] =
        [x0 + iw * 0.18, y0 + ih * 0.18, iw * 0.64, ih * 0.64];
      if (tail && el.tailStyle === "thought") {
        /* thought-bubble trail: shrinking circles from the body edge to the tip */
        const tipX = cx + tail.dx, tipY = cy + tail.dy;
        /* the bend lever steers which way the trail leaves and curves it */
        const M = tail.bx != null && tail.by != null ? [cx + tail.bx, cy + tail.by] : null;
        const aimX = M ? M[0] : tipX, aimY = M ? M[1] : tipY;
        const len = Math.hypot(aimX - cx, aimY - cy);
        let d = linePath(pts);
        if (len > 8) {
          const dirX = (aimX - cx) / len, dirY = (aimY - cy) / len;
          let edge = 0;
          for (const p of pts) {
            const proj = (p[0] - cx) * dirX + (p[1] - cy) * dirY;
            if (proj > edge) edge = proj;
          }
          const E = [cx + dirX * edge, cy + dirY * edge];
          const r0 = Math.min(w, h) * 0.085;
          const T = tiltFor(tail);
          for (let k = 0; k < 3; k++) {
            const f = (k + 0.6) / 3.2;
            /* the trail sets off square to the body (its aim ray) */
            const c = M ? legAt(E, M, [tipX, tipY], T, f, { n: [dirX, dirY], end: 0 }) : [E[0] + (tipX - E[0]) * f, E[1] + (tipY - E[1]) * f];
            d += circleSub(c[0], c[1], Math.max(2, r0 * (1 - k * 0.32)));
          }
        }
        return { d, textRect, dash: null };
      }
      return { d: polygonWithTail(pts, w, h, tail, false, !!el.band), textRect, dash: null };
    }
    case "tv":
      return {
        d: polygonWithTail(roundRectPts(w, h, Math.min(w, h) * 0.12, 4), w, h, tail, true, !!el.band),
        textRect: padRect(0.11, 0.14), dash: null,
      };
    case "extend":
      return {
        d: polygonWithTail(roundRectPts(w, h, Math.min(w, h) / 2, 8), w, h, tail, false, !!el.band),
        textRect: padRect(0.14, 0.16), dash: null,
      };
    case "cosmic": {
      /* border made of scattered ink dots around the ellipse */
      const rnd = prng(99 + Math.round(w + h));
      const k = 0.9;
      const d = `M ${fmt(cx + rx * k)} ${fmt(cy)} A ${fmt(rx * k)} ${fmt(ry * k)} 0 1 1 ${fmt(cx - rx * k)} ${fmt(cy)} A ${fmt(rx * k)} ${fmt(ry * k)} 0 1 1 ${fmt(cx + rx * k)} ${fmt(cy)} Z`;
      let deco = "";
      const N = 48;
      for (let i = 0; i < N; i++) {
        const a = (i / N) * Math.PI * 2 + rnd() * 0.1;
        const rr = 2.5 + rnd() * Math.min(w, h) * 0.038;
        const wob = 0.96 + rnd() * 0.1;
        deco += circleSub(cx + rx * wob * Math.cos(a) * 0.97, cy + ry * wob * Math.sin(a) * 0.97, rr);
      }
      return { d, deco, noStroke: true, textRect: ellipseRect, dash: null };
    }
    case "sketch": {
      /* skritchy pen: clean line plus a jittered second pass */
      return {
        d: ellipseTailPath(el, "smooth"),
        d2: jitterRing(el, "sketchy", tail),
        textRect: ellipseRect, dash: null,
      };
    }
    case "emitter": {
      /* broken concentric rings radiating outward */
      const ring = (k: number) =>
        `M ${fmt(cx + rx * k)} ${fmt(cy)} A ${fmt(rx * k)} ${fmt(ry * k)} 0 1 1 ${fmt(cx - rx * k)} ${fmt(cy)} A ${fmt(rx * k)} ${fmt(ry * k)} 0 1 1 ${fmt(cx + rx * k)} ${fmt(cy)} Z`;
      return {
        d: ring(0.88),
        d2: ring(0.74) + " " + ring(1.0),
        textRect: [w * 0.2, h * 0.24, w * 0.6, h * 0.52], dash: [26, 15],
      };
    }
    case "rough":
      return { d: ellipseTailPath(el, "rough"), textRect: ellipseRect, dash: null };
    case "buzz":
      return { d: ellipseTailPath(el, "buzz"), textRect: [w * 0.19, h * 0.21, w * 0.62, h * 0.58], dash: null };
    case "double": {
      const inner = `M ${fmt(cx + rx * 0.88)} ${fmt(cy)} A ${fmt(rx * 0.88)} ${fmt(ry * 0.88)} 0 1 1 ${fmt(cx - rx * 0.88)} ${fmt(cy)} A ${fmt(rx * 0.88)} ${fmt(ry * 0.88)} 0 1 1 ${fmt(cx + rx * 0.88)} ${fmt(cy)} Z`;
      return { d: ellipseTailPath(el, "smooth"), d2: inner, textRect: [w * 0.19, h * 0.21, w * 0.62, h * 0.58], dash: null };
    }
    case "thought": {
      const K = 14;
      const brx = rx * 0.88, bry = ry * 0.88;
      const crx = rx * 1.1, cry = ry * 1.1;
      const p0 = ellipsePt(cx, cy, brx, bry, 0);
      let d = `M ${fmt(p0[0])} ${fmt(p0[1])}`;
      for (let i = 0; i < K; i++) {
        const a1 = ((i + 1) / K) * Math.PI * 2;
        const am = ((i + 0.5) / K) * Math.PI * 2;
        const p1 = ellipsePt(cx, cy, brx, bry, a1);
        const c = ellipsePt(cx, cy, crx, cry, am);
        d += ` Q ${fmt(c[0])} ${fmt(c[1])} ${fmt(p1[0])} ${fmt(p1[1])}`;
      }
      d += " Z";
      if (tip && tail) {
        const t = tail.bx != null && tail.by != null
          ? ellipseFootAngle(tail.bx, tail.by, rx, ry)
          : ellipseFootAngle(tail.dx, tail.dy, rx, ry);
        const E = ellipsePt(cx, cy, rx, ry, t);
        const base = Math.min(w, h);
        const M = tail.bx != null && tail.by != null ? [cx + tail.bx, cy + tail.by] : null;
        const T = tiltFor(tail);
        const nrm = ellipseNormal(cx, cy, rx, ry, E);
        ([[0.32, 0.085], [0.62, 0.055], [0.88, 0.035]] as const).forEach(([f, rf]) => {
          /* trail sets off square to the body, follows the bend point when
             set, leaning along the tilt */
          const c = M ? legAt(E, M, tip, T, f, { n: nrm, end: 0 }) : lerpPt(E, tip, f);
          d += circleSub(c[0], c[1], Math.max(3, base * rf));
        });
      }
      return { d, textRect: [w * 0.18, h * 0.18, w * 0.64, h * 0.64], dash: null };
    }
    case "shout": case "burst2": {
      const dense = el.kind === "burst2";
      const N = dense ? 18 : 11;
      const innerF = dense ? 0.68 : 0.74;
      const irx = rx * innerF, iry = ry * innerF;
      const wob = dense ? [1, 0.97] : [1, 0.96, 1.02];
      /* the bend lever picks which spike becomes the tail (walks it round
         the burst) and curves the spike's legs through the bend point */
      const bent = tail && tail.bx != null && tail.by != null ? [cx + tail.bx, cy + tail.by] : null;
      const tAng = tail ? (bent ? ellipseFootAngle(tail.bx!, tail.by!, rx, ry) : ellipseFootAngle(tail.dx, tail.dy, rx, ry)) : null;
      let tailIdx = -1, best = 1e9;
      const pts: number[][] = [];
      for (let j = 0; j < N * 2; j++) {
        const th = (j / (N * 2)) * Math.PI * 2;
        if (j % 2 === 0) {
          const k = wob[(j / 2) % wob.length];
          pts.push(ellipsePt(cx, cy, rx * k, ry * k, th));
          if (tAng !== null) {
            const dd = Math.abs(Math.atan2(Math.sin(th - tAng), Math.cos(th - tAng)));
            if (dd < best) { best = dd; tailIdx = j; }
          }
        } else {
          pts.push(ellipsePt(cx, cy, irx, iry, th));
        }
      }
      let d: string;
      if (tailIdx >= 0 && tip) {
        const E = pts[tailIdx];
        pts[tailIdx] = tip;
        if (bent) {
          const n = pts.length;
          const B = pts[(tailIdx - 1 + n) % n], A = pts[(tailIdx + 1) % n];
          const mB = [bent[0] + (B[0] - E[0]) * 0.35, bent[1] + (B[1] - E[1]) * 0.35];
          const mA = [bent[0] + (A[0] - E[0]) * 0.35, bent[1] + (A[1] - E[1]) * 0.35];
          const T = tiltFor(tail);
          /* the spike sets off radially, square to the burst */
          const nrm = ellipseNormal(cx, cy, rx, ry, E);
          /* walk the polygon so the tail's two legs are the curved segments */
          d = "";
          for (let k = 0; k < n; k++) {
            const i = (tailIdx + 1 + k) % n;      // start just AFTER the tip
            const p = pts[i];
            if (k === 0) d += `M ${fmt(p[0])} ${fmt(p[1])}`;
            else if (i === tailIdx) d += legD(B, mB, p, T, { n: nrm, end: 0 });
            else d += ` L ${fmt(p[0])} ${fmt(p[1])}`;
          }
          d += legD(tip, mA, A, T, { n: nrm, end: 1 }) + " Z";
        } else d = linePath(pts);
      } else d = linePath(pts);
      return {
        d,
        textRect: dense ? [w * 0.24, h * 0.24, w * 0.52, h * 0.52] : [w * 0.22, h * 0.22, w * 0.56, h * 0.56],
        dash: null,
      };
    }
    case "whisper":
      return { d: ellipseTailPath(el, "smooth"), textRect: ellipseRect, dash: [10, 9] };
    case "speech": default:
      return { d: ellipseTailPath(el, "smooth"), textRect: ellipseRect, dash: null };
  }
}
