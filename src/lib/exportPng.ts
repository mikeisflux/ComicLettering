/* Full-resolution canvas renderer — used for PNG export and page thumbnails. */
import { actionWedges } from "./actionLines";
import {
  ArtPan, Assets, BalloonEl, Doc, El, FILTERS, FONTS, ImageEl, JoinLink, Page, TextEl, TextRun, TextStyle,
  Fade,
  aabbOverlap, applyCrossbarI, deg2rad, joinGroupRect, joinLinks, lightenHex, pageBleed, panelPathD, resolveBalloon, rotVec, textStretch } from "./model";
import { balloonGeom, arcTextLayout } from "./geometry";
import { paintFill } from "./fills";
import { BrushKey, brushScale, brushTile } from "./brushes";
import { balloonHalo, glowByKey, glowChain, glowPasses, glowReach, pathBounds, shapeGlowSize, textHalo } from "./glows";
import { Oval, ovalBox, textOval, wrapOval, wrapOvalRuns } from "./ovalText";
import { boltReach, boltSeed, drawBolts } from "./lightning";
import { Warp, drawWarped, isWarped, warpBounds, warpCells, warpStretch } from "./warp";
import { canvasFilterSupported, pixelFilter } from "./canvasCompat";
import { pageAdjustCanvas, pageAdjustLayers } from "./pageAdjust";

interface MergeInfo { d: string; bodyD?: string; color: string; cx: number; cy: number; rot: number; bw: number; bh: number; stroke?: string; strokeW?: number }

const imgCache = new Map<string, HTMLImageElement>();

/* drop a cached decode — for one-off object URLs (thumbnail renders) that
   would otherwise pin a full-size page scan in memory for the whole session */
export function forgetImage(src: string) { imgCache.delete(src); }

/* the context's current uniform scale (page units → device pixels) */
function ctxScale(ctx: CanvasRenderingContext2D): number {
  /* the larger axis: a vertically stretched block must not come out soft */
  /* NOT clamped at 1: a page thumbnail renders at ~0.15, and shadows and
     glows sized for full scale came out 7× too large there */
  try { const m = ctx.getTransform(); return Math.max(0.01, Math.hypot(m.a, m.b), Math.hypot(m.c, m.d)); } catch { return 1; }
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  const hit = imgCache.get(src);
  if (hit) return Promise.resolve(hit);
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => { imgCache.set(src, img); res(img); };
    img.onerror = rej;
    img.src = src;
  });
}

export function fontString(ts: TextStyle): string {
  return `${ts.italic ? "italic " : ""}${ts.bold ? "700 " : "400 "}${ts.size}px ${FONTS[ts.font]?.css || FONTS.comicneue.css}`;
}

/* Break a single over-wide word at grapheme-cluster boundaries so it wraps
   like CSS `word-break: break-word` (also wraps spaceless CJK runs, which
   arrive as one huge "word"). Returns at least one part. */
function breakWordClusters(ctx: CanvasRenderingContext2D, word: string, maxWidth: number): string[] {
  const clusters = word.match(/\P{M}\p{M}*/gu) || [word];
  const parts: string[] = [];
  let cur = "";
  for (const cl of clusters) {
    const test = cur + cl;
    if (cur && ctx.measureText(test).width > maxWidth) { parts.push(cur); cur = cl; }
    else cur = test;
  }
  if (cur) parts.push(cur);
  return parts.length ? parts : [word];
}

/* Word-wrap matching the editor's CSS (`white-space: pre-wrap` +
   `word-break: break-word`). hard[i] is true when lines[i] ends at a forced
   break (\n) — those lines must never be justified. */
function wrapLines(
  ctx: CanvasRenderingContext2D, text: string, maxWidth: number
): { lines: string[]; hard: boolean[] } {
  const lines: string[] = [];
  const hard: boolean[] = [];
  const paras = String(text).split("\n");
  for (let pi = 0; pi < paras.length; pi++) {
    /* split on single spaces and KEEP the empties: "a  b" is two spaces in
       the editor (white-space: pre-wrap) and must measure as two here */
    const words = paras[pi].split(" ");
    if (!words.some(Boolean)) lines.push(paras[pi]);
    else {
      let line = "";
      let started = false;
      for (const w of words) {
        const test = started ? line + " " + w : w;
        started = true;
        if (ctx.measureText(test).width <= maxWidth) { line = test; continue; }
        if (line) lines.push(line);
        if (ctx.measureText(w).width <= maxWidth) { line = w; continue; }
        // over-wide word: move to its own line, then break per cluster
        const parts = breakWordClusters(ctx, w, maxWidth);
        for (let k = 0; k < parts.length - 1; k++) lines.push(parts[k]);
        line = parts[parts.length - 1];
      }
      lines.push(line);
    }
    while (hard.length < lines.length) hard.push(false);
    if (pi < paras.length - 1) hard[lines.length - 1] = true;
  }
  return { lines, hard };
}

/* Rich text with inline bold/italic runs. Cluster-level layout so emphasis can
   fall anywhere; honours wrap, alignment, gradient, outline, shadow, caps and
   crossbar-I — matching the DOM editor's run rendering. */
