"use client";
/* Warped lettering in the editor. An envelope is not a CSS transform, so the
   block is drawn through the very same canvas routine the exporter uses —
   which is what keeps the screen and the printed page identical. */
import { useEffect, useRef } from "react";
import { TextEl, TextStyle } from "@/lib/model";
import { drawStyledText, warpPad } from "@/lib/exportPng";
import { Warp, drawWarped, warpBounds, warpStretch } from "@/lib/warp";

export function WarpedText({ el, env, zoom }: { el: TextEl; env: Warp; zoom: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  /* redraw whenever anything that affects the picture moves */
  const sig = JSON.stringify([el.text, el.ts, el.runs, el.w, el.h, el.warp, env, zoom]);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    /* render above 1:1 so the warp stays crisp when the page is zoomed in */
    const dpr = Math.min(3, Math.max(1, zoom * (window.devicePixelRatio || 1)));
    const w = Math.max(1, Math.round(el.w)), h = Math.max(1, Math.round(el.h));
    /* a warp routinely pushes letters outside the box they started in, so the
       canvas covers the warped bounds rather than the element rect */
    const b = warpBounds(env);
    const ox = Math.min(0, b.x0) * w, oy = Math.min(0, b.y0) * h;
    const cw = Math.max(w, (Math.max(1, b.x1) - Math.min(0, b.x0)) * w);
    const chh = Math.max(h, (Math.max(1, b.y1) - Math.min(0, b.y0)) * h);
    /* what hangs outside the box — glow, shadow, outline, tall letters — is
       rendered too (M around the flat block) and carried through the warp;
       E is that margin once the envelope has magnified it */
    const M = warpPad(el.ts);
    const E = Math.ceil(M * Math.min(4, warpStretch(env))) + 2;
    cv.width = Math.round((cw + 2 * E) * dpr); cv.height = Math.round((chh + 2 * E) * dpr);
    /* the wrapper is positioned at the warped bounds and takes the clicks;
       the canvas (pointer-events: none) overhangs it by E on every side so
       the halo is not cut off along the box */
    Object.assign(cv.style, { left: `${-E}px`, top: `${-E}px`, width: `${cw + 2 * E}px`, height: `${chh + 2 * E}px` });
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cv.width, cv.height);
    /* the flat block is rendered as many times larger as the envelope
       magnifies it (capped by canvas memory), so stretched cells sample a
       raster that is at least as fine as the pixels they fill */
    const stretch = Math.min(4, warpStretch(env));
    const fs = Math.min(dpr * stretch, 8192 / Math.max(w + 2 * M, h + 2 * M));
    const flat = document.createElement("canvas");
    flat.width = Math.max(1, Math.ceil((w + 2 * M) * fs)); flat.height = Math.max(1, Math.ceil((h + 2 * M) * fs));
    const fctx = flat.getContext("2d");
    if (!fctx) return;
    fctx.setTransform(fs, 0, 0, fs, M * fs, M * fs);
    drawStyledText(fctx, { ...el.ts, env: undefined } as TextStyle, el.text,
      [0, 0, w, h], el.warp || 0, el.runs);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.translate((E - ox) * dpr, (E - oy) * dpr);
    drawWarped(ctx, flat, (w + 2 * M) * fs, (h + 2 * M) * fs, env, w * dpr, h * dpr, undefined, M / w, M / h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
  return <canvas ref={ref} className="warpCv" />;
}
