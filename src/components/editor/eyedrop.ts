"use client";
/* The studio's own eyedropper: pick a color straight off the PAGE — the
   artwork, a balloon fill, a piece of lettering — in every browser and
   every app form.

   The browser EyeDropper API only exists in Chromium, and it samples the
   whole screen; Firefox, Safari and the installed-app shells have nothing.
   This one works everywhere the same way: while it is armed, a layer
   covers the window, the page under the pointer is found through
   `[data-page-index]` (both the one-page canvas and each half of the
   spread canvas carry it), and the color comes from a WYSIWYG render of
   that page (`renderPageToCanvas`, the same renderer every export uses) —
   so joins, glows and page adjustments sample exactly as they look. A
   loupe magnifies the pixels around the pointer and shows the hex.

   Mouse: move to preview (the live color follows the pointer), click to
   pick, Escape or right-click to cancel. Touch: drag to aim, lift to pick.
   The wheel still scrolls the canvas underneath so a far corner of the
   page can be reached while armed. */
import { renderPageToCanvas } from "@/lib/exportPng";
import type { Assets, Page } from "@/lib/model";

interface Source { pages: () => Page[]; assets: () => Assets }
let source: Source | null = null;
/* the editor registers where the pages and their art live */
export function setEyedropSource(s: Source | null) { source = s; }
export const eyedropAvailable = () => source != null;

export interface EyedropHandlers {
  /* the color under the pointer, null when it is off every page */
  onHover?: (hex: string | null) => void;
  onPick: (hex: string) => void;
  onCancel: () => void;
}

const SNAP_MAX_W = 1800;   // px — plenty for sampling, cheap to render
const LOUPE_PX = 15;       // page pixels across the loupe
const LOUPE_CSS = 90;      // loupe size on screen

const hex2 = (v: number) => v.toString(16).padStart(2, "0");

/* Arms the eyedropper; returns a function that disarms it (also called
   internally after a pick or a cancel). */