function drawRichText(
  ctx: CanvasRenderingContext2D, ts: TextStyle, runs: TextRun[],
  rect: [number, number, number, number], oval?: Oval | null,
) {
  const [rx, ry, rw, rh] = rect;
  const fam = FONTS[ts.font]?.css || FONTS.comicneue.css;
  const fontFor = (b: boolean, i: boolean) =>
    `${(ts.italic || i) ? "italic " : ""}${(ts.bold || b) ? "700 " : "400 "}${ts.size}px ${fam}`;
  ctx.textBaseline = "middle";
  const tr = ts.tracking ?? 0;
  try { (ctx as unknown as { letterSpacing: string }).letterSpacing = "0px"; } catch { /* ignore */ }

  type Cl = { ch: string; b: boolean; i: boolean; u: boolean };
  const clusters: Cl[] = [];
  for (const run of runs) {
    const t0 = ts.caps ? run.t.toUpperCase() : run.t;
    const t = ts.crossbarI ? applyCrossbarI(t0, ts.font, ts.crossbarAll) : t0;
    for (const cl of (t.match(/\P{M}\p{M}*|\n/gu) || [])) clusters.push({ ch: cl, b: !!run.b, i: !!run.i, u: !!run.u });
  }
  const measure = (cl: Cl) => { ctx.font = fontFor(cl.b, cl.i); return ctx.measureText(cl.ch).width + tr; };
  ctx.font = fontFor(false, false);
  const spaceW = ctx.measureText(" ").width + tr;

  type Tok = { type: "word" | "space"; clusters?: Cl[]; w: number };
  const lines: Tok[][] = [];
  /* hardBreak[i]: lines[i] ends at a forced break (\n) — never justified */
  const hardBreak: boolean[] = [];
  let curLine: Tok[] = [], curLineW = 0, word: Cl[] = [], wordW = 0;
  const pushLine = (hard: boolean) => { lines.push(curLine); hardBreak.push(hard); curLine = []; curLineW = 0; };
  const flushWord = () => {
    if (!word.length) return;
    const needSpace = curLine.length > 0;
    if (curLineW > 0 && curLineW + (needSpace ? spaceW : 0) + wordW > rw) pushLine(false);
    if (wordW > rw) {
      /* over-wide word (long word or spaceless CJK): break at grapheme-cluster
         boundaries so it wraps like CSS word-break: break-word */
      let part: Cl[] = [], partW = 0;
      for (const cl of word) {
        const cw = measure(cl);
        if (part.length && partW + cw > rw) {
          curLine.push({ type: "word", clusters: part, w: partW });
          curLineW += partW;
          pushLine(false);
          part = []; partW = 0;
        }
        part.push(cl); partW += cw;
      }
      curLine.push({ type: "word", clusters: part, w: partW }); curLineW += partW;
    } else {
      if (curLine.length > 0 && curLine[curLine.length - 1].type !== "space") { curLine.push({ type: "space", w: spaceW }); curLineW += spaceW; }
      curLine.push({ type: "word", clusters: word, w: wordW }); curLineW += wordW;
    }
    word = []; wordW = 0;
  };
  for (const cl of clusters) {
    if (cl.ch === "\n") { flushWord(); pushLine(true); continue; }
    if (/^\s+$/.test(cl.ch)) {
      /* one space token per space character (pre-wrap keeps them all) —
         the first one between words was implied by flushWord already */
      flushWord();
      if (curLine.length && curLine[curLine.length - 1].type === "space") { curLine.push({ type: "space", w: spaceW }); curLineW += spaceW; }
      else if (!curLine.length) { curLine.push({ type: "space", w: spaceW }); curLineW += spaceW; }
      continue;
    }
    word.push(cl); wordW += measure(cl);
  }
  flushWord();
  if (curLine.length || lines.length === 0) pushLine(false);

  const lineH = ts.size * (ts.lineHeight ?? 1.05);
  /* a balloon: throw the boxed lines away and wrap to the oval instead,
     with the same cluster measures; each line then has its own span */
  let lineL = (_i: number) => rx, lineMax = (_i: number) => rw;
  let yTop: number | null = null;
  if (oval) {
    const lay = wrapOvalRuns(
      (ch, b, i) => { ctx.font = fontFor(b, i); return ctx.measureText(ch).width + tr; },
      runs, oval, lineH, !!ts.caps,
      ts.crossbarI ? (t) => applyCrossbarI(t, ts.font, ts.crossbarAll) : undefined,
    );
    lines.length = 0; hardBreak.length = 0;
    for (const l of lay.lines) {
      const toks: Tok[] = [];
      for (const seg of l.segs) {
        for (const piece of seg.t.split(/( +)/)) {
          if (!piece) continue;
          if (/^ +$/.test(piece)) { for (let k = 0; k < piece.length; k++) toks.push({ type: "space", w: spaceW }); continue; }
          const cls: Cl[] = (piece.match(/\P{M}\p{M}*/gu) || []).map((ch) => ({ ch, b: !!seg.b, i: !!seg.i, u: !!seg.u }));
          toks.push({ type: "word", clusters: cls, w: cls.reduce((s, c) => s + measure(c), 0) });
        }
      }
      lines.push(toks);
    }
    hardBreak.push(...lay.hard);
    const spans = lay.lines;
    lineL = (i) => lay.oval.cx - spans[i].max / 2;
    lineMax = (i) => spans[i].max;
    yTop = lay.y0;
  }
  const blockH = lines.length * lineH;
  const y0 = yTop != null ? yTop + lineH / 2 : ry + rh / 2 - blockH / 2 + lineH / 2;
  let fill: string | CanvasGradient = ts.fillA;
  if (ts.fillB) {
    /* the DOM paints this gradient across the whole text BOX
       (background-clip: text on the .txt div) — span the same rect here
       or the two renderers disagree on how much of the ramp the glyphs
       actually receive */
    const g = ctx.createLinearGradient(0, ry, 0, ry + rh);
    g.addColorStop(0, lightenHex(ts.fillA, 0.55));
    g.addColorStop(0.38, ts.fillA);
    g.addColorStop(1, ts.fillB);
    fill = g;
  }
  ctx.lineJoin = "round";
  ctx.textAlign = "left";
  /* CSS baseline (strut = the block's base font) — bold/italic spans share
     the line's baseline in the DOM, so one shift serves the whole block */
  const bshift = cssBaselineShift(fontFor(false, false), lineH);
  if (bshift != null) ctx.textBaseline = "alphabetic";
  const yGlyph = (cy: number) => (bshift != null ? cy + bshift : cy);
  let y = y0;
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    const lineW = line.reduce((s, t) => s + t.w, 0);
    /* justify: distribute extra width into the space tokens — but never on the
       last line of the block, nor on a line that ends at a forced break */
    const justifyThis = ts.align === "justify" && li < lines.length - 1 && !hardBreak[li];
    const spaceCount = line.reduce((n, t) => n + (t.type === "space" ? 1 : 0), 0);
    const extraPerSpace = justifyThis && spaceCount > 0 ? (lineMax(li) - lineW) / spaceCount : 0;
    let x = ts.align === "center" ? lineL(li) + (lineMax(li) - lineW) / 2 : ts.align === "right" ? lineL(li) + lineMax(li) - lineW : lineL(li);
    const lineX0 = x;
    let hasWord = false;
    for (const tok of line) {
      if (tok.type === "space") { x += tok.w + extraPerSpace; continue; }
      hasWord = true;
      for (const cl of tok.clusters!) {
        ctx.font = fontFor(cl.b, cl.i);
        const cw = ctx.measureText(cl.ch).width + tr;
        if (ts.shadow) {
          ctx.save();
          textShadow(ctx, ts);
          /* cast from the outline when there is one — as the plain path and
             the DOM do; a fill-only shadow was visibly smaller on bold runs */
          if (ts.outlineW > 0) { ctx.lineWidth = ts.outlineW; ctx.strokeStyle = ts.outlineC; ctx.strokeText(cl.ch, x, yGlyph(y)); }
          else { ctx.fillStyle = fill; ctx.fillText(cl.ch, x, yGlyph(y)); }
          ctx.restore();
        }
        if (ts.outlineW > 0) { ctx.lineWidth = ts.outlineW; ctx.strokeStyle = ts.outlineC; ctx.strokeText(cl.ch, x, yGlyph(y)); }
        ctx.fillStyle = fill; ctx.fillText(cl.ch, x, yGlyph(y));
        if (cl.u && !ts.underline) {
          /* run-level underline — same constants as the block underline */
          ctx.save();
          ctx.strokeStyle = ts.fillA;
          ctx.lineWidth = Math.max(1, ts.size * 0.06);
          ctx.beginPath();
          ctx.moveTo(x, y + ts.size * 0.45);
          ctx.lineTo(x + cw, y + ts.size * 0.45);
          ctx.stroke();
          ctx.restore();
        }
        x += cw;
      }
    }
    if (ts.underline && hasWord && x > lineX0) {
      /* same constants as drawStyledText's underline */
      ctx.save();
      ctx.strokeStyle = ts.fillA;
      ctx.lineWidth = Math.max(1, ts.size * 0.06);
      ctx.beginPath();
      ctx.moveTo(lineX0, y + ts.size * 0.45);
      ctx.lineTo(x, y + ts.size * 0.45);
      ctx.stroke();
      ctx.restore();
    }
    y += lineH;
  }
}

/* SFX arc-warped text: lay each glyph along a circular arc. Single line. */
function drawWarpedText(
  ctx: CanvasRenderingContext2D, ts: TextStyle, text: string,
  rect: [number, number, number, number], warp: number
) {
  const [rx, ry, rw, rh] = rect;
  let t = (ts.caps ? String(text).toUpperCase() : String(text)).replace(/\s*\n\s*/g, " ");
  if (ts.crossbarI) t = applyCrossbarI(t, ts.font, ts.crossbarAll);
  const chars = t.match(/\P{M}\p{M}*/gu) || []; // keep combining marks with their base glyph
  try { (ctx as unknown as { letterSpacing: string }).letterSpacing = "0px"; } catch { /* ignore */ }
  const tr = ts.tracking ?? 0;
  const widths = chars.map((c) => ctx.measureText(c).width + tr);
  const layout = arcTextLayout(widths, warp);
  const cx0 = rx + rw / 2, cy0 = ry + rh / 2;
  let fill: string | CanvasGradient = ts.fillA;
  if (ts.fillB) {
    /* glyph-LOCAL coordinates: gradients resolve against the CTM at paint
       time, and each glyph is painted inside its own translate/rotate — so a
       ramp spanning (0,±size/2) reproduces the editor's per-glyph gradient */
    const g = ctx.createLinearGradient(0, -ts.size / 2, 0, ts.size / 2);
    g.addColorStop(0, lightenHex(ts.fillA, 0.55));
    g.addColorStop(0.38, ts.fillA);
    g.addColorStop(1, ts.fillB);
    fill = g;
  }
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  chars.forEach((ch, i) => {
    if (ch === " ") return;
    const p = layout[i];
    ctx.save();
    ctx.translate(cx0 + p.x, cy0 + p.y);
    ctx.rotate(p.rot);
    if (ts.shadow) {
      ctx.save();
      textShadow(ctx, ts, true);            // each glyph has its own rotation
      ctx.fillStyle = fill; ctx.fillText(ch, 0, 0);
      ctx.restore();
    }
    if (ts.outlineW > 0) {
      ctx.lineWidth = ts.outlineW; ctx.strokeStyle = ts.outlineC;
      ctx.strokeText(ch, 0, 0);
    }
    ctx.fillStyle = fill;
    ctx.fillText(ch, 0, 0);
    ctx.restore();
  });
}

