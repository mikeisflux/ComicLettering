/* Where a balloon's BODY outline really is, for any shape — and the
   connector band's aim at its partner, which needs it.

   The band used to treat every balloon as a full ellipse at both ends.
   Into a burst or a thought cloud (bodies that sit INSIDE that ellipse)
   it stopped short in mid-air; into a square or rounded box (bodies that
   reach PAST it) its inked sides ran on into the box. A turned partner
   was measured as if it were upright. */
import type { BalloonEl } from "./model";

type Body = Pick<BalloonEl, "kind" | "w" | "h" | "pts">;
const rot = (x: number, y: number, deg: number): [number, number] => {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return [x * c - y * s, x * s + y * c];
};

export function roundRectPts(w: number, h: number, r: number, seg = 5): number[][] {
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

/* the body as a polygon, for the kinds that are not a plain ellipse — the
   SAME numbers balloonGeom draws them with (keep the two in step) */
function bodyPoly(el: Body): number[][] | null {
  const w = el.w, h = el.h, cx = w / 2, cy = h / 2, rx = w / 2, ry = h / 2;
  const at = (k: number, th: number) => [cx + rx * k * Math.cos(th), cy + ry * k * Math.sin(th)];
  switch (el.kind) {
    case "caption": case "square": return [[0, 0], [w, 0], [w, h], [0, h]];
    case "rounded": return roundRectPts(w, h, Math.min(w, h) * 0.18, 6);
    case "extend": return roundRectPts(w, h, Math.min(w, h) / 2, 8);
    case "tv": return roundRectPts(w, h, Math.min(w, h) * 0.12, 4);
    case "custom": {
      const p = (el.pts || []).map(([nx, ny]) => [nx * w, ny * h]);
      return p.length >= 3 ? p : null;
    }
    case "thought": {
      /* fourteen scallops: cusps at 0.88 of the ellipse, bulging to ~0.99 */
      const K = 14, S = 6, pts: number[][] = [];
      for (let i = 0; i < K; i++) {
        const p0 = at(0.88, (i / K) * Math.PI * 2), p1 = at(0.88, ((i + 1) / K) * Math.PI * 2);
        const c = at(1.1, ((i + 0.5) / K) * Math.PI * 2);
        for (let s = 0; s < S; s++) {
          const t = s / S, u = 1 - t;
          pts.push([u * u * p0[0] + 2 * u * t * c[0] + t * t * p1[0], u * u * p0[1] + 2 * u * t * c[1] + t * t * p1[1]]);
        }
      }
      return pts;
    }
    case "shout": case "burst2": {
      const dense = el.kind === "burst2";
      const N = dense ? 18 : 11, innerF = dense ? 0.68 : 0.74;
      const wob = dense ? [1, 0.97] : [1, 0.96, 1.02];
      const pts: number[][] = [];
      for (let j = 0; j < N * 2; j++) {
        const th = (j / (N * 2)) * Math.PI * 2;
        pts.push(j % 2 === 0 ? at(wob[(j / 2) % wob.length], th) : at(innerF, th));
      }
      return pts;
    }
    default: return null;
  }
}

/* Distance from the balloon's center to its body outline along the unit
   direction (ux, uy), in the balloon's own frame. With `spread`, the
   SHALLOWEST reading across a band that wide: on a burst the outline
   zigzags under the band, and the band must reach the deepest notch it
   spans or its fill leaves the notch's outline showing. */
export function bodyRadius(el: Body, ux: number, uy: number, spread = 0): number {
  const cx = el.w / 2, cy = el.h / 2, rx = el.w / 2, ry = el.h / 2;
  const poly = bodyPoly(el);
  const k = el.kind === "cosmic" ? 0.9 : el.kind === "emitter" ? 0.88 : 1;
  const one = (dx: number, dy: number): number => {
    const ell = (k * rx * ry) / (Math.hypot(ry * dx, rx * dy) || 1);
    if (!poly) return ell;
    let best = Infinity;
    for (let i = 0; i < poly.length; i++) {
      const P = poly[i], Q = poly[(i + 1) % poly.length];
      const ex = Q[0] - P[0], ey = Q[1] - P[1];
      const den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-9) continue;
      const u = (dx * (cy - P[1]) - dy * (cx - P[0])) / den;
      if (u < 0 || u > 1) continue;
      const s = Math.abs(dx) > Math.abs(dy) ? (P[0] + u * ex - cx) / dx : (P[1] + u * ey - cy) / dy;
      if (s > 0 && s < best) best = s;
    }
    return Number.isFinite(best) ? best : ell;
  };
  const r0 = one(ux, uy);
  if (!spread) return r0;
  const d = Math.atan2(spread, Math.max(1, r0));
  let r = r0;
  for (const f of [-1, -0.5, 0.5, 1]) {
    const c = Math.cos(f * d), s = Math.sin(f * d);
    r = Math.min(r, one(ux * c - uy * s, ux * s + uy * c));
  }
  return r;
}

/* the widest a connector band gets (see connectorBand's halfW) */
export const BAND_HALF = 8;