export function startEyedrop(h: EyedropHandlers): () => void {
  if (!source || typeof document === "undefined") { h.onCancel(); return () => {}; }
  const src = source;
  const snaps = new Map<number, HTMLCanvasElement | "pending" | "failed">();
  let alive = true;
  let raf = 0;
  let lastHex: string | null = null;
  let lastXY: [number, number] | null = null;

  /* ----- overlay + loupe ----- */
  const layer = document.createElement("div");
  layer.className = "eyedropLayer";
  const loupe = document.createElement("div");
  loupe.className = "eyedropLoupe";
  const cv = document.createElement("canvas");
  cv.width = LOUPE_PX; cv.height = LOUPE_PX;
  cv.style.width = cv.style.height = LOUPE_CSS + "px";
  const sw = document.createElement("div"); sw.className = "sw";
  const lbl = document.createElement("div"); lbl.className = "lbl";
  lbl.textContent = "Move over the page";
  const tip = document.createElement("div"); tip.className = "tip";
  tip.textContent = "Click to pick · Esc cancels";
  loupe.append(cv, sw, lbl, tip);
  layer.append(loupe);
  document.body.append(layer);

  const stop = () => {
    if (!alive) return;
    alive = false;
    cancelAnimationFrame(raf);
    window.removeEventListener("keydown", onKey, true);
    layer.remove();
    snaps.clear();
  };
  const cancel = () => { if (!alive) return; stop(); h.onCancel(); };

  /* ----- the page under a point, in page units ----- */
  const pageAt = (x: number, y: number): { idx: number; page: Page; px: number; py: number; rect: DOMRect } | null => {
    const pages = src.pages();
    for (const el of document.elementsFromPoint(x, y)) {
      if (el === layer || layer.contains(el)) continue;
      const pe = (el as HTMLElement).closest?.("[data-page-index]") as HTMLElement | null;
      if (!pe) continue;
      const idx = Number(pe.dataset.pageIndex);
      const page = pages[idx];
      if (!page) return null;
      const rect = pe.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      return { idx, page, rect, px: ((x - rect.left) / rect.width) * page.w, py: ((y - rect.top) / rect.height) * page.h };
    }
    return null;
  };

  /* one WYSIWYG snapshot per page, rendered on first touch */
  const snapshot = (idx: number, page: Page, rect: DOMRect): HTMLCanvasElement | null => {
    const have = snaps.get(idx);
    if (have instanceof HTMLCanvasElement) return have;
    if (have) return null;
    snaps.set(idx, "pending");
    const dpr = typeof devicePixelRatio === "number" ? devicePixelRatio : 1;
    const scale = Math.min(SNAP_MAX_W, Math.max(200, rect.width * dpr)) / page.w;
    renderPageToCanvas(page, src.assets(), scale)
      .then((c) => { if (alive && snaps.get(idx) === "pending") { snaps.set(idx, c); if (lastXY) sample(...lastXY); } })
      .catch(() => { if (alive) snaps.set(idx, "failed"); });
    return null;
  };

  const place = (x: number, y: number) => {
    /* keep the loupe inside the window, flipping sides near the edges */
    const w = LOUPE_CSS + 14, hgt = LOUPE_CSS + 70;
    const left = x + 18 + w > innerWidth ? x - 18 - w : x + 18;
    const top = y + 18 + hgt > innerHeight ? y - 18 - hgt : y + 18;
    loupe.style.left = Math.max(2, left) + "px";
    loupe.style.top = Math.max(2, top) + "px";
  };

  const sample = (x: number, y: number) => {
    if (!alive) return;
    const hit = pageAt(x, y);
    const g = cv.getContext("2d")!;
    g.imageSmoothingEnabled = false;
    g.clearRect(0, 0, LOUPE_PX, LOUPE_PX);
    let hex: string | null = null;
    if (hit) {
      const snap = snapshot(hit.idx, hit.page, hit.rect);
      if (snap) {
        const sx = snap.width / hit.page.w, sy = snap.height / hit.page.h;
        const cx = Math.floor(hit.px * sx), cy = Math.floor(hit.py * sy);
        const half = (LOUPE_PX - 1) / 2;
        g.drawImage(snap, cx - half, cy - half, LOUPE_PX, LOUPE_PX, 0, 0, LOUPE_PX, LOUPE_PX);
        const d = snap.getContext("2d")!.getImageData(Math.max(0, Math.min(snap.width - 1, cx)), Math.max(0, Math.min(snap.height - 1, cy)), 1, 1).data;
        hex = d[3] === 0 ? null : `#${hex2(d[0])}${hex2(d[1])}${hex2(d[2])}`;
        lbl.textContent = hex ?? "Transparent";
      } else {
        lbl.textContent = snaps.get(hit.idx) === "failed" ? "Could not read this page" : "Reading the page…";
      }
    } else {
      lbl.textContent = "Move over the page";
    }
    /* center marker */
    g.strokeStyle = "#fff"; g.lineWidth = 1;
    g.strokeRect(((LOUPE_PX - 1) / 2) + 0.5 - 1, ((LOUPE_PX - 1) / 2) + 0.5 - 1, 2, 2);
    g.strokeStyle = "#000";
    g.strokeRect(((LOUPE_PX - 1) / 2) + 0.5 - 2, ((LOUPE_PX - 1) / 2) + 0.5 - 2, 4, 4);
    sw.style.background = hex ?? "transparent";
    if (hex !== lastHex) { lastHex = hex; h.onHover?.(hex); }
  };

  const onMove = (e: PointerEvent) => {
    lastXY = [e.clientX, e.clientY];
    place(e.clientX, e.clientY);
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => { if (lastXY) sample(...lastXY); });
  };
  const onUp = (e: PointerEvent) => {
    if (e.button === 2) { cancel(); return; }
    lastXY = [e.clientX, e.clientY];
    sample(e.clientX, e.clientY);
    if (!lastHex) return;                  // off the page: stay armed
    const picked = lastHex;
    stop();
    h.onPick(picked);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); cancel(); }
  };
  const onWheel = (e: WheelEvent) => {
    /* let the wheel scroll whatever scrolls under the pointer */
    for (const el of document.elementsFromPoint(e.clientX, e.clientY)) {
      if (el === layer || layer.contains(el)) continue;
      let n: HTMLElement | null = el as HTMLElement;
      while (n && n !== document.body) {
        const cs = getComputedStyle(n);
        const sy = /(auto|scroll)/.test(cs.overflowY) && n.scrollHeight > n.clientHeight;
        const sx = /(auto|scroll)/.test(cs.overflowX) && n.scrollWidth > n.clientWidth;
        if (sy || sx) { n.scrollBy(sx ? e.deltaX : 0, sy ? e.deltaY : 0); e.preventDefault(); if (lastXY) sample(...lastXY); return; }
        n = n.parentElement;
      }
      break;
    }
  };

  layer.addEventListener("pointermove", onMove);
  layer.addEventListener("pointerdown", (e) => { e.preventDefault(); lastXY = [e.clientX, e.clientY]; place(e.clientX, e.clientY); sample(e.clientX, e.clientY); });
  layer.addEventListener("pointerup", onUp);
  layer.addEventListener("contextmenu", (e) => { e.preventDefault(); cancel(); });
  layer.addEventListener("wheel", onWheel, { passive: false });
  window.addEventListener("keydown", onKey, true);
  return stop;
}