export function drawStyledText(
  ctx: CanvasRenderingContext2D, ts: TextStyle, text: string,
  rect: [number, number, number, number], warp = 0, runs?: TextRun[],
  /* a word balloon's lettering wraps to its OVAL (see lib/ovalText) —
     the editor's OvalText lays the same lines out */
  oval?: Oval | null,
) {
  /* A brush is a mask over the finished lettering, so the whole block —
     fill, gradient, outline and shadow alike — is drawn to a scratch canvas
     first and the texture punched out of it. Wrapping the one entry point
     keeps plain, rich and warped text identical to the DOM editor. */
  /* vertical stretch (the SFX top/bottom handles): lay the block out in
     the unstretched height and scale it up to fill the box — OUTERMOST, so
     warps, glows and brushes all ride along. The DOM does the same with a
     scaleY on the text box. */
  const st = textStretch(ts);
  if (st !== 1) {
    const [rx, ry, rw, rh] = rect;
    ctx.save();
    ctx.translate(rx, ry); ctx.scale(1, st); ctx.translate(-rx, -ry);
    const o = oval ? { cx: oval.cx, cy: ry + (oval.cy - ry) / st, rx: oval.rx, ry: oval.ry / st } : null;
    drawStyledText(ctx, { ...ts, stretch: undefined }, text, [rx, ry, rw, rh / st], warp, runs, o);
    ctx.restore();
    return;
  }
  /* an envelope warp is not a linear transform, so the block is rendered flat
     to a scratch canvas and pushed through the patch — the same routine the
     editor uses, so screen and print cannot drift apart */
  const env = ts.env && isWarped(ts.env as Warp) ? (ts.env as Warp) : null;
  if (env) {
    /* mirror WarpedText exactly: the flat block is rendered into a scratch
       the size of the ELEMENT box and the envelope's unit square is mapped
       onto that same box. A padded scratch shifted the warp origin by the
       pad and scaled the mesh, so pinned corners landed elsewhere in print. */
    const [rx, ry, rw, rh] = rect;
    /* size the scratch by the context's real scale (print dpi), or the
       warped block came out soft next to crisp plain lettering */
    const k = ctxScale(ctx);
    /* oversample by the envelope's magnification (as the editor does) so
       stretched letters stay sharp in print; capped by canvas limits */
    const fs = Math.min(k * Math.min(4, warpStretch(env)), 8192 / Math.max(rw, rh));
    const sc = document.createElement("canvas");
    sc.width = Math.max(1, Math.ceil(rw * fs));
    sc.height = Math.max(1, Math.ceil(rh * fs));
    const sctx = sc.getContext("2d");
    if (sctx) {
      sctx.scale(fs, fs);
      sctx.translate(-rx, -ry);
      drawStyledText(sctx, { ...ts, env: undefined }, text, rect, warp, runs, oval);
      ctx.save();
      ctx.translate(rx, ry);
      /* mesh density from the OUTPUT size in device pixels */
      drawWarped(ctx, sc, sc.width, sc.height, env, rw, rh, warpCells(rw * k, rh * k));
      ctx.restore();
      return;
    }
  }
  const brush = ts.brush && ts.brush !== "none" ? (ts.brush as BrushKey) : null;
  const glow = ts.glow && ts.glow !== "none" ? glowPasses(ts.glow, ts.size, ts.glowW ?? 1) : [];
  if ((brush || glow.length) && typeof document !== "undefined") {
    const tile = brush ? brushTile(brush) : null;
    if (tile || glow.length) {
      const [rx, ry, rw, rh] = rect;
      const glowPad = glow.length ? Math.ceil(Math.max(Math.max(...glow.map((g) => g.blur)) * 2.4, glowReach(glow))) : 0;
      const bolt = glow.length ? glowByKey(ts.glow).bolt : undefined;
      const boltPad = bolt ? Math.ceil(ts.size * boltReach(ts.glowW ?? 1) * 1.1) : 0;
      const pad = Math.ceil(ts.size * 0.8 + ts.outlineW * 2) + Math.max(glowPad, boltPad);
      const w = Math.max(1, Math.ceil(rw) + pad * 2), h = Math.max(1, Math.ceil(rh) + pad * 2);
      /* scratch at the context's real scale — see the envelope branch */
      const k = ctxScale(ctx);
      const sc = document.createElement("canvas");
      sc.width = Math.ceil(w * k); sc.height = Math.ceil(h * k);
      const sctx = sc.getContext("2d");
      if (sctx) {
        sctx.scale(k, k);
        sctx.translate(pad - rx, pad - ry);
        drawStyledText(sctx, { ...ts, brush: "none", glow: "none" }, text, rect, warp, runs, oval);
        sctx.setTransform(1, 0, 0, 1, 0, 0);
        if (tile) {
          const px = brushScale(ts.size) * k;
          const pat = sctx.createPattern(tile, "repeat");
          if (pat) {
            /* scale the tile with the type size so the grain stays in
               proportion instead of shrink-wrapping onto big lettering */
            pat.setTransform(new DOMMatrix([px / tile.width, 0, 0, px / tile.height, 0, 0]));
            sctx.globalCompositeOperation = "destination-in";
            sctx.fillStyle = pat;
            sctx.fillRect(0, 0, sc.width, sc.height);
            sctx.globalCompositeOperation = "source-over";
          }
        }
        if (bolt) {
          /* Lightning is drawn on canvas in the editor too (RasterText), so
             its look is defined HERE: each pass stamped from the bare ink,
             widest and coolest first, then the bolts crackle between the
             halo and the ink. shadowBlur is in device pixels, so it scales
             with the export too. */
          for (const g of glow) {
            ctx.save();
            ctx.shadowColor = g.color;
            ctx.shadowBlur = g.blur * k;
            ctx.drawImage(sc, rx - pad, ry - pad, w, h);
            ctx.drawImage(sc, rx - pad, ry - pad, w, h);
            ctx.restore();
          }
          drawBolts(ctx, sc, rx - pad, ry - pad, k, ts.size, ts.glowW ?? 1, boltSeed(text, ts.size), glowByKey(ts.glow));
          ctx.drawImage(sc, rx - pad, ry - pad, w, h);
          return;
        }
        /* every other glow is a CSS drop-shadow chain in the editor: build
           the same compounded halo (ink included) and lay it down once */
        ctx.drawImage(glowChain(sc, glow, k), rx - pad, ry - pad, w, h);
        return;
      }
    }
  }
  if (runs && runs.length && !warp) { drawRichText(ctx, ts, runs, rect, oval); return; }
  const [rx, ry, rw, rh] = rect;
  ctx.font = fontString(ts);
  ctx.textBaseline = "middle";
  if (warp) { drawWarpedText(ctx, ts, text, rect, warp); return; }
  const preText = ts.crossbarI ? applyCrossbarI(ts.caps ? String(text).toUpperCase() : String(text), ts.font, ts.crossbarAll) : text;
  // letter-spacing (tracking) — supported in the browser canvas used for export
  try { (ctx as unknown as { letterSpacing: string }).letterSpacing = `${ts.tracking ?? 0}px`; } catch { /* older engines */ }
  const t = ts.caps ? String(preText).toUpperCase() : String(preText);
  const lineH = ts.size * (ts.lineHeight ?? 1.05);
  /* a balloon wraps to its oval: every line gets its own span (left edge
     and width); a box gives every line the full rect */
  const lay = oval ? wrapOval((s) => ctx.measureText(s).width, t, oval, lineH) : null;
  const boxed = lay ? null : wrapLines(ctx, t, rw);
  const lines = lay ? lay.lines.map((l) => l.segs.map((s) => s.t).join("")) : boxed!.lines;
  const hard = lay ? lay.hard : boxed!.hard;
  const spanL = (i: number) => (lay ? lay.oval.cx - lay.lines[i].max / 2 : rx);
  const spanW = (i: number) => (lay ? lay.lines[i].max : rw);
  const blockH = lines.length * lineH;
  const y0 = lay ? lay.y0 + lineH / 2 : ry + rh / 2 - blockH / 2 + lineH / 2;

  let fill: string | CanvasGradient = ts.fillA;
  if (ts.fillB) {
    /* match the DOM: the gradient spans the whole text box, not just the
       glyph block (see drawRichText above) */
    const g = ctx.createLinearGradient(0, ry, 0, ry + rh);
    g.addColorStop(0, lightenHex(ts.fillA, 0.55));
    g.addColorStop(0.38, ts.fillA);
    g.addColorStop(1, ts.fillB);
    fill = g;
  }

  const xFor = (align: TextStyle["align"], i: number) => {
    if (align === "left" || align === "justify") { ctx.textAlign = "left"; return spanL(i); }
    if (align === "right") { ctx.textAlign = "right"; return spanL(i) + spanW(i); }
    ctx.textAlign = "center"; return spanL(i) + spanW(i) / 2;
  };

  /* justified lines: draw word-by-word with distributed gaps */
  const drawLine = (line: string, x: number, yy: number, op: "fill" | "stroke", justify: boolean, i: number) => {
    const paint = (txt: string, px: number) =>
      op === "fill" ? ctx.fillText(txt, px, yy) : ctx.strokeText(txt, px, yy);
    if (!justify) { paint(line, x); return; }
    const words = line.split(" ").filter(Boolean);
    if (words.length < 2) { paint(line, x); return; }
    const wordsW = words.reduce((sum, w) => sum + ctx.measureText(w).width, 0);
    const gap = (spanW(i) - wordsW) / (words.length - 1);
    let px = spanL(i);
    ctx.textAlign = "left";
    for (const w2 of words) { paint(w2, px); px += ctx.measureText(w2).width + gap; }
  };

  ctx.lineJoin = "round";
  /* draw on the CSS baseline so the canvas and the DOM agree vertically */
  const bshift = cssBaselineShift(fontString(ts), lineH);
  if (bshift != null) ctx.textBaseline = "alphabetic";
  const by = (cy: number) => (bshift != null ? cy + bshift : cy);
  let y = y0;
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    /* never justify the last line of the block or a line ending at a forced
       break (\n) — matches CSS text-align: justify */
    const justifyThis = ts.align === "justify" && li < lines.length - 1 && !hard[li];
    const x = xFor(ts.align, li);
    if (ts.shadow) {
      ctx.save();
      textShadow(ctx, ts);
      if (ts.outlineW > 0) {
        ctx.lineWidth = ts.outlineW;
        ctx.strokeStyle = ts.outlineC;
        drawLine(line, x, by(y), "stroke", justifyThis, li);
      } else {
        ctx.fillStyle = fill;
        drawLine(line, x, by(y), "fill", justifyThis, li);
      }
      ctx.restore();
    }
    if (ts.outlineW > 0) {
      ctx.lineWidth = ts.outlineW;
      ctx.strokeStyle = ts.outlineC;
      drawLine(line, x, by(y), "stroke", justifyThis, li);
    }
    ctx.fillStyle = fill;
    drawLine(line, x, by(y), "fill", justifyThis, li);
    if (ts.underline && line.trim()) {
      const sl = spanL(li), sw = spanW(li);
      const lw = justifyThis ? sw : ctx.measureText(line).width;
      const ux = ts.align === "right" ? sl + sw - lw
        : ts.align === "center" ? sl + (sw - lw) / 2 : sl;
      ctx.save();
      ctx.strokeStyle = ts.fillA;
      ctx.lineWidth = Math.max(1, ts.size * 0.06);
      ctx.beginPath();
      ctx.moveTo(ux, y + ts.size * 0.45);
      ctx.lineTo(ux + lw, y + ts.size * 0.45);
      ctx.stroke();
      ctx.restore();
    }
    y += lineH;
  }
}

/* CSS lays glyphs on a baseline computed from the font's real ascent and
   descent (the half-leading model); canvas textBaseline "middle" divides
   the em box instead, and on display faces the two disagree by whole
   pixels at SFX sizes — enough to visibly shift lettering between the
   live page and any canvas render (facing previews, thumbnails, exports).
   measureText's fontBoundingBox metrics are NOT what line layout uses
   (Chromium reports a plain em split for many faces), so ask CSS itself:
   a hidden line of the same font, with a zero-size inline-block whose
   bottom edge sits exactly on the text baseline. Returns the baseline's
   offset from the line-box CENTER; cached per font+leading. */