/* the partner's outline distance along a PAGE-frame direction from its
   center: turned (and flipped) into the partner's own frame first */
function partnerRadius(to: BalloonEl, px: number, py: number): number {
  let [lx, ly] = rot(px, py, -(to.rot || 0));
  if (to.flipH) lx = -lx;
  if (to.flipV) ly = -ly;
  return bodyRadius(to, lx, ly, BAND_HALF);
}

/* The band tail of `from`, aimed at its partner `to`: edge to edge, the tip
   seated just inside the partner's outline. `keep` carries a user's bend. */
export function bandToward(from: BalloonEl, to: BalloonEl, keep?: BalloonEl["tail"]): BalloonEl["tail"] {
  const fcx = from.x + from.w / 2, fcy = from.y + from.h / 2;
  const pcx = to.x + to.w / 2, pcy = to.y + to.h / 2;
  const prx = to.w / 2;
  const seatIn = Math.max(8, to.strokeW * 2.5);
  const [dx, dy] = rot(pcx - fcx, pcy - fcy, -from.rot);
  /* edge-to-edge: the band ends just INSIDE the partner's near edge — never
     at its center — so the open band spans balloon edge to balloon edge and
     its inked sides can't run across the partner's body */
  const dist = Math.hypot(dx, dy) || 1;
  const ux = dx / dist, uy = dy / dist;
  const rr = partnerRadius(to, (fcx - pcx) / dist, (fcy - pcy) / dist);
  const tipDist = Math.max(dist * 0.3, dist - rr + seatIn);
  const t: NonNullable<BalloonEl["tail"]> = { dx: Math.round(ux * tipDist), dy: Math.round(uy * tipDist) };
  if (keep && keep.bx != null && keep.by != null) {
    /* Keep the user's curve generously — the connector is meant to sweep into
       wide graceful arcs around BOTH bubbles (dragging the bend far out to
       one side walks the band's openings around them), so the limits are
       size-aware: with close bubbles the axis length is tiny, and bounding
       by it alone collapsed the curve the moment the bend left the straight
       line. Only a truly runaway bend (flung balloon-widths away — stale
       data after big layout moves) resets to the clean midpoint. */
    const len = Math.hypot(dx, dy) || 1;
    const along = (keep.bx * dx + keep.by * dy) / len;      // projection on the axis
    const perp = Math.abs(keep.bx * dy - keep.by * dx) / len; // sideways deviation
    const reach = Math.max(len, (from.w + from.h) / 2, (to.w + to.h) / 2);
    if (along > -reach && along < len + reach && perp <= reach * 2.5) {
      t.bx = keep.bx; t.by = keep.by; t.tx = keep.tx; t.ty = keep.ty;
      /* Both openings must WALK AROUND their bubbles as the curve sweeps —
         and slightly PAST the plain center→bend ray (matching the Comic
         Life 3 reference): at a wide extension the band should wrap around
         each bubble and arrive hugging it, not meet it head-on. The
         overshoot factor rotates each opening beyond the radial direction,
         capped so it can never walk to the bubble's far side. */
      const OVER = 1.35, CAP = 2.0;   // radians ≈ 115°
      const swing = (base: number, toward: number) => {
        let d = toward - base;
        while (d > Math.PI) d -= 2 * Math.PI;
        while (d < -Math.PI) d += 2 * Math.PI;
        return base + Math.max(-CAP, Math.min(CAP, d * OVER));
      };
      /* THIS balloon's opening: overshot from the partner axis toward the
         bend (local frame) — read by connectorBase via tail.ax/ay */
      const aAim = swing(Math.atan2(dy, dx), Math.atan2(keep.by, keep.bx));
      const aimLen = Math.max(100, Math.hypot(keep.bx, keep.by));
      t.ax = Math.cos(aAim) * aimLen;
      t.ay = Math.sin(aAim) * aimLen;
      /* The tip must stay CONNECTED to the partner's edge as the curve
         sweeps: seat it on the partner's outline along the overshot
         direction (page frame), so the attach point walks around the
         partner with the curve instead of staying pinned. */
      const [bpx, bpy] = rot(keep.bx, keep.by, from.rot);   // bend, page frame
      const bendPX = fcx + bpx, bendPY = fcy + bpy;
      const eLen = Math.hypot(bendPX - pcx, bendPY - pcy);
      if (eLen > 4) {
        const aSeat = swing(
          Math.atan2(fcy - pcy, fcx - pcx),
          Math.atan2(bendPY - pcy, bendPX - pcx));
        const ex = Math.cos(aSeat), ey = Math.sin(aSeat);
        const rEdge = partnerRadius(to, ex, ey);
        const r = Math.max(prx * 0.25, rEdge - seatIn);
        const tipPX = pcx + ex * r, tipPY = pcy + ey * r;
        const [ldx, ldy] = rot(tipPX - fcx, tipPY - fcy, -from.rot);
        t.dx = Math.round(ldx); t.dy = Math.round(ldy);
      }
    } else {
      t.bx = Math.round(dx / 2); t.by = Math.round(dy / 2);   // reset to midpoint
    }
  }
  return t;
}
