"use client";
/* Pointer-drag machinery for page elements — move (with snapping, convoys and
   the joined-balloon melt reset), resize (aspect locks, edge snapping,
   lettering scale-with-box), rotate, the balloon tail/bend/tilt levers and the
   lettering envelope. Split out of Editor.tsx verbatim (the 1500-line rule);
   behaviour is unchanged. */
import React, { useCallback } from "react";
import {
  Assets, BalloonEl, Doc, El, GRAB_MARGIN, ImageEl, PanelEl, TextEl, aabbOverlap, clamp,
  pageMargins, rotVec, textStretch } from "@/lib/model";
import { FLAT } from "@/lib/warp";
import { elCrossesSpine } from "@/lib/exportPng";
import { claimDrag, rejectPalm, releaseDrag } from "./penInput";
import { selectionInkRect } from "./textInk";

export const MIN_SIZE = 24;

/* ---------- joined-balloon helpers (drag-to-join, both directions) ---------- */

type PageLike = { els: El[] };

/* TOPMOST balloon under a page point (last in the array renders on top) —
   locked balloons still count: joining onto one doesn't move it. */
function topBalloonAt(p: PageLike, x: number, y: number, excludeId: string): BalloonEl | undefined {
  return [...p.els].reverse().find((o) =>
    o.type === "balloon" && o.id !== excludeId &&
    x >= o.x && x <= o.x + o.w && y >= o.y && y <= o.y + o.h) as BalloonEl | undefined;
}

const chainReaches = (p: PageLike, from: BalloonEl, targetId: string): boolean => {
  let n: BalloonEl | undefined = from;
  for (let i = 0; i < 32 && n; i++) {
    if (n.id === targetId) return true;
    n = n.attachTo
      ? p.els.find((o) => o.id === n!.attachTo && o.type === "balloon") as BalloonEl | undefined
      : undefined;
  }
  return false;
};

/* Join `cur` onto `hit` — in EITHER direction. Bubbles join in any order:
   when the target sits downstream of the dragged bubble (its chain leads
   back here), a naive attach would loop the chain, so the links between the
   two are re-rooted first (every pair stays connected, nothing can cycle).
   Grabbing any bubble's tail or connector and dropping it on any neighbour
   always works. */
function joinTo(p: PageLike, cur: BalloonEl, hit: BalloonEl) {
  if (chainReaches(p, hit, cur.id)) {
    /* reverse the links from the target up to (not including) this bubble */
    let n: BalloonEl | undefined = hit;
    let prev: BalloonEl | null = null;
    for (let i = 0; i < 32 && n && n.id !== cur.id; i++) {
      const up: BalloonEl | undefined = n.attachTo
        ? p.els.find((o) => o.id === n!.attachTo && o.type === "balloon") as BalloonEl | undefined
        : undefined;
      n.attachTo = prev ? prev.id : null;
      if (n.tail) { delete n.tail.bx; delete n.tail.by; delete n.tail.tx; delete n.tail.ty; }
      prev = n;
      n = up;
    }
  }
  cur.attachTo = hit.id;
}

export type DragMode =
  | "move" | "resize" | "rotate" | "tail" | "bow" | "tilt" | "envelope"
  /* slide the ARTWORK inside a panel/image frame (Alt-drag) — the frame
     itself never moves */
  | "panArt";

/* plain structural ref shape — the hook only needs `.current` */
interface Ref<T> { current: T }