const baselineCache = new Map<string, number>();
/* fonts that arrive AFTER a measurement was cached would leave stale
   fallback-font baselines behind — drop the cache whenever a font loads */
if (typeof document !== "undefined" && document.fonts?.addEventListener) {
  document.fonts.addEventListener("loadingdone", () => baselineCache.clear());
}
function cssBaselineShift(fontCss: string, lineHPx: number): number | null {
  if (typeof document === "undefined") return null;
  const key = `${fontCss}@${lineHPx}`;
  const hit = baselineCache.get(key);
  if (hit !== undefined) return hit;
  const host = document.createElement("div");
  host.style.cssText =
    `position:absolute;left:-99999px;top:0;visibility:hidden;white-space:nowrap;` +
    `font:${fontCss};line-height:${lineHPx}px;`;
  host.textContent = "Hg";
  const probe = document.createElement("span");
  probe.style.cssText = "display:inline-block;width:0;height:0;overflow:hidden;";
  host.appendChild(probe);
  document.body.appendChild(host);
  const hr = host.getBoundingClientRect();
  const pr = probe.getBoundingClientRect();
  document.body.removeChild(host);
  if (!hr.height) return null;
  const shift = pr.bottom - (hr.top + hr.height / 2);
  /* cache only measurements taken with the REAL font — a shift measured
     while the font was still loading is the fallback's, not this font's.
     (fonts.check throws on some malformed shorthands — treat as unloaded) */
  let loaded = false;
  try { loaded = document.fonts?.check?.(fontCss) ?? true; } catch { /* keep unloaded */ }
  if (loaded) {
    if (baselineCache.size > 400) baselineCache.clear();   // bounded, tiny entries
    baselineCache.set(key, shift);
  }
  return shift;
}

function drawCover(
  ctx: CanvasRenderingContext2D, img: HTMLImageElement, w: number, h: number, pan?: ArtPan,
) {
  /* cover fit, optionally zoomed in (pan.z ≥ 1) and panned: pan.x/y pick
     which slice of the overflow shows (0 edge → 0.5 center → 1 far edge).
     No pan = the original centered crop, bit for bit. Mirrors the DOM's
     object-position/oversize-box rendering in renderEls. */
  const z = Math.max(1, pan?.z ?? 1);
  const s = Math.max(w / img.naturalWidth, h / img.naturalHeight) * z;
  const dw = img.naturalWidth * s, dh = img.naturalHeight * s;
  const px = Math.min(1, Math.max(0, pan?.x ?? 0.5));
  const py = Math.min(1, Math.max(0, pan?.y ?? 0.5));
  ctx.drawImage(img, (w - dw) * px, (h - dh) * py, dw, dh);
}

function withFilter(ctx: CanvasRenderingContext2D, filterKey: string, fn: () => void) {
  const css = FILTERS[filterKey as keyof typeof FILTERS]?.css;
  if (css && canvasFilterSupported()) {
    ctx.filter = css;
    fn();
    ctx.filter = "none";
  } else fn();
}

/* cover-draw with a filter on engines that have no ctx.filter (Safari):
   render to a scratch canvas, run the per-pixel filter, composite once */
function drawCoverFiltered(
  ctx: CanvasRenderingContext2D, img: HTMLImageElement, w: number, h: number, filterKey: string, pan?: ArtPan,
) {
  /* scratch at the context's real scale, or a 450 dpi export upscaled a
     page-unit render and came out soft on Safari */
  const k = ctxScale(ctx);
  const pw = Math.max(1, Math.round(w * k)), ph = Math.max(1, Math.round(h * k));
  const t = document.createElement("canvas");
  t.width = pw; t.height = ph;
  const tc = t.getContext("2d");
  if (!tc) { drawCover(ctx, img, w, h, pan); return; }
  drawCover(tc, img, pw, ph, pan);
  try {
    const id = tc.getImageData(0, 0, pw, ph);
    pixelFilter(id.data, filterKey);
    tc.putImageData(id, 0, 0);
  } catch { /* tainted canvas — draw unfiltered */ }
  ctx.drawImage(t, 0, 0, w, h);
}

/* one entry point for filtered artwork: native filter, or pixel fallback */
function drawCoverWithFilter(
  ctx: CanvasRenderingContext2D, img: HTMLImageElement, w: number, h: number, filterKey: string, pan?: ArtPan,
) {
  const css = FILTERS[filterKey as keyof typeof FILTERS]?.css;
  if (css && !canvasFilterSupported()) drawCoverFiltered(ctx, img, w, h, filterKey, pan);
  else withFilter(ctx, filterKey, () => drawCover(ctx, img, w, h, pan));
}

/* Canvas shadows are in DEVICE pixels — the CTM does not scale them — so
   every offset/blur is multiplied by the context's scale, or a 450 dpi
   export had shadows half the size the editor showed (and thumbnails
   had giant ones). Values match the DOM: art 8/8/12, balloons 8/8/10. */
/* Canvas shadow offsets are in DEVICE space and ignore the transform; the
   editor's shadow lives inside the rotated/flipped element. Push the offset
   through the current transform so a turned balloon throws its shadow the
   same way in print as on screen. */
function shadowOff(ctx: CanvasRenderingContext2D, o: number) {
  const m = ctx.getTransform();
  ctx.shadowOffsetX = (m.a + m.c) * o; ctx.shadowOffsetY = (m.b + m.d) * o;
}
function shapeShadow(ctx: CanvasRenderingContext2D, on: boolean, offset: number, blur: number) {
  if (!on) return;
  ctx.shadowColor = "#00000059";
  shadowOff(ctx, offset);
  ctx.shadowBlur = blur * ctxScale(ctx);
}
/* lettering's drop shadow — drop-shadow(… 0.06·size) blurs with σ = that
   radius, canvas shadowBlur with half of it: doubled, as for the glows */
function textShadow(ctx: CanvasRenderingContext2D, ts: TextStyle, perGlyph = false) {
  ctx.shadowColor = ts.shadowC || "#00000088";
  const k = ctxScale(ctx);
  if (perGlyph) { ctx.shadowOffsetX = ts.size * 0.05 * k; ctx.shadowOffsetY = ts.size * 0.05 * k; }
  else shadowOff(ctx, ts.size * 0.05);
  ctx.shadowBlur = ts.size * 0.12 * k;
}
function clearShadow(ctx: CanvasRenderingContext2D) {
  ctx.shadowColor = "transparent";
  ctx.shadowOffsetX = 0; ctx.shadowOffsetY = 0; ctx.shadowBlur = 0;
}

/* the canvas twin of model.ts' fadeMaskCss/fadeOverlayCss: fade the drawn
   element toward transparency (legacy) or INTO white/black, from a corner,
   an edge, or all around (vignette). source-atop keeps the white/black
   overlay inside the element's own pixels — pen shapes included. */
function fadeErase(c: CanvasRenderingContext2D, fade: Fade, w: number, h: number) {
  const s = Math.min(1, Math.max(0.02, fade.size / 100));
  const [solid, clear] = fade.to === "black"
    ? ["rgba(0,0,0,1)", "rgba(0,0,0,0)"]
    : fade.to === "white"
      ? ["rgba(255,255,255,1)", "rgba(255,255,255,0)"]
      : ["rgba(0,0,0,1)", "rgba(0,0,0,0)"];
  c.save();
  c.globalCompositeOperation = fade.to ? "source-atop" : "destination-out";
  let g: CanvasGradient;
  if (fade.dir === "vignette") {
    /* CSS `radial-gradient(ellipse at center …)`: an ellipse with the box's
       aspect ratio reaching the farthest corner — draw a circle through a
       scaled context so the canvas matches (a plain circle faded the short
       sides far less than the editor) */
    const d = Math.hypot(w, h) || 1;
    const R = d / Math.SQRT2;
    c.scale(w / d, h / d);
    const cx = (w / 2) * (d / w), cy = (h / 2) * (d / h);
    g = c.createRadialGradient(cx, cy, Math.max(0, R * (1 - s)), cx, cy, R);
    g.addColorStop(0, clear);
    g.addColorStop(1, solid);
    c.fillStyle = g;
    c.fillRect(0, 0, d, d);
    c.restore();
    return;
  }
  /* CSS linear-gradient(<angle>): the gradient line runs through the
     center with length |w·sinθ| + |h·cosθ|, from the start point outward */
  const angles: Record<string, number> = { top: 180, bottom: 0, left: 90, right: 270, tl: 135, tr: 225, bl: 45, br: 315 };
  const th = ((angles[fade.dir] ?? 90) * Math.PI) / 180;
  const dx = Math.sin(th), dy = -Math.cos(th);
  const L = Math.abs(w * dx) + Math.abs(h * dy);
  const x0 = w / 2 - dx * L / 2, y0 = h / 2 - dy * L / 2;
  g = c.createLinearGradient(x0, y0, x0 + dx * L * s, y0 + dy * L * s);
  g.addColorStop(0, solid);
  g.addColorStop(1, clear);
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
  c.restore();
}

