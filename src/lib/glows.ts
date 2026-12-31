/* Lettering glows — a colored halo thrown off the letterforms.

   Each glow is a small ramp rather than one color: a hot core close to the
   ink, cooling as it spreads. That is what reads as a glow rather than as a
   flat colored shadow, and it is built by stacking passes from widest and
   coolest to tightest and hottest.

   The DOM editor stacks drop-shadow() filters; the canvas exporter stamps the
   same passes with shadowColor/shadowBlur, so the two match. */

export interface Glow {
  k: string;
  label: string;
  /** ramp from the outer edge inwards */
  ramp: string[];
  /** spread as a fraction of the type size */
  spread: number;
  /** lightning: forked filaments crackle off the letter edges in this
      color (the ramp's last stop is their hot core) — see lightning.ts */
  bolt?: string;
}

export const GLOWS: Glow[] = [
  { k: "none",    label: "No glow",    ramp: [], spread: 0 },
  { k: "hotpink", label: "Hot Pink",   ramp: ["#8a0046", "#e00c7a", "#ff8ad0"], spread: 0.30 },
  { k: "electric",label: "Electric",   ramp: ["#00307a", "#0d7cff", "#a8f0ff"], spread: 0.30 },
  /* the purple runs from deep violet through the base purple up to white
     at the hot edge; the bolts carry the same purple with white cores */
  { k: "lightning", label: "Lightning ⚡", ramp: ["#6a08b8", "#b20af5", "#ffffff"], spread: 0.15, bolt: "#b20af5" },
  { k: "radio",   label: "Radioactive",ramp: ["#1f5c00", "#7fd400", "#f4ff8a"], spread: 0.32 },
  { k: "inferno", label: "Inferno",    ramp: ["#7a0b00", "#ff5a00", "#ffe14d"], spread: 0.30 },
  { k: "violet",  label: "Arcane",     ramp: ["#33006b", "#8a2be2", "#e6c8ff"], spread: 0.30 },
  { k: "ghost",   label: "Ghost",      ramp: ["#1f4a6b", "#5fbce8", "#ffffff"], spread: 0.34 },
  { k: "ember",   label: "Ember",      ramp: ["#5c1000", "#d1400a", "#ffb36e"], spread: 0.26 },
  { k: "toxic",   label: "Toxic",      ramp: ["#0a3320", "#2fa855", "#d8ff8a"], spread: 0.30 },
  { k: "ice",     label: "Ice",        ramp: ["#0e3a6b", "#3fa8e8", "#ffffff"], spread: 0.28 },
  { k: "gold",    label: "Gold",       ramp: ["#6b4400", "#e0a800", "#fff3b8"], spread: 0.26 },
  { k: "acid",    label: "Acid",       ramp: ["#2a5c00", "#a8e000", "#f7ffb0"], spread: 0.34 },
  { k: "blood",   label: "Blood",      ramp: ["#3a0004", "#a80010", "#ff6a72"], spread: 0.28 },
  { k: "cyan",    label: "Cyan Burn",  ramp: ["#00464a", "#00c8c8", "#c8ffff"], spread: 0.30 },
  { k: "sodium",  label: "Street Lamp",ramp: ["#5c2e00", "#e08a00", "#ffe0a8"], spread: 0.24 },
  { k: "shadow",  label: "Dark Aura",  ramp: ["#000000", "#1a1a2e", "#4a4a72"], spread: 0.30 },
];

export const glowByKey = (k?: string) => GLOWS.find((g) => g.k === k) ?? GLOWS[0];

/** the "type size" a balloon's shape glow scales from — a third of its
    shorter side, so a big bubble throws a bigger halo than a small one */
export const shapeGlowSize = (w: number, h: number) => Math.max(24, Math.min(w, h) * 0.35);

/** passes from widest/coolest to tightest/hottest */
export function glowPasses(key: string | undefined, size: number, strength = 1): { color: string; blur: number }[] {
  const g = glowByKey(key);
  if (!g.ramp.length || strength <= 0) return [];
  const base = size * g.spread * strength;
  return g.ramp.map((color, i) => ({
    color,
    /* the ramp runs outer → inner, so the radius shrinks as it heats up */
    blur: Math.max(1, base * (1 - (i / g.ramp.length) * 0.72)),
  }));
}