export interface DragDeps {
  pagePoint: (e: { clientX: number; clientY: number }) => { x: number; y: number };
  commit: () => void;
  force: () => void;
  zoom: number;
  docRef: Ref<Doc | null>;
  pageIndexRef: Ref<number>;
  selIdsRef: Ref<string[]>;
  snapRef: Ref<{ x: number | null; y: number | null }>;
  dragTipRef: Ref<{ x: number; y: number; w: number; h: number; mode: string; live: boolean; warn?: string } | null>;
  setSelIds: (ids: string[]) => void;
  /* spread view: called on releasing a MOVE drag with the raw client point;
     returns true if the drop landed on the facing page and the elements
     were transferred there (the transfer commits for itself). */
  crossPageDropRef: Ref<((mainId: string, clientX: number, clientY: number) => boolean) | null>;
  /* single-page view with a facing partner in the book: the spine-side
     bleed line, so dragging lettering across it can warn that the piece
     will continue on the facing page (null = no warning needed) */
  spineWarnRef: Ref<{ side: 1 | -1; trimX: number; facing: number } | null>;
  /* asset id → object/data URL — the panArt mode needs the artwork's
     natural size to convert pointer pixels into pan fractions */
  assetsRef: Ref<Assets>;
}

export function useStartDrag(deps: DragDeps) {
  const { pagePoint, commit, force, zoom, docRef, pageIndexRef, selIdsRef, snapRef, dragTipRef, setSelIds, crossPageDropRef, spineWarnRef, assetsRef } = deps;
  return useCallback((
    e: React.PointerEvent, el: El, mode: DragMode, handle = ""
  ) => {
    if (rejectPalm(e)) return;   // palm resting near the pen
    const pid = e.pointerId;     // the drag belongs to this pointer only
    if (!claimDrag(pid)) return; // one gesture at a time — no second-finger drags
    e.preventDefault();
    e.stopPropagation();
    const start = pagePoint(e);
    /* snapshot the LIVE document element, not the object the caller handed
       over: the selection overlay passes a resolveBalloon() copy carrying
       transient band/tail values, and a cancelled drag used to write that
       copy back into the document */
    const liveEl = docRef.current?.pages[pageIndexRef.current]?.els.find((x) => x.id === el.id) ?? el;
    const orig = JSON.parse(JSON.stringify(liveEl)) as El;
    /* panArt: the artwork's natural size (already decoded — it's on the
       page) turns pointer movement into pan fractions of the crop slack */
    let panImg: HTMLImageElement | null = null;
    if (mode === "panArt" && (el.type === "panel" || el.type === "image") && el.img) {
      const src = assetsRef.current[el.img];
      if (src) { panImg = new Image(); panImg.src = src; }
    }
    /* Everything else in the selection travels with the one being dragged.
       Their starting corners are captured up front so the delta is always
       measured from where the drag began, not from the last frame. */
    const convoy = mode === "move"
      ? selIdsRef.current
          .filter((id) => id !== el.id)
          .map((id) => {
            const o = docRef.current!.pages[pageIndexRef.current].els.find((x) => x.id === id);
            return o && !o.locked ? { id, x0: o.x, y0: o.y } : null;
          })
          .filter(Boolean) as { id: string; x0: number; y0: number }[]
      : [];
    let moved = false;
    /* the join partner's tail as it was before this drag melted it — put
       back on cancel, or the partner's curve vanished without a commit */
    let partnerSnap: { id: string; tail: BalloonEl["tail"] } | null = null;
    let lastPt = start;   // where the pointer ends up — drop-to-join reads it
    let lastClient = { x: e.clientX, y: e.clientY };  // for cross-page drops
    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pid) return;
      const d = docRef.current!;
      const p = d.pages[pageIndexRef.current];
      const cur = p.els.find((x) => x.id === el.id);
      if (!cur) return;
      const pt = pagePoint(ev);
      lastPt = pt;
      lastClient = { x: ev.clientX, y: ev.clientY };
      const dx = pt.x - start.x, dy = pt.y - start.y;
      if (Math.abs(dx) + Math.abs(dy) > 1) moved = true;
      if (mode === "envelope") {
        /* one control point of the lettering's envelope, in units of the box
           so the warp survives a later resize */
        const i = parseInt(handle, 10);
        const t = cur as TextEl;
        const base = (orig as TextEl).ts.env ?? FLAT.map((q) => [...q]);
        const pts = base.map((q) => [...q]);
        if (pts[i]) {
          /* the envelope lives in the element's LOCAL (unrotated) box space —
             rotate the pointer's page-space movement into that frame, or the
             dot pulls the wrong way the moment the word is rotated */
          const [edx0, edy0] = rotVec(dx, dy, -orig.rot);
          const edx = orig.flipH ? -edx0 : edx0;
          const edy = orig.flipV ? -edy0 : edy0;
          pts[i] = [base[i][0] + edx / Math.max(1, cur.w), base[i][1] + edy / Math.max(1, cur.h)];
          t.ts = { ...t.ts, env: pts };
          force();
        }
        return;
      }
      if (mode === "panArt" && (cur.type === "panel" || cur.type === "image")) {
        /* slide the picture inside its frame: pointer movement maps onto
           the crop slack (how much of the picture overflows the frame) so
           the art tracks the finger 1:1. The frame never moves. */
        if (!panImg?.complete || !panImg.naturalWidth) return;
        const o = orig as PanelEl | ImageEl;
        const z = Math.max(1, o.pan?.z ?? 1);
        const s = Math.max(cur.w / panImg.naturalWidth, cur.h / panImg.naturalHeight) * z;
        const slackX = panImg.naturalWidth * s - cur.w;
        const slackY = panImg.naturalHeight * s - cur.h;
        const [ldx0, ldy0] = rotVec(dx, dy, -orig.rot);
        const ldx = orig.flipH ? -ldx0 : ldx0;
        const ldy = orig.flipV ? -ldy0 : ldy0;
        const p0x = o.pan?.x ?? 0.5, p0y = o.pan?.y ?? 0.5;
        (cur as PanelEl | ImageEl).pan = {
          x: slackX > 1 ? clamp(p0x - ldx / slackX, 0, 1) : p0x,
          y: slackY > 1 ? clamp(p0y - ldy / slackY, 0, 1) : p0y,
          ...(z !== 1 ? { z } : {}),
        };
        force();
        return;
      }
      if (mode === "move") {
        let nx = Math.round(orig.x + dx), ny = Math.round(orig.y + dy);
        snapRef.current = { x: null, y: null };
        if (!ev.altKey) {
          /* snap to margins, page centre and other elements (Alt disables) */
          const tol = Math.max(4, 8 / zoom);
          const m = pageMargins(p);
          /* snap targets: page bleed edges, margins, centre, other VISIBLE
             elements (hidden layers and page-wide adjustment layers have no
             edges on screen to snap to) */
          const others = p.els.filter((o) => o.id !== cur.id && !o.hidden && o.type !== "adjust");
          const vTargets = [0, p.w, m.l, p.w - m.r, p.w / 2, ...others.flatMap((o) => [o.x, o.x + o.w / 2, o.x + o.w])];
          const hTargets = [0, p.h, m.t, p.h - m.b, p.h / 2, ...others.flatMap((o) => [o.y, o.y + o.h / 2, o.y + o.h])];
          /* level/mirror helpers: same spot on the opposite side of the page */
          for (const o of others) {
            vTargets.push(p.w - (o.x + o.w), p.w - o.x, p.w - (o.x + o.w / 2));
            hTargets.push(p.h - (o.y + o.h), p.h - o.y, p.h - (o.y + o.h / 2));
          }
          /* equal-spacing helpers: reuse existing gaps between stacked items */
          const colMates = others.filter((o) => o.x < nx + cur.w && o.x + o.w > nx).sort((a, b) => a.y - b.y);
          const vGaps = new Set<number>();
          for (let i = 0; i < colMates.length - 1; i++) {
            const gap = colMates[i + 1].y - (colMates[i].y + colMates[i].h);
            if (gap > 4) vGaps.add(Math.round(gap));
          }
          for (const o of colMates) for (const gap of vGaps) {
            hTargets.push(o.y + o.h + gap, o.y - gap - cur.h);
          }
          const rowMates = others.filter((o) => o.y < ny + cur.h && o.y + o.h > ny).sort((a, b) => a.x - b.x);
          const hGaps = new Set<number>();
          for (let i = 0; i < rowMates.length - 1; i++) {
            const gap = rowMates[i + 1].x - (rowMates[i].x + rowMates[i].w);
            if (gap > 4) hGaps.add(Math.round(gap));
          }
          for (const o of rowMates) for (const gap of hGaps) {
            vTargets.push(o.x + o.w + gap, o.x - gap - cur.w);
          }
          let best = tol + 1;
          for (const own of [0, cur.w / 2, cur.w]) for (const t of vTargets) {
            const delta = t - (nx + own);
            if (Math.abs(delta) < Math.abs(best)) { best = delta; snapRef.current.x = t; }
          }
          if (Math.abs(best) <= tol) nx += Math.round(best); else snapRef.current.x = null;
          best = tol + 1;
          for (const own of [0, cur.h / 2, cur.h]) for (const t of hTargets) {
            const delta = t - (ny + own);
            if (Math.abs(delta) < Math.abs(best)) { best = delta; snapRef.current.y = t; }
          }
          if (Math.abs(best) <= tol) ny += Math.round(best); else snapRef.current.y = null;
        }
        cur.x = nx;
        cur.y = ny;
        /* the rest of the selection travels the same distance, after snapping,
           so a group keeps its internal spacing exactly */
        if (convoy.length) {
          const sx = nx - orig.x, sy = ny - orig.y;
          for (const o of convoy) {
            const oe = p.els.find((x) => x.id === o.id);
            if (oe) { oe.x = o.x0 + sx; oe.y = o.y0 + sy; }
          }
        }
        /* joined balloons that melt together drop their connector bend, so
           separating again starts with a clean straight band */
        if (cur.type === "balloon") {
          const partner = (cur.attachTo
            ? p.els.find((o) => o.id === cur.attachTo)
            : p.els.find((o) => o.type === "balloon" && (o as BalloonEl).attachTo === cur.id)) as BalloonEl | undefined;
          if (partner && aabbOverlap(cur, partner)) {
            const owner = cur.attachTo ? (cur as BalloonEl) : partner; // the child owns the connector
            if (owner.id !== cur.id && !partnerSnap) partnerSnap = { id: owner.id, tail: JSON.parse(JSON.stringify(owner.tail)) };
            if (owner.tail) {
              delete owner.tail.bx; delete owner.tail.by;
              delete owner.tail.tx; delete owner.tail.ty;
            }
          }
        }
      } else if (mode === "resize") {
        const [ldx, ldy] = rotVec(dx, dy, -orig.rot);
        if (handle.includes("e")) cur.w = Math.max(MIN_SIZE, Math.round(orig.w + ldx));
        if (handle.includes("s")) cur.h = Math.max(MIN_SIZE, Math.round(orig.h + ldy));
        if (handle.includes("w")) { cur.w = Math.max(MIN_SIZE, Math.round(orig.w - ldx)); cur.x = orig.x + (orig.w - cur.w); }
        if (handle.includes("n")) { cur.h = Math.max(MIN_SIZE, Math.round(orig.h - ldy)); cur.y = orig.y + (orig.h - cur.h); }
        /* images keep their proportions on every handle (Shift stretches
           freely); other elements lock with Shift on a corner */
        const lockAspect = cur.type === "image" ? !ev.shiftKey : ev.shiftKey && handle.length === 2;
        if (lockAspect) {
          const s = handle.length === 2
            ? Math.max(cur.w / orig.w, cur.h / orig.h)
            : handle === "e" || handle === "w" ? cur.w / orig.w : cur.h / orig.h;
          cur.w = Math.max(MIN_SIZE, Math.round(orig.w * s));
          cur.h = Math.max(MIN_SIZE, Math.round(orig.h * s));
          if (handle.includes("w")) cur.x = orig.x + (orig.w - cur.w);
          if (handle.includes("n")) cur.y = orig.y + (orig.h - cur.h);
          /* an edge drag grows the cross axis out from the middle */
          if (handle === "e" || handle === "w") cur.y = orig.y + Math.round((orig.h - cur.h) / 2);
          if (handle === "n" || handle === "s") cur.x = orig.x + Math.round((orig.w - cur.w) / 2);
        }
        /* dragged edges snap to the page border, margins, centre and other
           elements' edges (Alt disables). NOT for lettering: its handles sit
           on the ink rect, not the box edges, and the ink pinning below
           repositions the box — snapping box edges would visibly fight it. */
        snapRef.current = { x: null, y: null };
        if (!ev.altKey && cur.type !== "text") {
          const tol = Math.max(4, 8 / zoom);
          const m = pageMargins(p);
          const others = p.els.filter((o) => o.id !== cur.id && !o.hidden && o.type !== "adjust");
          const vT = [0, p.w, m.l, p.w - m.r, p.w / 2, ...others.flatMap((o) => [o.x, o.x + o.w])];
          const hT = [0, p.h, m.t, p.h - m.b, p.h / 2, ...others.flatMap((o) => [o.y, o.y + o.h])];
          const near = (val: number, ts: number[]) => {
            let best: number | null = null, bd = tol + 1;
            for (const t of ts) { const dd = Math.abs(t - val); if (dd < bd) { bd = dd; best = t; } }
            return best;
          };
          let sx: number | null = null, sy: number | null = null;
          if (handle.includes("e")) { const t = near(cur.x + cur.w, vT); if (t != null) { cur.w = Math.max(MIN_SIZE, t - cur.x); sx = t; } }
          else if (handle.includes("w")) { const t = near(cur.x, vT); if (t != null) { cur.w = Math.max(MIN_SIZE, cur.x + cur.w - t); cur.x = t; sx = t; } }
          if (handle.includes("s")) { const t = near(cur.y + cur.h, hT); if (t != null) { cur.h = Math.max(MIN_SIZE, t - cur.y); sy = t; } }
          else if (handle.includes("n")) { const t = near(cur.y, hT); if (t != null) { cur.h = Math.max(MIN_SIZE, cur.y + cur.h - t); cur.y = t; sy = t; } }
          if (lockAspect && (sx != null || sy != null)) {
            /* keep proportions: the snapped axis wins, the other follows */
            if (sx != null) {
              const s2 = cur.w / orig.w;
              cur.h = Math.max(MIN_SIZE, Math.round(orig.h * s2));
              if (handle.includes("n")) cur.y = orig.y + (orig.h - cur.h);
              if (handle === "e" || handle === "w") cur.y = orig.y + Math.round((orig.h - cur.h) / 2);
              sy = null;
            } else if (sy != null) {
              const s2 = cur.h / orig.h;
              cur.w = Math.max(MIN_SIZE, Math.round(orig.w * s2));
              if (handle.includes("w")) cur.x = orig.x + (orig.w - cur.w);
              if (handle === "n" || handle === "s") cur.x = orig.x + Math.round((orig.w - cur.w) / 2);
            }
          }
          snapRef.current = { x: sx, y: sy };
        }
        /* lettering scales with its box, like Comic Life — except the TOP
           and BOTTOM handles, which STRETCH the letterforms: taller or
           squatter without the type size or the length changing */
        if (cur.type === "text" && orig.type === "text") {
          if ((handle === "n" || handle === "s") && !lockAspect) {
            cur.ts.stretch = clamp(Math.round(textStretch(orig.ts) * (cur.h / orig.h) * 1000) / 1000, 0.2, 6);
            if (Math.abs(cur.ts.stretch - 1) < 0.01) delete cur.ts.stretch;
          } else {
            const ratio = Math.min(cur.w / orig.w, cur.h / orig.h);
            cur.ts.size = clamp(Math.round(orig.ts.size * ratio), 8, 800);
            cur.ts.outlineW = Math.max(0, Math.round(orig.ts.outlineW * ratio));
            if (orig.ts.tracking) cur.ts.tracking = Math.round(orig.ts.tracking * ratio * 10) / 10;
          }
        }
        /* A rotated element rotates about its CENTRE, so the x/y bookkeeping
           above — exact at rot 0 — lets the whole box drift around the page
           while resizing. Pin the ANCHOR (the corner/edge opposite the
           handle) to the page position it had when the drag started. */
        if (orig.rot && cur.type !== "text") {
          const ax = handle.includes("w") ? 1 : handle.includes("e") ? 0 : 0.5;
          const ay = handle.includes("n") ? 1 : handle.includes("s") ? 0 : 0.5;
          const [oax, oay] = rotVec((ax - 0.5) * orig.w, (ay - 0.5) * orig.h, orig.rot);
          const [nax, nay] = rotVec((ax - 0.5) * cur.w, (ay - 0.5) * cur.h, orig.rot);
          cur.x += Math.round((orig.x + orig.w / 2 + oax) - (cur.x + cur.w / 2 + nax));
          cur.y += Math.round((orig.y + orig.h / 2 + oay) - (cur.y + cur.h / 2 + nay));
        }
        /* LETTERING locks in place the moment a handle is grabbed: the
           resize handles sit on the measured INK rect (which is centred /
           aligned inside the often-larger layout box), so anchoring the BOX
           corner still let the letters drift toward the finger mid-resize —
           a reported tablet bug. Pin the INK corner opposite the handle to
           the page position it had at drag start instead. Uses the same
           env-/arc-aware rect the handles are placed on, rotation included,
           so it holds for the warp tool and on both canvases alike. */
        if (cur.type === "text" && orig.type === "text") {
          const ax = handle.includes("w") ? 1 : handle.includes("e") ? 0 : 0.5;
          const ay = handle.includes("n") ? 1 : handle.includes("s") ? 0 : 0.5;
          const oi = selectionInkRect(orig);
          const ni = selectionInkRect(cur);
          /* anchor offsets from each box's centre, rotated into page space */
          const [oax, oay] = rotVec(
            oi.x0 + ax * (oi.x1 - oi.x0) - orig.w / 2,
            oi.y0 + ay * (oi.y1 - oi.y0) - orig.h / 2, orig.rot);
          const [nax, nay] = rotVec(
            ni.x0 + ax * (ni.x1 - ni.x0) - cur.w / 2,
            ni.y0 + ay * (ni.y1 - ni.y0) - cur.h / 2, orig.rot);
          cur.x += Math.round((orig.x + orig.w / 2 + oax) - (cur.x + cur.w / 2 + nax));
          cur.y += Math.round((orig.y + orig.h / 2 + oay) - (cur.y + cur.h / 2 + nay));
        }
      } else if (mode === "rotate") {
        const cx = orig.x + orig.w / 2, cy = orig.y + orig.h / 2;
        let ang = (Math.atan2(pt.y - cy, pt.x - cx) * 180) / Math.PI + 90;
        if (ev.shiftKey) ang = Math.round(ang / 15) * 15;
        const norm = ((ang % 360) + 360) % 360;
        if (norm < 3 || norm > 357) ang = 0;
        cur.rot = Math.round(ang * 10) / 10;
      } else if (mode === "tail" && cur.type === "balloon") {
        /* NOTE: aiming the tail never detaches a joined balloon — a join is
           permanent until the balloon is deleted or detached explicitly.
           (Joined balloons hide the tip handle anyway; this mode is for a
           free balloon aiming its speaker tail.) */
        const cx = orig.x + orig.w / 2, cy = orig.y + orig.h / 2;
        const [ldx, ldy] = rotVec(pt.x - cx, pt.y - cy, -orig.rot);
        const oldTail = (orig as BalloonEl).tail;
        const next: NonNullable<BalloonEl["tail"]> = { dx: Math.round(ldx), dy: Math.round(ldy) };
        /* the bend rides WITH the tail: it keeps its place relative to the
           tail (how far along, how far to the side), so a centred bend stays
           centred — a straight tail stays straight as the tip moves — and
           a deliberately bent tail keeps its curve. (It used to stay planted
           on the page, so dragging the tip bent a tail the letterer had
           never bent.) The tilt axis turns with the tail. */
        if (oldTail && oldTail.bx != null && oldTail.by != null) {
          const L0 = Math.hypot(oldTail.dx, oldTail.dy), L1 = Math.hypot(next.dx, next.dy);
          if (L0 > 1 && L1 > 1) {
            const u0 = [oldTail.dx / L0, oldTail.dy / L0], u1 = [next.dx / L1, next.dy / L1];
            const along = (oldTail.bx * u0[0] + oldTail.by * u0[1]) / L0;
            const side = (u0[0] * oldTail.by - u0[1] * oldTail.bx) / L0;
            next.bx = Math.round((along * u1[0] - side * u1[1]) * L1);
            next.by = Math.round((along * u1[1] + side * u1[0]) * L1);
            if (oldTail.tx != null && oldTail.ty != null) {
              const turn = Math.atan2(u1[1], u1[0]) - Math.atan2(u0[1], u0[0]);
              const c = Math.cos(turn), sn = Math.sin(turn);
              next.tx = oldTail.tx * c - oldTail.ty * sn;
              next.ty = oldTail.tx * sn + oldTail.ty * c;
            }
          } else {
            next.bx = oldTail.bx; next.by = oldTail.by;
          }
        }
        cur.tail = next;
        /* joining happens on RELEASE (see onUp) — joining here, mid-move,
           meant merely SWEEPING the tip across another bubble while aiming
           the tail snapped them together (a reported bug) */
      } else if (mode === "bow" && cur.type === "balloon" && cur.tail) {
        const cx = orig.x + orig.w / 2, cy = orig.y + orig.h / 2;
        const [ldx, ldy] = rotVec(pt.x - cx, pt.y - cy, -orig.rot);
        cur.tail = { ...cur.tail, bx: Math.round(ldx), by: Math.round(ldy) };
        /* partner changes also happen on RELEASE only — see onUp */
      } else if (mode === "tilt" && cur.type === "balloon" && cur.tail) {
        /* the two satellite dots tilt the connector's tangent at the bend —
           this is the ONLY control that distorts the band. Seed a bend point
           at the current midpoint so the tilt has something to curve through. */
        const cx = orig.x + orig.w / 2, cy = orig.y + orig.h / 2;
        const [lx, ly] = rotVec(pt.x - cx, pt.y - cy, -orig.rot);
        /* a single tail's bend dot sits midway between the body's edge and
           the tip (the overlay's formula) — seed the bend THERE, or the
           first tilt drag jumped the dot to centre→tip's midpoint */
        let bx = cur.tail.bx, by = cur.tail.by;
        if (bx == null || by == null) {
          if (cur.attachTo) { bx = cur.tail.dx / 2; by = cur.tail.dy / 2; }
          else {
            const t = Math.atan2(cur.tail.dy, cur.tail.dx);
            const ex = (orig.w / 2) * Math.cos(t), ey = (orig.h / 2) * Math.sin(t);
            bx = (ex + cur.tail.dx) / 2; by = (ey + cur.tail.dy) / 2;
          }
        }
        let vx = lx - bx, vy = ly - by;
        if (handle === "t2") { vx = -vx; vy = -vy; }
        const L = Math.hypot(vx, vy) || 1;
        cur.tail = { ...cur.tail, bx, by, tx: Math.round((vx / L) * 1000) / 1000, ty: Math.round((vy / L) * 1000) / 1000 };
      }
      if (mode === "move" || mode === "resize") {
        const sw = spineWarnRef.current;
        const warn = sw && elCrossesSpine(cur, sw.trimX, sw.side)
          ? `Past the bleed — continues on page ${sw.facing} in spreads & print`
          : undefined;
        dragTipRef.current = { x: cur.x, y: cur.y, w: cur.w, h: cur.h, mode, live: true, warn };
      }
      force();
    };
    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== pid) return;   // a palm lifting must not drop the drag
      releaseDrag(pid);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      snapRef.current = { x: null, y: null };
      /* a CANCELLED gesture — browser scroll takeover, or a second finger
         converting this drag into a pinch-zoom — is not an edit: put the
         element (and any convoy) back exactly where the drag found it */
      if (ev.type === "pointercancel") {
        const p = docRef.current!.pages[pageIndexRef.current];
        const i = p.els.findIndex((x) => x.id === el.id);
        if (i >= 0) p.els[i] = orig;
        for (const o of convoy) {
          const oe = p.els.find((x) => x.id === o.id);
          if (oe) { oe.x = o.x0; oe.y = o.y0; }
        }
        if (partnerSnap) {
          const pe = p.els.find((x) => x.id === partnerSnap!.id);
          if (pe && pe.type === "balloon") pe.tail = partnerSnap.tail;
        }
        dragTipRef.current = null;
        force();
        return;
      }
      /* keep the coordinates tooltip up briefly after release, like Comic Life */
      if (dragTipRef.current) {
        const tip = dragTipRef.current;
        tip.live = false;
        setTimeout(() => {
          if (dragTipRef.current === tip) { dragTipRef.current = null; force(); }
        }, 900);
      }
      /* drop-to-join: only where the tip was RELEASED counts, and only for a
         FREE balloon's tail — passing over a bubble mid-drag never joins,
         and an existing join is PERMANENT: bending the connector can never
         detach it or hand it to another balloon. */
      if (moved && mode === "tail") {
        const p = docRef.current!.pages[pageIndexRef.current];
        const cur = p.els.find((x) => x.id === el.id);
        if (cur && cur.type === "balloon" && !cur.attachTo) {
          const hit = topBalloonAt(p, lastPt.x, lastPt.y, cur.id);
          if (hit) joinTo(p, cur, hit);
        }
      }
      /* spread view: releasing a move over the FACING page hands the whole
         selection to that page (the transfer commits for itself) */
      if (moved && mode === "move" && crossPageDropRef.current?.(el.id, lastClient.x, lastClient.y)) return;
      /* drop rescue: the page CLIPS its elements, and a clipped region is
         not hit-testable — something dropped (almost) entirely past the
         edge leaves only an un-grabbable sliver (near-impossible to drag
         back by finger, a reported tablet bug). Nudge the drop so a
         fingertip's worth stays on the page; the convoy shifts with it so
         group spacing is preserved. */
      if (moved && mode === "move") {
        const p = docRef.current!.pages[pageIndexRef.current];
        const cur = p.els.find((x) => x.id === el.id);
        if (cur) {
          /* the sliver must be a fingertip in SCREEN pixels — a doc-space
             constant shrinks to nothing zoomed out, and the first ~20px are
             covered by the selection handles' touch halos, so grabbing a
             thin sliver starts a RESIZE instead of the move back */
          const grab = Math.max(GRAB_MARGIN, Math.round(72 / zoom));
          const gw = Math.min(grab, cur.w), gh = Math.min(grab, cur.h);
          const ddx = clamp(cur.x, gw - cur.w, p.w - gw) - cur.x;
          const ddy = clamp(cur.y, gh - cur.h, p.h - gh) - cur.y;
          if (ddx || ddy) {
            cur.x += ddx;
            cur.y += ddy;
            for (const o of convoy) {
              const oe = p.els.find((x) => x.id === o.id);
              if (oe) { oe.x += ddx; oe.y += ddy; }
            }
            force();
          }
        }
      }
      if (moved) commit();
      /* A multi-selection is KEPT at pointerdown so a body-drag moves the
         whole convoy (see renderEl). If the pointer never actually moved,
         this was a plain click on one member — collapse to it, the way a
         click always worked. */
      else if (mode === "move" && selIdsRef.current.length > 1 && selIdsRef.current.includes(el.id)) {
        setSelIds([el.id]);
        force();
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    /* touch/pen gestures can be cancelled by the browser (scroll takeover,
       palm rejection) — without this the listeners leak and the element keeps
       tracking a phantom pointer */
    window.addEventListener("pointercancel", onUp);
  }, [pagePoint, commit, force, zoom, docRef, pageIndexRef, selIdsRef, snapRef, dragTipRef, setSelIds]);
}