function drawEl(
  ctx: CanvasRenderingContext2D, el: El, assets: Assets, merge?: MergeInfo | null,
  /* join-group box in el-local coords — joined balloons share fill geometry */
  joinRect?: { x: number; y: number; w: number; h: number } | null,
) {
  if (el.hidden) return;   // layer eyeball off — out of every export & thumbnail
  if (el.type === "adjust") return;   // grades apply as a whole-page pass, not a drawable
  ctx.save();
  ctx.globalAlpha = el.opacity ?? 1;
  ctx.translate(el.x + el.w / 2, el.y + el.h / 2);
  ctx.rotate(deg2rad(el.rot || 0));
  ctx.scale(el.flipH ? -1 : 1, el.flipV ? -1 : 1);
  ctx.translate(-el.w / 2, -el.h / 2);

  if (el.type === "action") {
    /* the same wedges the editor's SVG draws — one geometry, both outputs */
    ctx.fillStyle = el.color;
    for (const wdg of actionWedges(el)) {
      ctx.beginPath();
      wdg.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
    return;
  }
  if (el.type === "panel" || el.type === "image") {
    const paintBody = (c: CanvasRenderingContext2D) => {
      /* pen-drawn ("Draw Your Own") panels carry their outline in pts — the
         same panelPathD the DOM editor clips with, so export stays WYSIWYG */
      const penD = el.type === "panel" ? panelPathD(el) : null;
      const rectPath = penD ? new Path2D(penD) : new Path2D();
      if (!penD) rectPath.rect(0, 0, el.w, el.h);
      /* the DOM drops the shadow under a legacy transparent fade */
      if (el.shadow && !(el.fade && !el.fade.to)) {
        c.save();
        shapeShadow(c, true, 8, 12);
        if (el.type !== "panel") {
          /* an opaque box casts the shadow; clipping to OUTSIDE the box
             keeps the box itself off a transparent PNG (the near-clear fill
             used here cast a shadow just as near-clear: none at all) */
          const outside = new Path2D(); outside.rect(-1e5, -1e5, 2e5, 2e5); outside.addPath(rectPath);
          c.clip(outside, "evenodd");
        }
        c.fillStyle = el.type === "panel" ? "#ffffff" : "#000000";
        c.fill(rectPath);
        c.restore();
      }
      if (el.type === "panel") paintFill(c, el.fill, el.w, el.h, rectPath);
      const src = el.img ? assets[el.img] : null;
      const img = src ? imgCache.get(src) : null;
      if (img) {
        c.save();
        c.clip(rectPath);
        /* the DOM's border is inside the box (border-box), so the picture
           cover-crops the CONTENT box — crop to the full box and the print
           showed a slightly different slice of the art than the editor */
        const bw = penD ? 0 : el.borderW;
        c.translate(bw, bw);
        drawCoverWithFilter(c, img, Math.max(1, el.w - 2 * bw), Math.max(1, el.h - 2 * bw), el.filter, el.pan);
        c.restore();
      }
      if (el.borderW > 0) {
        c.strokeStyle = el.borderC;
        if (penD) {
          /* doubled stroke clipped to the inside — the DOM's inner border */
          c.save();
          c.clip(rectPath);
          c.lineWidth = el.borderW * 2;
          c.lineJoin = "round";
          c.stroke(rectPath);
          c.restore();
        } else {
          c.lineWidth = el.borderW;
          c.strokeRect(el.borderW / 2, el.borderW / 2, el.w - el.borderW, el.h - el.borderW);
        }
      }
    };
    const fade = el.fade;
    if (fade && fade.size > 0 && typeof document !== "undefined") {
      /* fade tool: paint the element offscreen (2× so high-dpi exports stay
         sharp), erase with the fade gradient, then blit — the same mask the
         DOM applies via fadeMaskCss */
      const off = document.createElement("canvas");
      off.width = Math.max(2, Math.ceil(el.w * 2));
      off.height = Math.max(2, Math.ceil(el.h * 2));
      const oc = off.getContext("2d");
      if (oc) {
        oc.scale(2, 2);
        paintBody(oc);
        fadeErase(oc, fade, el.w, el.h);
        ctx.drawImage(off, 0, 0, el.w, el.h);
      } else {
        paintBody(ctx);
      }
    } else {
      paintBody(ctx);
    }
  } else if (el.type === "balloon") {
    const g = balloonGeom(el);
    const path = new Path2D(g.d);
    /* the shape's glow: the same ramp of passes the lettering glow uses,
       stamped as canvas shadows of the body — widest and coolest first.
       A see-through balloon gets the halo off its outline instead. */
    if (el.glow && el.glow !== "none") {
      const k = ctxScale(ctx);
      const passes = glowPasses(el.glow, shapeGlowSize(el.w, el.h), el.glowW ?? 1);
      /* a joined balloon glows as ONE with its partner: the halo is built
         from the union of the two shapes (filled solid, exactly what the
         editor's BalloonShape feeds its drop-shadow chain) and only the halo
         is painted — the union's own interior is knocked out, as the
         editor's mask does — so nothing lands across the seam or over the
         partner's already-drawn words. */
      const union = new Path2D(path);
      let bb = pathBounds(g.d);
      const grow = (x: number, y: number) => {
        const x1 = Math.max(bb.x + bb.w, x), y1 = Math.max(bb.y + bb.h, y);
        bb = { x: Math.min(bb.x, x), y: Math.min(bb.y, y), w: 0, h: 0 };
        bb.w = x1 - bb.x; bb.h = y1 - bb.y;
      };
      if (merge) {
        const m = new DOMMatrix();
        m.translateSelf(merge.cx, merge.cy);
        m.rotateSelf(merge.rot);
        m.translateSelf(-merge.bw / 2, -merge.bh / 2);
        union.addPath(new Path2D(merge.d), m);
        const pb = pathBounds(merge.d);
        for (const [px, py] of [[pb.x, pb.y], [pb.x + pb.w, pb.y], [pb.x, pb.y + pb.h], [pb.x + pb.w, pb.y + pb.h]]) {
          const q = m.transformPoint(new DOMPoint(px, py));
          grow(q.x, q.y);
        }
      }
      /* scratch the size of the union plus the halo's reach, in device
         pixels — not the whole page: at print DPI a page-sized canvas per
         pass per glowing balloon ran to hundreds of megabytes and some
         engines quietly gave up, exporting no glow at all */
      const reach = glowReach(passes) + 4;
      const T = ctx.getTransform();
      let dx0 = Infinity, dy0 = Infinity, dx1 = -Infinity, dy1 = -Infinity;
      for (const [px, py] of [[bb.x - reach, bb.y - reach], [bb.x + bb.w + reach, bb.y - reach], [bb.x - reach, bb.y + bb.h + reach], [bb.x + bb.w + reach, bb.y + bb.h + reach]]) {
        const q = T.transformPoint(new DOMPoint(px, py));
        dx0 = Math.min(dx0, q.x); dy0 = Math.min(dy0, q.y); dx1 = Math.max(dx1, q.x); dy1 = Math.max(dy1, q.y);
      }
      dx0 = Math.max(0, Math.floor(dx0)); dy0 = Math.max(0, Math.floor(dy0));
      dx1 = Math.min(ctx.canvas.width, Math.ceil(dx1)); dy1 = Math.min(ctx.canvas.height, Math.ceil(dy1));
      if (dx1 > dx0 && dy1 > dy0) {
        const ink = document.createElement("canvas");
        ink.width = dx1 - dx0; ink.height = dy1 - dy0;
        const s2 = ink.getContext("2d");
        if (s2) {
          const local = () => new DOMMatrix([T.a, T.b, T.c, T.d, T.e - dx0, T.f - dy0]);
          s2.setTransform(local());
          s2.fillStyle = "#000000"; s2.fill(union);
          const halo = glowChain(ink, passes, k);
          const hc = halo.getContext("2d");
          if (hc) {
            hc.setTransform(local());
            /* glowChain leaves the last pass's shadow set on this context;
               a destination-out fill would composite that shadow too and
               erase the halo's hottest band beside the outline (a dim moat
               the editor's hard mask does not have) */
            hc.shadowColor = "transparent"; hc.shadowBlur = 0;
            hc.globalCompositeOperation = "destination-out";
            hc.fillStyle = "#000"; hc.fill(union);
            ctx.save();
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.drawImage(halo, dx0, dy0);
            ctx.restore();
          }
        }
      }
    }
    if (el.shadow) {
      ctx.save();
      shapeShadow(ctx, true, 8, 20);        // drop-shadow(8px 8px 10px): σ = 10
      ctx.fillStyle = "#ffffff";
      ctx.fill(path);
      ctx.restore();
    }
    if (el.strokeW > 0 && !g.noStroke) {
      ctx.strokeStyle = el.stroke;
      ctx.lineJoin = "round";
      if (g.dash) ctx.setLineDash(g.dash);
      if (merge) {
        /* joined balloons: stroke under, fills over → union outline */
        ctx.lineWidth = el.strokeW * 2;
        if (!merge.strokeW) {
          /* melt (overlapping): hide this balloon's outline where it crosses
             INTO the partner, so the union has no inner seam — clip to
             everything OUTSIDE the partner (big rect XOR partner, evenodd) */
          ctx.save();
          const clip = new Path2D();
          clip.rect(-el.w, -el.h, el.w * 3, el.h * 3);
          const m = new DOMMatrix();
          m.translateSelf(merge.cx, merge.cy);
          m.rotateSelf(merge.rot);
          m.translateSelf(-merge.bw / 2, -merge.bh / 2);
          clip.addPath(new Path2D(merge.d), m);
          ctx.clip(clip, "evenodd");
          ctx.stroke(path);
          ctx.restore();
        } else {
          ctx.stroke(path);
        }
      }
    }
    paintFill(ctx, el.fill, el.w, el.h, path, joinRect);
    const bImgSrc = el.img ? assets[el.img] : null;
    const bImg = bImgSrc ? imgCache.get(bImgSrc) : null;
    if (bImg) {
      ctx.save();
      ctx.clip(path);
      drawCover(ctx, bImg, el.w, el.h);
      ctx.restore();
    }
    if (!merge && el.strokeW > 0 && !g.noStroke) {
      ctx.lineWidth = el.strokeW;
      ctx.stroke(path);
      if (g.d2) ctx.stroke(new Path2D(g.d2));
    }
    if (g.deco && el.strokeW > 0) {
      ctx.fillStyle = el.stroke;
      ctx.fill(new Path2D(g.deco));
    }
    /* the connector band and the partner's tail wedge are NOT drawn here —
       each join link is its own pass after BOTH partners (drawJoinBand),
       so a chain's links never repaint each other's junctions */
    ctx.setLineDash([]);
    { const oval = textOval(el);
      drawStyledText(ctx, el.ts, el.text, oval ? ovalBox(oval) : g.textRect, 0, el.runs, oval); }
  } else if (el.type === "text") {
    drawStyledText(ctx, el.ts, el.text, [0, 0, el.w, el.h], el.warp ?? 0, el.runs);
  }
  ctx.restore();
}

/* ---------------- the bleed line, item by item ----------------
   The bleed line is a HARD border in EVERY view and export: no part of a
   word balloon, text box, piece of lettering or stamp may show past the
   trim — only the page ART is allowed to live in the bleed. Whatever one
   of them carries past the SPINE-side bleed line continues on the facing
   page, starting at THAT page's bleed line (the trims meet in Print View,
   so the halves connect seamlessly there).

   Each item kind owns its OWN crossing test — deliberately not one
   catch-all — so each can account for its own anatomy and a fix to one
   can never regress another:
   - word balloons:  body box + speaker tail tip + bend point
   - text boxes:     the box as-is
   - SFX lettering:  the box widened by its envelope-warped ink
   - stamps:         their image box (marked `stamp` — page art is not)
   Panels and uploaded artwork have NO rule on purpose. */

export type TrimRect = { x0: number; y0: number; x1: number; y1: number };

/* mode "clip" = a page's own pass: cut items at its trim rect.
   mode "only" = the spread-partner pass: draw JUST the partner items that
   cross the spine, from the trim join outward. */
export type LetterClip =
  | ({ mode: "clip" } & TrimRect)
  | { mode: "only"; side: 1 | -1; trimX: number };

function rotBox(cx: number, cy: number, w: number, h: number, rot: number): TrimRect {
  const r = deg2rad(rot || 0);
  const hw = (Math.abs(Math.cos(r)) * w + Math.abs(Math.sin(r)) * h) / 2;
  const hh = (Math.abs(Math.sin(r)) * w + Math.abs(Math.cos(r)) * h) / 2;
  return { x0: cx - hw, x1: cx + hw, y0: cy - hh, y1: cy + hh };
}

/* WORD BALLOONS: the body, plus the speaker tail — a tail aimed at a
   character near the spine pokes out even when the body doesn't */
export function balloonInkBounds(el: BalloonEl): TrimRect {
  const cx = el.x + el.w / 2, cy = el.y + el.h / 2;
  const b = rotBox(cx, cy, el.w, el.h, el.rot);
  if (el.tail) {
    const pts: [number, number][] = [[el.tail.dx, el.tail.dy]];
    if (el.tail.bx != null && el.tail.by != null) pts.push([el.tail.bx, el.tail.by]);
    /* both renderers draw the tail flipped with the body — the bounds must
       flip too, or a mirrored tail printed past the bleed line */
    const fx = el.flipH ? -1 : 1, fy = el.flipV ? -1 : 1;
    for (const [dx, dy] of pts) {
      const [px, py] = rotVec(dx * fx, dy * fy, el.rot);
      b.x0 = Math.min(b.x0, cx + px); b.x1 = Math.max(b.x1, cx + px);
      b.y0 = Math.min(b.y0, cy + py); b.y1 = Math.max(b.y1, cy + py);
    }
  }
  return b;
}

let arcMeasure: HTMLCanvasElement | null = null;

/* TEXT BOXES & SFX LETTERING: the box — widened by the envelope warp when
   the ink has been bent outside it. Rotation happens about the ELEMENT's
   center (that is what CSS and the canvas both do), so the warped sub-rect
   must orbit that point — not its own center. */
export function textInkBounds(el: TextEl): TrimRect {
  let { x, y } = el, w = el.w, h = el.h;
  const env = el.ts.env;
  if (env && isWarped(env as Warp)) {
    const wb = warpBounds(env as Warp);           // in units of the box
    /* mirrored ink: the bounds mirror inside the box like the render does */
    const bx0 = el.flipH ? 1 - wb.x1 : wb.x0, bx1 = el.flipH ? 1 - wb.x0 : wb.x1;
    const by0 = el.flipV ? 1 - wb.y1 : wb.y0, by1 = el.flipV ? 1 - wb.y0 : wb.y1;
    x = el.x + bx0 * el.w; w = (bx1 - bx0) * el.w;
    y = el.y + by0 * el.h; h = (by1 - by0) * el.h;
  } else if (el.warp && typeof document !== "undefined") {
    /* arc-bent SFX bulges past its box (up to ~R above it): the same
       layout the renderers use, so the bleed clip catches the arc too */
    try {
      const c = arcMeasure ??= document.createElement("canvas");
      const cx2 = c.getContext("2d");
      if (cx2) {
        cx2.font = fontString(el.ts);
        let t = (el.ts.caps ? el.text.toUpperCase() : el.text).replace(/\s*\n\s*/g, " ");
        if (el.ts.crossbarI) t = applyCrossbarI(t, el.ts.font, el.ts.crossbarAll);
        const chars = t.match(/\P{M}\p{M}*/gu) || [];
        const widths = chars.map((ch) => cx2.measureText(ch).width + (el.ts.tracking ?? 0));
        const st = textStretch(el.ts);          // the arc is laid out unstretched, then scaled up
        let ex = el.w / 2, ey = el.h / 2;
        arcTextLayout(widths, el.warp).forEach((q, i) => {
          const hw = widths[i] / 2, hh = el.ts.size / 2, cs = Math.abs(Math.cos(q.rot)), sn = Math.abs(Math.sin(q.rot));
          ex = Math.max(ex, Math.abs(q.x) + cs * hw + sn * hh);
          ey = Math.max(ey, (Math.abs(q.y) + sn * hw + cs * hh) * st);
        });
        x = el.x + el.w / 2 - ex; w = ex * 2;
        y = el.y + el.h / 2 - ey; h = ey * 2;
      }
    } catch { /* keep the box */ }
  }
  if (!el.rot) return { x0: x, x1: x + w, y0: y, y1: y + h };
  const cx = el.x + el.w / 2, cy = el.y + el.h / 2;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [px, py] of [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]) {
    const [rx, ry] = rotVec(px - cx, py - cy, el.rot);
    x0 = Math.min(x0, cx + rx); x1 = Math.max(x1, cx + rx);
    y0 = Math.min(y0, cy + ry); y1 = Math.max(y1, cy + ry);
  }
  return { x0, x1, y0, y1 };
}

