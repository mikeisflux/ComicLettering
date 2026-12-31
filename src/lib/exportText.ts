/* The lettering engine of the canvas renderer — split out of exportPng.ts
   (1500-line cap): font strings, wrapping, rich runs, arc-warped SFX, the
   one styled-text entry point (brush, glow, stretch, envelope) and the CSS
   baseline probe. exportPng.ts re-exports fontString and drawStyledText, so
   every caller keeps importing from there. */
import { FONTS, TextRun, TextStyle, applyCrossbarI, lightenHex, textStretch } from "./model";
import { arcTextLayout } from "./geometry";
import { BrushKey, brushScale, brushTile } from "./brushes";
import { glowByKey, glowChain, glowPasses, glowReach } from "./glows";
import { Oval, wrapOval, wrapOvalRuns } from "./ovalText";
import { boltReach, boltSeed, drawBolts } from "./lightning";
import { Warp, drawWarped, isWarped, warpCells, warpStretch } from "./warp";

/* the context's current uniform scale (page units → device pixels) */
export function ctxScale(ctx: CanvasRenderingContext2D): number {
  /* the larger axis: a vertically stretched block must not come out soft */
  /* NOT clamped at 1: a page thumbnail renders at ~0.15, and shadows and
     glows sized for full scale came out 7× too large there */
  try { const m = ctx.getTransform(); return Math.max(0.01, Math.hypot(m.a, m.b), Math.hypot(m.c, m.d)); } catch { return 1; }
}

/* Canvas shadow offsets are in DEVICE space and ignore the transform; the
   editor's shadow lives inside the rotated/flipped element. Push the offset
   through the current transform so a turned balloon throws its shadow the
   same way in print as on screen. */
export function shadowOff(ctx: CanvasRenderingContext2D, o: number) {
  const m = ctx.getTransform();
  ctx.shadowOffsetX = (m.a + m.c) * o; ctx.shadowOffsetY = (m.b + m.d) * o;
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

/* How far lettering's ink can reach past its box: glow or lightning,
   outline, shadow, and letters taller than the box. The envelope warp
   renders the flat block with this much margin (editor and export alike). */
export function warpPad(ts: TextStyle): number {
  const glow = ts.glow && ts.glow !== "none" ? glowPasses(ts.glow, ts.size, ts.glowW ?? 1) : [];
  const bolt = glow.length ? glowByKey(ts.glow).bolt : undefined;
  const reach = Math.max(glow.length ? glowReach(glow) : 0, bolt ? ts.size * boltReach(ts.glowW ?? 1) * 1.1 : 0, ts.shadow ? ts.size * 0.17 : 0);
  return Math.ceil(ts.size * 0.3 + ts.outlineW + reach);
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
    /* …plus a margin (warpPad) for what hangs outside the box: the scratch
       used to end AT the box, so a warped word lost its glow, its shadow
       and half its outline along a straight line. The envelope still maps
       the box itself — the margin rides along outside it. */
    const M = warpPad(ts);
    /* oversample by the envelope's magnification (as the editor does) so
       stretched letters stay sharp in print; capped by canvas limits */
    const fs = Math.min(k * Math.min(4, warpStretch(env)), 8192 / Math.max(rw + 2 * M, rh + 2 * M));
    const sc = document.createElement("canvas");
    sc.width = Math.max(1, Math.ceil((rw + 2 * M) * fs));
    sc.height = Math.max(1, Math.ceil((rh + 2 * M) * fs));
    const sctx = sc.getContext("2d");
    if (sctx) {
      sctx.scale(fs, fs);
      sctx.translate(M - rx, M - ry);
      drawStyledText(sctx, { ...ts, env: undefined }, text, rect, warp, runs, oval);
      ctx.save();
      ctx.translate(rx, ry);
      /* mesh density from the OUTPUT size in device pixels */
      drawWarped(ctx, sc, (rw + 2 * M) * fs, (rh + 2 * M) * fs, env, rw, rh, warpCells(rw * k, rh * k), M / rw, M / rh, k);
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
