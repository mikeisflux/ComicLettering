/* Oval lettering — words that wrap to the balloon's SHAPE.

   A word balloon's words used to live in a rectangle inscribed in the
   oval, so the top line all but touched the outline while the lines at
   mid-height stopped far short of the sides: "an awful lot of wasted
   space on the edge". Hand lettering wraps to the oval — short lines at
   the top and bottom, the longest across the middle, one even margin all
   the way round. This module lays that out, and BOTH renderers use it
   (the editor's OvalText and the export's drawStyledText/drawRichText),
   so the line breaks match by construction.

   The layout: the balloon's ellipse inset by one margin is the oval the
   line boxes must fit in. Each line's width is the oval's chord at the
   narrower of its two edges. The block is centered on the oval, so the
   widths depend on how many lines there are, which depends on the widths
   — fitLines iterates the line count to a fixed point. */
import type { BalloonEl, TextRun, TextStyle } from "./model";

export interface Oval { cx: number; cy: number; rx: number; ry: number }

/* how much of each kind's box its clear interior fills (a thought cloud's
   bumps ride OUTSIDE its 0.88 base ellipse; a burst's inner points sit at
   0.74 / 0.68 of the radius) */
const INNER: Partial<Record<BalloonEl["kind"], number>> = {
  speech: 1, whisper: 1, sketch: 1, rough: 0.92, buzz: 0.96,
  double: 0.88, emitter: 0.88, thought: 0.88, cosmic: 0.9,
  shout: 0.74, burst2: 0.68,
};
export const hasOvalText = (kind: BalloonEl["kind"]) => kind in INNER;

/* The oval the words wrap into, in balloon-local coordinates: the body's
   ellipse inset by one uniform margin — the same gap above the top line,
   beside the widest line and under the last. */
export function textOval(el: Pick<BalloonEl, "kind" | "w" | "h" | "strokeW" | "ts">): Oval | null {
  const k = INNER[el.kind];
  if (!k) return null;
  const margin = Math.min(el.w, el.h) * 0.075 + el.strokeW * 0.5 + el.ts.size * 0.12;
  const rx = (el.w / 2) * k - margin, ry = (el.h / 2) * k - margin;
  return { cx: el.w / 2, cy: el.h / 2, rx: Math.max(4, rx), ry: Math.max(4, ry) };
}

/* The oval's bounding box [x, y, w, h] — the box the lettering block is
   laid out in. BOTH renderers use it as the text box of an oval balloon
   (the editor's .txt div, the export's rect), so everything that is
   measured from "the text box" agrees: the gradient's span, the brush
   mask, the glow/brush scratch canvas. The inscribed textRect is narrower
   than the oval's middle lines — a scratch or mask sized to it cut the
   ends off them. */
export const ovalBox = (o: Oval): [number, number, number, number] => [o.cx - o.rx, o.cy - o.ry, 2 * o.rx, 2 * o.ry];

/* chord width of the oval at height y, clamped so a block taller than the
   oval still wraps to sensible (if overflowing) widths rather than one
   word per line */
function chordAt(o: Oval, y: number): number {
  const a = Math.abs((y - o.cy) / o.ry);
  /* a line box past the oval's top or bottom (the block overflows): give
     it a generous chord so the spill reads as lines, not a word column */
  if (a >= 1) return 2 * o.rx * 0.8;
  const t = Math.min(0.92, a);
  return 2 * o.rx * Math.sqrt(1 - t * t);
}
/* line i of an n-line block centered on the oval: the narrower chord of
   its top and bottom edges */
function lineWidth(o: Oval, lineH: number, n: number, i: number): number {
  const top = o.cy - (n * lineH) / 2 + i * lineH;
  return Math.max(1, Math.min(chordAt(o, top), chordAt(o, top + lineH)));
}

/* one laid-out line: its pieces (plain text keeps one piece) and ink width */
export interface Seg { t: string; b?: boolean; i?: boolean; u?: boolean }
export interface OvalLine { segs: Seg[]; w: number; /* the width the oval allowed */ max: number }
export interface OvalLayout {
  lines: OvalLine[];
  /* lines[i] ends at a forced break (\n) — never justified */
  hard: boolean[];
  /* top of the first line box, and the line pitch */
  y0: number; lineH: number;
  /* the block is taller than the oval, or a word wider than its line */
  overflow: boolean;
  oval: Oval;
}

/* a cluster of the input with its emphasis, the unit words are made of */
interface Cl { ch: string; b?: boolean; i?: boolean; u?: boolean; w: number }
type Measure = (cl: Cl) => number;

const sameStyle = (a: Seg | Cl, b: Seg | Cl) => !!a.b === !!b.b && !!a.i === !!b.i && !!a.u === !!b.u;

/* greedy wrap of clusters into lines of the given widths; `wordW` measures
   a run of clusters as ONE string (so kerning inside a word counts, as the
   renderers draw whole words), spaceW the gap between words */