/* STAMPS: dropped SFX art follows the lettering rules — its `stamp` mark
   is what distinguishes it from page artwork */
export function stampInkBounds(el: ImageEl): TrimRect {
  return rotBox(el.x + el.w / 2, el.y + el.h / 2, el.w, el.h, el.rot);
}

const pastTrim = (b: TrimRect, r: TrimRect) =>
  b.x0 < r.x0 - 0.5 || b.x1 > r.x1 + 0.5 || b.y0 < r.y0 - 0.5 || b.y1 > r.y1 + 0.5;
const pastSpine = (b: TrimRect, trimX: number, side: 1 | -1) =>
  side === 1 ? b.x1 > trimX + 0.5 : b.x0 < trimX - 0.5;

const grown = (b: TrimRect, d: number): TrimRect => ({ x0: b.x0 - d, y0: b.y0 - d, x1: b.x1 + d, y1: b.y1 + d });
export function balloonCrossesTrim(el: BalloonEl, r: TrimRect) { return pastTrim(grown(balloonInkBounds(el), balloonHalo(el)), r); }
export function textCrossesTrim(el: TextEl, r: TrimRect) { return pastTrim(grown(textInkBounds(el), textHalo(el.ts)), r); }
export function stampCrossesTrim(el: ImageEl, r: TrimRect) { return !!el.stamp && pastTrim(stampInkBounds(el), r); }

export function balloonCrossesSpine(el: BalloonEl, trimX: number, side: 1 | -1) { return pastSpine(grown(balloonInkBounds(el), balloonHalo(el)), trimX, side); }
export function textCrossesSpine(el: TextEl, trimX: number, side: 1 | -1) { return pastSpine(grown(textInkBounds(el), textHalo(el.ts)), trimX, side); }
export function stampCrossesSpine(el: ImageEl, trimX: number, side: 1 | -1) { return !!el.stamp && pastSpine(stampInkBounds(el), trimX, side); }

/* dispatch to each item's own test; anything else (art, panels) is exempt */
/* the ink bounds of anything the bleed line governs (null for page art) */
export function elInkBounds(el: El): TrimRect | null {
  if (el.type === "balloon") return balloonInkBounds(el);
  if (el.type === "text") return textInkBounds(el);
  if (el.type === "image" && el.stamp) return stampInkBounds(el);
  return null;
}
/* An item that is (all but) entirely past the bleed line: what the trim
   leaves of it is thinner than a couple of page units — a hairline of a
   balloon outline at the trim, from a box that slid off the page where
   the editor (which clips at the page edge) no longer shows it. Those
   hairlines printed as "weird black lines"; such an item draws NOTHING. */
