/* Envelope warp for lettering.

   Eight control points — four corners and the midpoint of each edge — define a
   patch. The corners pin it, the midpoints bow their edge, so the boundary can
   curve rather than only skew. Everything inside is a Coons patch across those
   four boundary curves.

   That is not expressible as a CSS transform, so warped lettering is rendered
   through a canvas in BOTH the editor and the export — one implementation, and
   therefore identical on screen and in print.

   Points are stored in units of the element box so a warp survives resizing. */

export type Pt = [number, number];
/** [nw, ne, se, sw, topMid, rightMid, bottomMid, leftMid] */
export type Warp = Pt[];

export const FLAT: Warp = [
  [0, 0], [1, 0], [1, 1], [0, 1],
  [0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5],
];

export const isWarped = (w?: Warp | null) =>
  !!w && w.length === 8 && w.some((p, i) => Math.abs(p[0] - FLAT[i][0]) > 1e-4 || Math.abs(p[1] - FLAT[i][1]) > 1e-4);

/* Each handle displaces the box, and its influence falls off to nothing at the
   far side: pulling the bottom edge bows the bottom and leaves the top exactly
   where it was. A Coons patch would instead reshape the whole block, which is
   not what dragging one edge should mean. */
const bump = (t: number) => 4 * t * (1 - t);   // 0 at both ends, 1 at the middle

/** (u,v) in the unit square → a point in the warped patch, in box units. */
export function warpPoint(w: Warp, u: number, v: number): Pt {
  let x = u, y = v;
  for (let i = 0; i < 8; i++) {
    const dx = w[i][0] - FLAT[i][0], dy = w[i][1] - FLAT[i][1];
    if (!dx && !dy) continue;
    let k: number;
    switch (i) {
      case 0: k = (1 - u) * (1 - v); break;          // nw
      case 1: k = u * (1 - v); break;                // ne
      case 2: k = u * v; break;                      // se
      case 3: k = (1 - u) * v; break;                // sw
      case 4: k = bump(u) * (1 - v); break;          // top edge
      case 5: k = bump(v) * u; break;                // right edge
      case 6: k = bump(u) * v; break;                // bottom edge
      default: k = bump(v) * (1 - u); break;         // left edge
    }
    x += dx * k; y += dy * k;
  }
  return [x, y];
}

/** warpPoint, carried on past the unit square in a straight line: the
    margin around the box (a glow, a shadow, an outline, a letter taller
    than its box) follows the edge it hangs off instead of being cut away. */
export function warpPointExt(w: Warp, u: number, v: number): Pt {
  const uc = Math.min(1, Math.max(0, u)), vc = Math.min(1, Math.max(0, v));
  const p = warpPoint(w, uc, vc);
  if (uc === u && vc === v) return p;
  const e = 1e-3;
  let [x, y] = p;
  if (u !== uc) {
    const s = uc === 0 ? 1 : -1, q = warpPoint(w, uc + s * e, vc);
    x += ((u - uc) * (q[0] - p[0])) / (s * e); y += ((u - uc) * (q[1] - p[1])) / (s * e);
  }
  if (v !== vc) {
    const s = vc === 0 ? 1 : -1, q = warpPoint(w, uc, vc + s * e);
    x += ((v - vc) * (q[0] - p[0])) / (s * e); y += ((v - vc) * (q[1] - p[1])) / (s * e);
  }
  return [x, y];
}

/** Bounds of the warped patch in element units — a warp can spill outside the box. */
export function warpBounds(w: Warp): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i <= 12; i++) {
    for (let k = 0; k <= 12; k++) {
      const [x, y] = warpPoint(w, i / 12, k / 12);
      if (x < x0) x0 = x; if (y < y0) y0 = y;
      if (x > x1) x1 = x; if (y > y1) y1 = y;
    }
  }
  return { x0, y0, x1, y1 };
}

/** How much the envelope MAGNIFIES the flat block at its most stretched
    point (1 = never larger than the box). The flat raster is rendered this
    many times larger, so a stretched cell still has at least one source
    pixel per output pixel — sampling a box-sized raster through a warp
    that doubled a word's width is what made warped SFX pixelate. */
export function warpStretch(w: Warp): number {
  let s = 1;
  const G = 16;
  for (let i = 0; i <= G; i++) {
    for (let k = 0; k <= G; k++) {
      const p = warpPoint(w, i / G, k / G);
      if (i < G) { const q = warpPoint(w, (i + 1) / G, k / G); s = Math.max(s, Math.hypot(q[0] - p[0], q[1] - p[1]) * G); }
      if (k < G) { const q = warpPoint(w, i / G, (k + 1) / G); s = Math.max(s, Math.hypot(q[0] - p[0], q[1] - p[1]) * G); }
    }
  }
  return Number.isFinite(s) ? s : 1;
}

