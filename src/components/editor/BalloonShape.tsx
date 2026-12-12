"use client";
import React from "react";
/* ComicLettering Studio — balloon SVG renderer
   split out of Editor.tsx (module-level code, unchanged). */
import { BalloonEl } from "@/lib/model";
import { balloonGeom } from "@/lib/geometry";
import { glowPasses, shapeGlowSize } from "@/lib/glows";
import { fillOverlayTile, fillOverlayURL, isRepeating } from "@/lib/fills";

/* ---------------- balloon SVG ---------------- */

export interface MergeBaseInfo { d: string; bodyD?: string; color: string; tf: string; stroke?: string; strokeW?: number }

export function BalloonShape({ el, mergeBase, imgSrc, joinRect }: {
  el: BalloonEl; mergeBase?: MergeBaseInfo | null; imgSrc?: string | null;
  /* bounding box of this balloon's JOIN GROUP in el-local coords — gradients
     span it (and pattern tiles anchor to it) so the fill flows continuously
     across joined bubbles instead of restarting in each one */
  joinRect?: { x: number; y: number; w: number; h: number } | null;
}) {
  const g = balloonGeom(el);
  const f = el.fill;
  const gid = `grad-${el.id}`, cid = `clip-${el.id}`, pid = `pat-${el.id}`, mid = `melt-${el.id}`, hid = `halo-${el.id}`;
  /* The shape's glow is an SVG filter that keeps ONLY the halo (the blurred
     passes with the shape's own alpha knocked out), drawn under the body.
     A joined balloon feeds the filter the UNION of itself and its partner,
     so the halo wraps the merged blob and nothing is painted across the
     seam — two glowing bubbles that melt together glow as one. (The old
     CSS drop-shadow haloed each body on its own, and the later bubble's
     halo showed across the earlier one.) */
  const halo = el.glow && el.glow !== "none" ? glowPasses(el.glow, shapeGlowSize(el.w, el.h), el.glowW ?? 1) : [];
  /* melt (overlapping join): the two same-colour bodies union on their own —
     we must NOT fill the partner over this SVG (that painted over the
     partner's own text). Instead mask THIS balloon's outline so its seam
     inside the partner vanishes; the partner's seam inside us is already
     hidden by our fill. */
  const melt = !!mergeBase && !mergeBase.strokeW;
  const tile = f.kind !== "solid" && f.kind !== "gradient" ? fillOverlayTile(f) : null;
  const tileURL = tile ? fillOverlayURL(f) : null;
  const needClip = !!tileURL || !!imgSrc;
  const repeating = isRepeating(f);
  let fillRef = "#ffffff";
  if (f.kind === "solid") fillRef = f.a;
  else if (f.kind === "gradient") fillRef = `url(#${gid})`;
  else fillRef = f.a;
  return (
    <svg
      width={el.w} height={el.h}
      style={{ position: "absolute", inset: 0, overflow: "visible", filter: el.shadow ? "drop-shadow(8px 8px 10px #00000059)" : undefined }}
    >
      <defs>
        {f.kind === "gradient" && (() => {
          const stops = f.stops?.length
            ? f.stops.map(([c, p], i) => <stop key={i} offset={p} stopColor={c} />)
            : <><stop offset="0" stopColor={f.a} /><stop offset="1" stopColor={f.b} /></>;
          if (joinRect) {
            /* joined balloons: ONE gradient across the whole group, in user
               space (same axis formula as export's paintFill) — a per-bubble
               gradient restarts at the join and draws a seam line there */
            const rad = ((f.angle - 90) * Math.PI) / 180;
            const cx = joinRect.x + joinRect.w / 2, cy = joinRect.y + joinRect.h / 2;
            const len = (Math.abs(Math.cos(rad)) * joinRect.w + Math.abs(Math.sin(rad)) * joinRect.h) / 2;
            return (
              <linearGradient id={gid} gradientUnits="userSpaceOnUse"
                x1={cx - Math.cos(rad) * len} y1={cy - Math.sin(rad) * len}
                x2={cx + Math.cos(rad) * len} y2={cy + Math.sin(rad) * len}>
                {stops}
              </linearGradient>
            );
          }
          /* user space over the ELEMENT box — the bounding-box default spanned
             the body PLUS the tail, so the ramp ran to the tail tip and the
             export (which spans the box) showed a different gradient */
          const rad = ((f.angle - 90) * Math.PI) / 180;
          const cx = el.w / 2, cy = el.h / 2;
          const len = (Math.abs(Math.cos(rad)) * el.w + Math.abs(Math.sin(rad)) * el.h) / 2;
          return (
            <linearGradient id={gid} gradientUnits="userSpaceOnUse"
              x1={cx - Math.cos(rad) * len} y1={cy - Math.sin(rad) * len}
              x2={cx + Math.cos(rad) * len} y2={cy + Math.sin(rad) * len}>
              {stops}
            </linearGradient>
          );
        })()}
        {needClip && <clipPath id={cid}><path d={g.d} /></clipPath>}
        {tileURL && repeating && tile && (
          /* joined balloons anchor the tiling to the group box so the pattern
             phase matches across both bubbles */
          <pattern id={pid} patternUnits="userSpaceOnUse" width={tile.width} height={tile.height}
            x={joinRect ? joinRect.x : 0} y={joinRect ? joinRect.y : 0}>
            <image href={tileURL} width={tile.width} height={tile.height} />
          </pattern>
        )}
        {halo.length > 0 && (
          <filter id={hid} x="-100%" y="-100%" width="300%" height="300%" colorInterpolationFilters="sRGB">
            {/* the passes CHAIN like a CSS drop-shadow list: each one blurs
                the shape PLUS the halos before it, so spread and density
                build up pass by pass — the look the lettering glow has */}
            {halo.map((p, i) => (
              <React.Fragment key={i}>
                <feGaussianBlur in={i === 0 ? "SourceAlpha" : `m${i - 1}`} stdDeviation={p.blur / 2} result={`b${i}`} />
                <feComponentTransfer in={`b${i}`} result={`a${i}`}><feFuncA type="linear" slope="1.6" /></feComponentTransfer>
                <feFlood floodColor={p.color} result={`c${i}`} />
                <feComposite in={`c${i}`} in2={`a${i}`} operator="in" result={`g${i}`} />
                <feMerge result={`m${i}`}><feMergeNode in={`g${i}`} /><feMergeNode in={i === 0 ? "SourceAlpha" : `m${i - 1}`} /></feMerge>
              </React.Fragment>
            ))}
            {/* the halo only — nothing inside the shape (or the union) */}
            <feComposite in={`m${halo.length - 1}`} in2="SourceAlpha" operator="out" />
          </filter>
        )}
        {melt && mergeBase && (
          /* white = keep, black = drop: hide this balloon's outline where it
             crosses INTO the partner, so the melted blob has no inner seam */
          <mask id={mid} maskUnits="userSpaceOnUse" x={-el.w} y={-el.h} width={el.w * 3} height={el.h * 3}>
            <rect x={-el.w} y={-el.h} width={el.w * 3} height={el.h * 3} fill="white" />
            <path d={mergeBase.d} transform={mergeBase.tf} fill="black" />
          </mask>
        )}
      </defs>
      {halo.length > 0 && (
        <g filter={`url(#${hid})`}>
          <path d={g.d} fill="#000" />
          {mergeBase && <path d={mergeBase.d} transform={mergeBase.tf} fill="#000" />}
        </g>
      )}
      {mergeBase && el.strokeW > 0 && !g.noStroke && (
        /* joined balloons: stroke under, fills over → outlines union */
        <path d={g.d} fill="none" stroke={el.stroke} strokeWidth={el.strokeW * 2}
          strokeLinejoin="round" strokeDasharray={g.dash ? g.dash.join(" ") : undefined}
          mask={melt ? `url(#${mid})` : undefined} />
      )}
      <path d={g.d} fill={fillRef} />
      {tileURL && (repeating
        ? <rect x={-el.w} y={-el.h} width={el.w * 3} height={el.h * 3} fill={`url(#${pid})`} clipPath={`url(#${cid})`} />
        : <image href={tileURL} x={0} y={0} width={el.w} height={el.h} preserveAspectRatio="none" clipPath={`url(#${cid})`} />)}
      {imgSrc && (
        <image href={imgSrc} x={0} y={0} width={el.w} height={el.h}
          preserveAspectRatio="xMidYMid slice" clipPath={`url(#${cid})`} />
      )}
      {/* the connector band, its junction covers and the partner's tail wedge
          are NOT drawn here — each join link paints its own JoinBandShape
          overlay after BOTH partners, so a chain's links stay independent */}
      {!mergeBase && el.strokeW > 0 && !g.noStroke && (
        <path d={g.d} fill="none" stroke={el.stroke} strokeWidth={el.strokeW}
          strokeLinejoin="round" strokeDasharray={g.dash ? g.dash.join(" ") : undefined} />
      )}
      {!mergeBase && el.strokeW > 0 && g.d2 && (
        <path d={g.d2} fill="none" stroke={el.stroke} strokeWidth={el.strokeW}
          strokeLinejoin="round" strokeDasharray={g.dash ? g.dash.join(" ") : undefined} />
      )}
      {g.deco && el.strokeW > 0 && <path d={g.deco} fill={el.stroke} />}
    </svg>
  );
}