export function trimSliver(el: El, r: TrimRect): boolean {
  const b = elInkBounds(el);
  if (!b) return false;
  const w = Math.min(b.x1, r.x1) - Math.max(b.x0, r.x0);
  const h = Math.min(b.y1, r.y1) - Math.max(b.y0, r.y0);
  return w < 2 || h < 2;
}
export function elCrossesTrim(el: El, r: TrimRect): boolean {
  if (el.type === "balloon") return balloonCrossesTrim(el, r);
  if (el.type === "text") return textCrossesTrim(el, r);
  if (el.type === "image") return stampCrossesTrim(el, r);
  return false;
}
export function elCrossesSpine(el: El, trimX: number, side: 1 | -1): boolean {
  if (el.hidden) return false;   // hidden layers don't carry across the spine
  if (el.type === "balloon") return balloonCrossesSpine(el, trimX, side);
  if (el.type === "text") return textCrossesSpine(el, trimX, side);
  if (el.type === "image") return stampCrossesSpine(el, trimX, side);
  return false;
}

/* all of one page's elements, in order, with join bands interleaved */
function drawPageEls(
  ctx: CanvasRenderingContext2D, page: Page, assets: Assets, letteringOnly: boolean,
  lc?: LetterClip | null,
  /* with a spread partner the cutouts get their own final pass on top of
     the partner's overhang — drawing them here too composited feathered
     edges twice */
  skipCutouts = false,
) {
  const links = joinLinks(page);
  const clipAtTrim = () => {
    const c = lc as { x0: number; y0: number; x1: number; y1: number };
    ctx.save();
    const p = new Path2D();
    p.rect(c.x0, c.y0, c.x1 - c.x0, c.y1 - c.y0);
    ctx.clip(p);
  };
  page.els.forEach((el, i) => {
    if (lc?.mode === "only") {
      if (!elCrossesSpine(el, lc.trimX, lc.side)) {
        for (const l of links) {
          if (l.afterIndex === i && (elCrossesSpine(l.child, lc.trimX, lc.side) || elCrossesSpine(l.base, lc.trimX, lc.side)))
            drawJoinBand(ctx, page, l);
        }
        return;
      }
    }
    const clip = lc?.mode === "clip" && elCrossesTrim(el, lc);
    /* nothing of it is really on the page: skip it rather than print the
       hairline the trim would leave */
    const sliver = lc?.mode === "clip" && trimSliver(el, lc);
    if (clip) clipAtTrim();
    /* lettering-only keeps SFX STAMPS — they follow the lettering rules */
    const artOnly = el.type === "panel" || el.type === "action" || (el.type === "image" && !el.stamp);
    const deferredCut = skipCutouts && el.type === "image" && el.cut;
    if (!sliver && !(letteringOnly && artOnly) && !deferredCut) {
      if (el.type === "balloon") {
        const { el: bEl, base } = resolveBalloon(page, el);
        let merge: MergeInfo | null = null;
        if (base) {
          const bg = balloonGeom(resolveBalloon(page, base).el);
          const [rx, ry] = rotVec(
            base.x + base.w / 2 - (el.x + el.w / 2),
            base.y + base.h / 2 - (el.y + el.h / 2), -el.rot);
          merge = {
            d: bg.d,
            bodyD: balloonGeom({ ...base, tail: null, band: false, attachTo: null }).d,
            color: base.fill.a,
            cx: el.w / 2 + rx, cy: el.h / 2 + ry,
            rot: base.rot - el.rot, bw: base.w, bh: base.h,
            ...(aabbOverlap(el, base) ? {} : { stroke: base.stroke, strokeW: base.strokeW }),
          };
        }
        const jg = joinGroupRect(page, el);
        const joinRect = jg ? { x: jg.x - el.x, y: jg.y - el.y, w: jg.w, h: jg.h } : null;
        drawEl(ctx, bEl as BalloonEl, assets, merge, joinRect);
      } else {
        drawEl(ctx, el, assets);
      }
    }
    if (clip) ctx.restore();
    /* each join link's connector band paints right after the LATER of its
       two partners (same pass structure as the editor's renderJoinBands) */
    for (const l of links) {
      if (l.afterIndex !== i) continue;
      if (l.child.hidden || l.base.hidden) continue;   // no band to a hidden layer
      const bandClip = lc?.mode === "clip" &&
        (elCrossesTrim(l.child, lc) || elCrossesTrim(l.base, lc));
      if (bandClip) clipAtTrim();
      drawJoinBand(ctx, page, l);
      if (bandClip) ctx.restore();
    }
  });
}

/* The spread partner whose overhang continues onto page i, with the
   translation that joins the two at the SPINE: facing pages meet at their
   trim lines, so the partner's origin sits a page-width minus BOTH inner
   bleeds away. An element spanning the spread (a double-page KABLAAAM)
   therefore stops at one page's trim and resumes at the partner's — and in
   Two-Page Print View, where the inner bleeds are dropped, the two halves
   connect seamlessly. */
export function spreadNeighbor(doc: Doc, i: number): { page: Page; dx: number } | null {
  const pn = i + 1;
  if (pn === 1) return null;                     // page 1 is a cover — no partner
  const j = pn % 2 === 0 ? i + 1 : i - 1;
  if (j < 0 || j >= doc.pages.length) return null;
  const a = doc.pages[i], b = doc.pages[j];
  return j === i + 1
    ? { page: b, dx: a.w - pageBleed(a) - pageBleed(b) }
    : { page: b, dx: -(b.w - pageBleed(b) - pageBleed(a)) };
}

export async function renderPageToCanvas(
  page: Page, assets: Assets, scale = 1, letteringOnly = false,
  neighbor?: { page: Page; dx: number } | null,
): Promise<HTMLCanvasElement> {
  const srcs: string[] = [];
  for (const el of [...page.els, ...(neighbor?.page.els ?? [])]) {
    if ((el.type === "panel" || el.type === "image" || el.type === "balloon") && el.img && assets[el.img]) srcs.push(assets[el.img]);
  }
  await Promise.all(srcs.map((s) => loadImage(s).catch(() => null)));
  /* the fonts are font-display:swap web fonts the browser only fetches when
     DOM text uses them; setting ctx.font never triggers a load and
     fonts.ready resolves at once when nothing is in flight — so a page
     never scrolled to this session exported in the fallback face */
  if (typeof document !== "undefined" && document.fonts?.load) {
    const want = new Set<string>();
    for (const el of [...page.els, ...(neighbor?.page.els ?? [])]) {
      if (el.type !== "balloon" && el.type !== "text") continue;
      const fam = FONTS[el.ts.font]?.css || FONTS.comicneue.css;
      want.add(`${el.ts.italic ? "italic " : ""}${el.ts.bold ? "700" : "400"} 16px ${fam}`);
      if (el.runs?.length) for (const b of [false, true]) for (const i of [false, true]) want.add(`${i ? "italic " : ""}${b ? "700" : "400"} 16px ${fam}`);
    }
    try { await Promise.all([...want].map((f) => document.fonts.load(f).catch(() => []))); } catch { /* ignore */ }
  }
  if (typeof document !== "undefined" && document.fonts?.ready) {
    try { await document.fonts.ready; } catch { /* ignore */ }
  }

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(page.w * scale));
  canvas.height = Math.max(1, Math.round(page.h * scale));
  /* pre-flight the size: past the engine's canvas limit toBlob returns null
     and the export failed with a bare "render failed" — say what the
     limit is and what to do (iOS Safari caps a canvas at ~16.7 Mpx) */
  const px = canvas.width * canvas.height;
  const ios = typeof navigator !== "undefined" && (/iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));
  const cap = ios ? 16_777_216 : 268_435_456;
  if (px > cap) {
    throw new Error(`This page would be ${canvas.width}×${canvas.height} px, more than ${ios ? "iOS" : "this browser"} can render in one canvas — export at a lower DPI${ios ? " or from a desktop browser" : ""}.`);
  }
  const ctx = canvas.getContext("2d")!;
  ctx.scale(scale, scale);
  // lettering-only export: transparent background, no panels/artwork —
  // just balloons and lettering, for handing back to the artist/production
  if (!letteringOnly) paintFill(ctx, page.bg, page.w, page.h);
  /* The bleed line is a hard border for balloons/text/lettering/stamps in
     every render — each is cut at this page's trim rect (art is exempt) */
  const b = pageBleed(page);
  const trim: TrimRect = { x0: b, y0: b, x1: page.w - b, y1: page.h - b };
  drawPageEls(ctx, page, assets, letteringOnly, { mode: "clip", ...trim }, !!neighbor && !letteringOnly);
  if (neighbor) {
    /* Spread partner pass: ONLY the partner's balloons/text/stamps that
       cross ITS spine-side bleed line carry over — the partner's art stays
       put. They draw from the trim join outward, so the piece that sat
       past the partner's bleed line lands on THIS page starting at our own
       bleed line (the two trims coincide — also where Print View joins). */
    const spineSide: 1 | -1 = neighbor.dx > 0 ? 1 : -1;
    ctx.save();
    const clip = new Path2D();
    /* our exact trim rect — the DOM copy clips to the same rectangle */
    clip.rect(trim.x0, trim.y0, trim.x1 - trim.x0, trim.y1 - trim.y0);
    ctx.clip(clip);
    ctx.translate(neighbor.dx, 0);
    /* partner's spine is on its opposite side */
    const nSide: 1 | -1 = spineSide === 1 ? -1 : 1;
    const nTrim = nSide === -1 ? pageBleed(neighbor.page) : neighbor.page.w - pageBleed(neighbor.page);
    drawPageEls(ctx, neighbor.page, assets, letteringOnly,
      { mode: "only", side: nSide, trimX: nTrim });
    ctx.restore();
    /* Tuck cutouts are foreground ART — they sit in front of any lettering,
       including the partner's overhang, so a cross-spine tuck reads as the
       art passing in front of the double-page SFX. */
    if (!letteringOnly) {
      for (const el of page.els) {
        if (el.type === "image" && el.cut) drawEl(ctx, el, assets);
      }
    }
  }
  clearShadow(ctx);
  /* page ADJUSTMENT LAYERS: the finished page runs through the same SVG
     filter chain the editor shows live — lettering-only exports skip the
     grade (they hand clean lettering back to production) */
  if (!letteringOnly) {
    const grade = pageAdjustLayers(page);
    if (grade.length) return pageAdjustCanvas(canvas, grade, scale);
  }
  return canvas;
}