/** Mesh density for a block drawn `w`×`h` output pixels: about one cell per
    12px, 20 at least, 64 at most — a wide SFX through 20 cells showed the
    curve as a chain of straight pieces (the "distortion"). */
export function warpCells(w: number, h: number): number {
  return Math.max(20, Math.min(64, Math.ceil(Math.max(w, h) / 12)));
}

/** Draw `src` through the warp. `src` covers the unwarped box plus a margin
    of `mu` box-widths left and right and `mv` box-heights above and below
    (0 = the box alone); the margin is carried along by warpPointExt.
    `res` is how many device pixels one unit of `ctx` covers (the export's
    page scale; 1 when the context is already in pixels). */
export function drawWarped(
  ctx: CanvasRenderingContext2D, src: CanvasImageSource,
  sw: number, sh: number, warp: Warp, w: number, h: number, N = warpCells(w, h),
  mu = 0, mv = 0, res = 1,
) {
  const pts: Pt[][] = [];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i <= N; i++) {
    pts.push([]);
    for (let k = 0; k <= N; k++) {
      const p = warpPointExt(warp, -mu + (i / N) * (1 + 2 * mu), -mv + (k / N) * (1 + 2 * mv));
      const q: Pt = [p[0] * w, p[1] * h];
      pts[i].push(q);
      if (q[0] < x0) x0 = q[0]; if (q[1] < y0) y0 = q[1];
      if (q[0] > x1) x1 = q[0]; if (q[1] > y1) y1 = q[1];
    }
  }
  if (!Number.isFinite(x0 + y0 + x1 + y1)) return;
  x0 = Math.floor(x0) - 2; y0 = Math.floor(y0) - 2; x1 = Math.ceil(x1) + 2; y1 = Math.ceil(y1) + 2;
  /* The mesh is assembled on its OWN transparent canvas and laid onto the
     page in one piece. Each cell is clipped to its exact quad — neighbours
     share their edges point for point — and ADDED ("lighter"): along a
     shared edge one cell covers a pixel by c and its neighbour by 1 − c,
     so the two always sum to the whole pixel. No seam, and nothing is
     painted twice.
     The cells used to overlap by a hair and paint over one another. That
     hid the seams of solid letters, but every soft pixel in the overlap
     was laid down twice: shadows and glows on warped lettering came out
     cross-hatched with the mesh. */
  const r = Math.min(res, 8192 / Math.max(1, x1 - x0, y1 - y0));
  const mesh = document.createElement("canvas");
  mesh.width = Math.max(1, Math.ceil((x1 - x0) * r)); mesh.height = Math.max(1, Math.ceil((y1 - y0) * r));
  const m = mesh.getContext("2d");
  if (!m) return;
  m.imageSmoothingEnabled = true;
  try { m.imageSmoothingQuality = "high"; } catch { /* older engines */ }
  m.globalCompositeOperation = "lighter";
  /* each piece is drawn a little larger than its cell, so the clip never
     meets the piece's own soft edge; measured in SOURCE pixels (always
     more than two output pixels) */
  const pad = 1 + Math.max(1, sw / Math.max(1, w * (1 + 2 * mu) * r), sh / Math.max(1, h * (1 + 2 * mv) * r)) * 2;
  const cw = sw / N, ch = sh / N;
  for (let i = 0; i < N; i++) {
    for (let k = 0; k < N; k++) {
      const sx = i * cw, sy = k * ch;
      const p00 = pts[i][k], p10 = pts[i + 1][k], p01 = pts[i][k + 1], p11 = pts[i + 1][k + 1];
      const ax = (p10[0] - p00[0]) / cw, ay = (p10[1] - p00[1]) / cw;
      const bx = (p01[0] - p00[0]) / ch, by = (p01[1] - p00[1]) / ch;
      if (!Number.isFinite(ax) || !Number.isFinite(by)) continue;
      m.save();
      m.setTransform(r, 0, 0, r, -x0 * r, -y0 * r);
      m.beginPath();
      m.moveTo(p00[0], p00[1]); m.lineTo(p10[0], p10[1]); m.lineTo(p11[0], p11[1]); m.lineTo(p01[0], p01[1]);
      m.closePath();
      m.clip();
      m.transform(ax, ay, bx, by, p00[0] - ax * sx - bx * sy, p00[1] - ay * sx - by * sy);
      m.drawImage(src, sx - pad, sy - pad, cw + pad * 2, ch + pad * 2,
        sx - pad, sy - pad, cw + pad * 2, ch + pad * 2);
      m.restore();
    }
  }
  ctx.imageSmoothingEnabled = true;
  try { ctx.imageSmoothingQuality = "high"; } catch { /* older engines */ }
  ctx.drawImage(mesh, x0, y0, x1 - x0, y1 - y0);
}