/* One join link's connector band, painted as its own overlay AFTER both
   partner balloons (see joinLinks in model.ts). Open connector rules: the
   band fill covers the outline crossings at BOTH junctions, only the two
   relatively-parallel sides get inked, and the partner's speaker-tail wedge
   is redrawn on top so the band reads as falling behind it. Because every
   link draws only its own band + wedge here, a third or fourth bubble in a
   chain can never re-ink a seam another link opened. */
export function JoinBandShape({ el, mergeBase, joinRect }: {
  /* the CHILD balloon of the link, already resolved (band tail aimed) */
  el: BalloonEl; mergeBase: MergeBaseInfo;
  joinRect?: { x: number; y: number; w: number; h: number } | null;
}) {
  const g = balloonGeom(el);
  if (!g.bandFill) return null;
  const f = el.fill;
  const gid = `bandgrad-${el.id}`, wid = `bandwedge-${el.id}`;
  const wedge = !!mergeBase.strokeW && !!mergeBase.bodyD && mergeBase.bodyD !== mergeBase.d;
  const fillRef = f.kind === "gradient" && joinRect ? `url(#${gid})` : f.a;
  return (
    <svg width={el.w} height={el.h} style={{ position: "absolute", inset: 0, overflow: "visible" }}>
      <defs>
        {f.kind === "gradient" && joinRect && (() => {
          /* the SHARED user-space gradient across the whole join group — the
             same axis formula as BalloonShape / export's paintFill */
          const stops = f.stops?.length
            ? f.stops.map(([c, p], i) => <stop key={i} offset={p} stopColor={c} />)
            : <><stop offset="0" stopColor={f.a} /><stop offset="1" stopColor={f.b} /></>;
          const rad = ((f.angle - 90) * Math.PI) / 180;
          const cx = joinRect.x + joinRect.w / 2, cy = joinRect.y + joinRect.h / 2;
          const len = (Math.abs(Math.cos(rad)) * joinRect.w + Math.abs(Math.sin(rad)) * joinRect.h) / 2;
          return (
            <linearGradient id={gid} gradientUnits="userSpaceOnUse"
              x1={cx - Math.cos(rad) * len} y1={cy - Math.sin(rad) * len}
              x2={cx + Math.cos(rad) * len} y2={cy + Math.sin(rad) * len}>
              {stops}
            </linearGradient>
          );
        })()}
        {wedge && (
          /* wedge = partner's full tailed shape XOR its plain body = the tail
             only (evenodd), in this balloon's coordinate space */
          <clipPath id={wid} clipPathUnits="userSpaceOnUse">
            <path d={`${mergeBase.bodyD} ${mergeBase.d}`} transform={mergeBase.tf} clipRule="evenodd" />
          </clipPath>
        )}
      </defs>
      {/* fill covers both outline crossings — both openings stay clear */}
      <path d={g.bandFill} fill={fillRef} stroke="none" />
      {g.bandEdges && el.strokeW > 0 && (
        <path d={g.bandEdges} fill="none" stroke={el.stroke} strokeWidth={el.strokeW}
          strokeLinejoin="round" strokeLinecap="round" />
      )}
      {wedge && (
        /* partner's speaker-tail wedge ON TOP of the band: same fill colour
           (or the shared gradient) + its two inked sides. Clipped to the
           wedge, so the band's opening into the partner body is untouched. */
        <g clipPath={`url(#${wid})`}>
          <path d={mergeBase.d} transform={mergeBase.tf}
            fill={f.kind === "gradient" && joinRect ? fillRef : mergeBase.color} />
          <path d={mergeBase.d} transform={mergeBase.tf} fill="none"
            stroke={mergeBase.stroke} strokeWidth={mergeBase.strokeW} strokeLinejoin="round" />
        </g>
      )}
    </svg>
  );
}