function greedy(clusters: Cl[], wordW: (cls: Cl[]) => number, spaceW: number, width: (i: number) => number): { lines: OvalLine[]; hard: boolean[] } {
  const lines: OvalLine[] = [];
  const hard: boolean[] = [];
  let cur: Seg[] = [], curW = 0, curMax = width(0), started = false;
  const pushLine = (h: boolean) => {
    lines.push({ segs: cur, w: curW, max: curMax });
    hard.push(h);
    cur = []; curW = 0; started = false; curMax = width(lines.length);
  };
  const append = (cls: Cl[], w: number) => {
    for (const c of cls) {
      const last = cur[cur.length - 1];
      if (last && sameStyle(last, c)) last.t += c.ch; else cur.push({ t: c.ch, b: c.b, i: c.i, u: c.u });
    }
    curW += w; started = true;
  };
  let word: Cl[] = [];
  const flushWord = () => {
    if (!word.length) return;
    const w = wordW(word);
    const gap = started ? spaceW : 0;
    if (started && curW + gap + w > curMax) pushLine(false);
    if (w > curMax && !started) {
      /* an over-wide word: break it at cluster boundaries, like CSS
         word-break: break-word */
      let part: Cl[] = [];
      for (const c of word) {
        const pw = wordW([...part, c]);
        if (part.length && pw > curMax) { append(part, wordW(part)); pushLine(false); part = []; }
        part.push(c);
      }
      if (part.length) append(part, wordW(part));
    } else {
      if (started) { const sp: Cl = { ch: " ", w: spaceW, b: word[0].b, i: word[0].i, u: word[0].u }; append([sp], spaceW); }
      append(word, w);
    }
    word = [];
  };
  for (const c of clusters) {
    if (c.ch === "\n") { flushWord(); pushLine(true); continue; }
    if (c.ch === " ") {
      /* every space counts (pre-wrap): the first between two words is
         added by flushWord, extra ones ride along as their own clusters */
      if (word.length) { flushWord(); continue; }
      if (started) append([{ ...c, w: spaceW }], spaceW);
      continue;
    }
    word.push(c);
  }
  flushWord();
  if (cur.length || lines.length === 0) pushLine(false);
  return { lines, hard };
}

/* the fixed-point search on the line count */
function fitLines(o: Oval, lineH: number, clusters: Cl[], wordW: (cls: Cl[]) => number, spaceW: number): OvalLayout {
  let n = Math.max(1, Math.round((2 * o.ry) / lineH / 2));
  const seen = new Set<number>();
  let out = greedy(clusters, wordW, spaceW, (i) => lineWidth(o, lineH, n, i));
  for (let k = 0; k < 10 && out.lines.length !== n; k++) {
    seen.add(n);
    const m = out.lines.length;
    /* an oscillation between two counts: settle on the larger */
    n = seen.has(m) ? Math.max(n, m) : m;
    out = greedy(clusters, wordW, spaceW, (i) => lineWidth(o, lineH, n, i));
    if (seen.has(m) && out.lines.length !== n) break;
  }
  const count = out.lines.length;
  const y0 = o.cy - (count * lineH) / 2;
  const overflow = count * lineH > 2 * o.ry + 0.5 || out.lines.some((l) => l.w > l.max + 0.5);
  return { lines: out.lines, hard: out.hard, y0, lineH, overflow, oval: o };
}

/* split text into grapheme clusters (newlines and spaces as their own) */
function clustersOf(t: string, st?: Omit<Seg, "t">): Cl[] {
  return (t.match(/\P{M}\p{M}*|\n/gu) || []).map((ch) => ({ ch, w: 0, ...(st || {}) }));
}

/* Plain lettering: `measure` returns the width of a string in the balloon's
   font (tracking included), the way the renderer will draw it. */
export function wrapOval(measure: (s: string) => number, text: string, o: Oval, lineH: number): OvalLayout {
  const clusters = clustersOf(text);
  const wordW = (cls: Cl[]) => measure(cls.map((c) => c.ch).join(""));
  return fitLines(o, lineH, clusters, wordW, measure(" "));
}

/* Rich lettering (inline bold/italic/underline runs): `measure` sees each
   cluster with its emphasis, as drawRichText draws them one by one. */
export function wrapOvalRuns(measure: (ch: string, b: boolean, i: boolean) => number, runs: TextRun[], o: Oval, lineH: number, caps: boolean, xform?: (t: string) => string): OvalLayout {
  const clusters: Cl[] = [];
  for (const r of runs) {
    const t0 = caps ? r.t.toUpperCase() : r.t;
    const t = xform ? xform(t0) : t0;
    clusters.push(...clustersOf(t, { b: !!r.b, i: !!r.i, u: !!r.u }));
  }
  const wordW = (cls: Cl[]) => cls.reduce((s, c) => s + measure(c.ch, !!c.b, !!c.i), 0);
  return fitLines(o, lineH, clusters, wordW, measure(" ", false, false));
}

/* where a line's ink starts for the balloon's alignment */
export function lineX(o: Oval, line: OvalLine, align: TextStyle["align"]): number {
  if (align === "left" || align === "justify") return o.cx - line.max / 2;
  if (align === "right") return o.cx + line.max / 2 - line.w;
  return o.cx - line.w / 2;
}