/** CSS filter chain for the DOM editor */
export function glowFilter(key: string | undefined, size: number, strength = 1): string {
  return glowPasses(key, size, strength)
    .map((p) => `drop-shadow(0 0 ${p.blur.toFixed(1)}px ${p.color})`)
    .join(" ");
}

/* ---------------- canvas side (export, thumbnails, raster lettering) ---- */

type Pass = { color: string; blur: number };

/** The canvas counterpart of glowFilter — the SAME compounding the CSS
    chain does. A chain of drop-shadow() filters is applied left to right
    and each one shadows the WHOLE result so far (the ink plus every
    earlier shadow), so the halo builds up and spreads with each pass.
    Stamping each pass from the bare ink gave the export a thin rim a
    fraction of the editor's cloud — glows "not exporting". `ink` is a
    scratch canvas holding the bare lettering or shape in device pixels
    with room around it (see glowReach); `k` is device pixels per page
    unit. Returns the composite — ink with the halo under it — the same
    size as `ink`. */
export function glowChain(ink: HTMLCanvasElement, passes: Pass[], k: number): HTMLCanvasElement {
  let layer = ink;
  for (const p of passes) {
    const next = document.createElement("canvas");
    next.width = ink.width; next.height = ink.height;
    const c = next.getContext("2d");
    if (!c) return layer;
    c.shadowColor = p.color;
    /* Blink and Gecko both blur drop-shadow(… Bpx) with a Gaussian whose
       standard deviation is B itself (measured, and in Gecko's
       CSSFilterInstance::SetAttributesForDropShadow), while canvas
       shadowBlur = B means a standard deviation of B/2 — so the canvas
       value is doubled. shadowBlur is in device pixels whatever the
       transform. */
    c.shadowBlur = p.blur * 2 * k;
    c.drawImage(layer, 0, 0);
    layer = next;
  }
  return layer;
}

/** how far (in page units) the compounded halo can reach past the ink: a
    shadow of a shadow blurs in quadrature (σ² adds), and past ~2.6σ of
    the widest route nothing is left to see. Generous pads cost real
    memory — a page-size SFX at print DPI pads four scratch canvases. */
export const glowReach = (passes: { blur: number }[]) => Math.sqrt(passes.reduce((s, p) => s + p.blur * p.blur, 0)) * 2.6;

/** How far a balloon's ink reaches past its outline bounds: the shape glow,
    the outline's half width, the drop shadow. The bleed-line tests add it —
    a glowing balloon sitting just inside the trim sent its halo out through
    the bleed to the sheet edge, because only the bare outline was tested. */
export function balloonHalo(el: { glow?: string; glowW?: number; w: number; h: number; strokeW: number; shadow?: boolean }): number {
  const g = el.glow && el.glow !== "none" ? glowReach(glowPasses(el.glow, shapeGlowSize(el.w, el.h), el.glowW ?? 1)) : 0;
  return Math.max(g, el.shadow ? 28 : 0) + el.strokeW / 2;
}
/** …and lettering: its glow, outline and shadow */
export function textHalo(ts: { glow?: string; glowW?: number; size: number; outlineW: number; shadow?: boolean }): number {
  const g = ts.glow && ts.glow !== "none" ? glowReach(glowPasses(ts.glow, ts.size, ts.glowW ?? 1)) : 0;
  return Math.max(g, ts.shadow ? ts.size * 0.17 : 0) + ts.outlineW / 2;
}

/** Bounds of an SVG path string in its own coordinates. Path2D has no
    bounds API; a hidden <path> in the document gives them (a detached
    element's getBBox is empty in some engines). */
let bboxPath: SVGPathElement | null = null;
export function pathBounds(d: string): { x: number; y: number; w: number; h: number } {
  if (typeof document === "undefined") return { x: 0, y: 0, w: 0, h: 0 };
  if (!bboxPath || !bboxPath.isConnected) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("style", "position:absolute;left:-9999px;top:0;width:0;height:0;overflow:hidden;pointer-events:none");
    bboxPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
    svg.appendChild(bboxPath);
    document.body.appendChild(svg);
  }
  bboxPath.setAttribute("d", d);
  const b = bboxPath.getBBox();
  return { x: b.x, y: b.y, w: b.width, h: b.height };
}