/* One join link's connector band — the export twin of JoinBandShape.
   Painted after BOTH partner balloons: the band fill covers the outline
   crossings at both junctions (open into each body), only the two sides get
   inked, and the partner's speaker-tail wedge is redrawn on top so the band
   falls behind it. Independent per link, whatever the chain looks like. */
function drawJoinBand(ctx: CanvasRenderingContext2D, page: Page, link: JoinLink) {
  const { el: bEl, base } = resolveBalloon(page, link.child);
  if (!base || !bEl.band) return;             // melted or detached — no band
  const g = balloonGeom(bEl);
  if (!g.bandFill) return;
  const el = bEl;
  ctx.save();
  ctx.globalAlpha = el.opacity ?? 1;
  ctx.translate(el.x + el.w / 2, el.y + el.h / 2);
  ctx.rotate(deg2rad(el.rot || 0));
  ctx.scale(el.flipH ? -1 : 1, el.flipV ? -1 : 1);
  ctx.translate(-el.w / 2, -el.h / 2);
  const jg = joinGroupRect(page, link.child);
  const joinRect = jg ? { x: jg.x - el.x, y: jg.y - el.y, w: jg.w, h: jg.h } : null;
  ctx.setLineDash([]);
  if (el.fill.kind === "gradient") {
    /* the band carries the shared join-group gradient, so the join reads as
       one continuous shape instead of restarting at the junction */
    paintFill(ctx, el.fill, el.w, el.h, new Path2D(g.bandFill), joinRect);
  } else {
    ctx.fillStyle = el.fill.a;
    ctx.fill(new Path2D(g.bandFill));
  }
  if (g.bandEdges && el.strokeW > 0) {
    /* the band's sides are inked like this balloon's outline (a whisper's
       dashes) — the editor's JoinBandShape does the same */
    ctx.strokeStyle = el.stroke;
    ctx.lineWidth = el.strokeW;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.setLineDash(g.dash ?? []);
    ctx.stroke(new Path2D(g.bandEdges));
    ctx.setLineDash([]);
  }
  /* partner's speaker-tail WEDGE (tailed shape XOR plain body, evenodd) on
     top of the band — the opening into the partner's body stays untouched */
  const bg = balloonGeom(resolveBalloon(page, base).el);
  const bodyD = balloonGeom({ ...base, tail: null, band: false, attachTo: null }).d;
  if (base.strokeW > 0 && bodyD !== bg.d) {
    const [rx, ry] = rotVec(
      base.x + base.w / 2 - (el.x + el.w / 2),
      base.y + base.h / 2 - (el.y + el.h / 2), -el.rot);
    ctx.save();
    const m = new DOMMatrix();
    m.translateSelf(el.w / 2 + rx, el.h / 2 + ry);
    m.rotateSelf(base.rot - el.rot);
    m.translateSelf(-base.w / 2, -base.h / 2);
    const clip = new Path2D();
    clip.addPath(new Path2D(bodyD), m);
    clip.addPath(new Path2D(bg.d), m);
    ctx.clip(clip, "evenodd");
    const tailP = new Path2D();
    tailP.addPath(new Path2D(bg.d), m);
    if (el.fill.kind === "gradient" && joinRect) {
      /* gradient join: the wedge carries the shared gradient (see editor) */
      paintFill(ctx, el.fill, el.w, el.h, tailP, joinRect);
    } else {
      ctx.fillStyle = base.fill.a;
      ctx.fill(tailP);
    }
    ctx.strokeStyle = base.stroke;
    ctx.lineWidth = base.strokeW;
    ctx.lineJoin = "round";
    ctx.setLineDash(bg.dash ?? []);    // the partner's own outline style
    ctx.stroke(tailP);
    ctx.setLineDash([]);
    ctx.restore();
  }
  ctx.restore();
}

function download(blob: Blob, filename: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/* Minimal uncompressed RGB TIFF encoder (little-endian, single strip),
   with proper resolution tags so print shops see the right DPI. */
function encodeTiff(img: ImageData, dpi: number): Uint8Array {
  const { width: w, height: h, data } = img;
  const pixBytes = w * h * 3;
  const headerSize = 8;
  const bpsOff = headerSize + pixBytes + (pixBytes % 2);   // BitsPerSample [8,8,8], word-aligned
  const xResOff = bpsOff + 6;                    // rational
  const yResOff = xResOff + 8;
  const ifdOff = yResOff + 8;
  const entryCount = 12;
  const buf = new ArrayBuffer(ifdOff + 2 + entryCount * 12 + 4);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);

  view.setUint16(0, 0x4949, true);      // II little-endian
  view.setUint16(2, 42, true);
  view.setUint32(4, ifdOff, true);

  let p = headerSize;
  for (let i = 0; i < w * h; i++) {
    bytes[p++] = data[i * 4];
    bytes[p++] = data[i * 4 + 1];
    bytes[p++] = data[i * 4 + 2];
  }
  view.setUint16(bpsOff, 8, true); view.setUint16(bpsOff + 2, 8, true); view.setUint16(bpsOff + 4, 8, true);
  view.setUint32(xResOff, dpi, true); view.setUint32(xResOff + 4, 1, true);
  view.setUint32(yResOff, dpi, true); view.setUint32(yResOff + 4, 1, true);

  let e = ifdOff;
  view.setUint16(e, entryCount, true); e += 2;
  const entry = (tag: number, type: number, count: number, value: number) => {
    view.setUint16(e, tag, true);
    view.setUint16(e + 2, type, true);
    view.setUint32(e + 4, count, true);
    if (type === 3 && count === 1) view.setUint16(e + 8, value, true);
    else view.setUint32(e + 8, value, true);
    e += 12;
  };
  entry(256, 4, 1, w);          // ImageWidth
  entry(257, 4, 1, h);          // ImageLength
  entry(258, 3, 3, bpsOff);     // BitsPerSample
  entry(259, 3, 1, 1);          // Compression: none
  entry(262, 3, 1, 2);          // Photometric: RGB
  entry(273, 4, 1, headerSize); // StripOffsets
  entry(277, 3, 1, 3);          // SamplesPerPixel
  entry(278, 4, 1, h);          // RowsPerStrip
  entry(279, 4, 1, pixBytes);   // StripByteCounts
  entry(282, 5, 1, xResOff);    // XResolution
  entry(283, 5, 1, yResOff);    // YResolution
  entry(296, 3, 1, 2);          // ResolutionUnit: inch
  view.setUint32(e, 0, true);   // next IFD: none
  return bytes;
}

export type ImageFormat = "png" | "jpg" | "tiff";

/* dpi controls output resolution: scale = dpi / 225 (the native page dpi). */
export async function pageImageBlob(page: Page, assets: Assets, format: ImageFormat, dpi = 225, letteringOnly = false, neighbor?: { page: Page; dx: number } | null): Promise<Blob> {
  const canvas = await renderPageToCanvas(page, assets, dpi / 225, letteringOnly, neighbor);
  if (format === "tiff") {
    const ctx = canvas.getContext("2d")!;
    const tiff = encodeTiff(ctx.getImageData(0, 0, canvas.width, canvas.height), dpi);
    return new Blob([tiff.buffer as ArrayBuffer], { type: "image/tiff" });
  }
  const blob = await new Promise<Blob | null>((res) =>
    canvas.toBlob(res, format === "jpg" ? "image/jpeg" : "image/png", 0.92));
  if (!blob) throw new Error(`The page could not be rendered at ${dpi} dpi (${canvas.width}×${canvas.height} px) — try a lower DPI.`);
  return blob;
}

export async function exportPageImage(page: Page, assets: Assets, filename: string, format: ImageFormat, dpi = 225, letteringOnly = false, neighbor?: { page: Page; dx: number } | null) {
  download(await pageImageBlob(page, assets, format, dpi, letteringOnly, neighbor), filename);
}

export async function pageJpegBlob(page: Page, assets: Assets, dpi = 225, neighbor?: { page: Page; dx: number } | null): Promise<Blob> {
  const canvas = await renderPageToCanvas(page, assets, dpi / 225, false, neighbor);
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.9));
  if (!blob) throw new Error(`The page could not be rendered at ${dpi} dpi (${canvas.width}×${canvas.height} px) — try a lower DPI.`);
  return blob;
}

export async function pageJpegBytes(page: Page, assets: Assets, dpi = 225, neighbor?: { page: Page; dx: number } | null): Promise<Uint8Array> {
  return new Uint8Array(await (await pageJpegBlob(page, assets, dpi, neighbor)).arrayBuffer());
}

export { download };

export async function exportPagePNG(page: Page, assets: Assets, filename: string, neighbor?: { page: Page; dx: number } | null) {
  return exportPageImage(page, assets, filename, "png", 225, false, neighbor);
}

export async function pageThumbnail(page: Page, assets: Assets, maxW = 160, neighbor?: { page: Page; dx: number } | null): Promise<string> {
  const canvas = await renderPageToCanvas(page, assets, Math.min(1, maxW / page.w), false, neighbor);
  return canvas.toDataURL("image/jpeg", 0.75);
}

export function docThumbnail(doc: Doc, assets: Assets): Promise<string> {
  return pageThumbnail(doc.pages[0], assets, 200);
}
