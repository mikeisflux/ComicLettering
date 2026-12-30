"use client";
/* A word balloon's lettering on the editor canvas, wrapped to the oval.

   The lines come from lib/ovalText — the very routine the exporter wraps
   with — measured on a canvas in the balloon's font, so the breaks on
   screen are the breaks in print. Each line is laid down as its own
   block across the oval's chord at that height; the browser only centers
   (or justifies) within it. The lines are IN-FLOW blocks of the .txt div
   (whose box is the oval's box): absolutely positioned children dropped
   out of the gradient fill (background-clip: text), the underline and the
   brush mask, which all belong to the .txt box. While the words are being TYPED the
   plain contentEditable rectangle is used (the caret has to live in real
   flowing text), and they settle into the oval the moment editing ends. */
import { ReactNode, useEffect, useState } from "react";
import { BalloonEl, TextStyle, applyCrossbarI } from "@/lib/model";
import { fontString } from "@/lib/exportPng";
import { OvalLayout, textOval, wrapOval, wrapOvalRuns } from "@/lib/ovalText";

let _cv: HTMLCanvasElement | null = null;
function ctx2d(): CanvasRenderingContext2D | null {
  if (typeof document === "undefined") return null;
  if (!_cv) _cv = document.createElement("canvas");
  return _cv.getContext("2d");
}
const fontFor = (ts: TextStyle, b: boolean, i: boolean) =>
  fontString({ ...ts, bold: ts.bold || b, italic: ts.italic || i });

/* string widths as the renderers see them: the balloon's font plus
   tracking (canvas letterSpacing where the engine has it, added by hand
   where it does not) */
function measurers(ts: TextStyle) {
  const ctx = ctx2d();
  const tr = ts.tracking ?? 0;
  if (!ctx) {
    const approx = (s: string) => s.length * ts.size * 0.55;
    return { plain: approx, rich: (ch: string) => approx(ch) };
  }
  let native = false;
  try { (ctx as unknown as { letterSpacing: string }).letterSpacing = `${tr}px`; native = "letterSpacing" in ctx; } catch { /* older engines */ }
  const extra = (s: string) => (native ? 0 : tr * (s.match(/\P{M}\p{M}*/gu) || []).length);
  return {
    plain: (s: string) => { ctx.font = fontString(ts); return ctx.measureText(s).width + extra(s); },
    rich: (ch: string, b: boolean, i: boolean) => { ctx.font = fontFor(ts, b, i); return ctx.measureText(ch).width + (native ? 0 : tr); },
  };
}

/* the layout is consulted on every render (and by the overflow badge) —
   remember it per balloon state; a font arriving later clears the lot */
const cache = new Map<string, OvalLayout | null>();
if (typeof document !== "undefined" && document.fonts?.addEventListener) {
  document.fonts.addEventListener("loadingdone", () => cache.clear());
}
export function ovalLayoutFor(el: BalloonEl): OvalLayout | null {
  const ts = el.ts;
  const key = JSON.stringify([el.kind, el.w, el.h, el.strokeW, el.text, el.runs, ts.font, ts.size, ts.bold, ts.italic, ts.caps, ts.lineHeight, ts.tracking, ts.crossbarI, ts.crossbarAll]);
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const oval = textOval(el);
  let lay: OvalLayout | null = null;
  if (oval) {
    const lineH = ts.size * (ts.lineHeight ?? 1.05);
    const m = measurers(ts);
    const xbar = ts.crossbarI ? (t: string) => applyCrossbarI(t, ts.font, ts.crossbarAll) : undefined;
    if (el.runs?.length) lay = wrapOvalRuns(m.rich, el.runs, oval, lineH, !!ts.caps, xbar);
    else {
      const t0 = ts.caps ? el.text.toUpperCase() : el.text;
      lay = wrapOval(m.plain, xbar ? xbar(t0) : t0, oval, lineH);
    }
  }
  if (cache.size > 300) cache.clear();
  cache.set(key, lay);
  return lay;
}

export function OvalText({ el }: { el: BalloonEl }) {
  /* a web font landing after the first paint re-wraps the words */
  const [, bump] = useState(0);
  useEffect(() => {
    const fonts = typeof document !== "undefined" ? document.fonts : undefined;
    if (!fonts?.addEventListener) return;
    const h = () => bump((n) => n + 1);
    fonts.addEventListener("loadingdone", h);
    return () => fonts.removeEventListener("loadingdone", h);
  }, []);
  const lay = ovalLayoutFor(el);
  if (!lay) return null;
  const ts = el.ts;
  return (
    <>
      {lay.lines.map((l, i) => {
        const justify = ts.align === "justify" && i < lay.lines.length - 1 && !lay.hard[i];
        return (
          <div key={i} style={{
            /* centered on the oval: the .txt box is the oval's box, and its
               align-content centers the stack of lines vertically */
            marginLeft: lay.oval.rx - l.max / 2,
            width: l.max, height: lay.lineH, lineHeight: `${lay.lineH}px`,
            whiteSpace: "pre",
            textAlign: justify ? "justify" : ts.align === "justify" ? "left" : ts.align,
            textAlignLast: justify ? "justify" : undefined,
          }}>
            {l.segs.map((s, k) => {
              let node: ReactNode = s.t;
              if (s.u) node = <u>{node}</u>;
              if (s.i) node = <i>{node}</i>;
              if (s.b) node = <b>{node}</b>;
              return <span key={k}>{node}</span>;
            })}
          </div>
        );
      })}
    </>
  );
}
