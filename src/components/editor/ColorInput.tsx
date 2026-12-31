"use client";
/* The studio's own color picker — a drop-in for <input type="color">.

   The browser's native color field opens the OPERATING SYSTEM's dialog
   (on Windows the old GDI one), whose preview box ignores clicks in the
   spectrum until the brightness slider is moved, and which looks and
   behaves differently on Windows, macOS, Android and iOS. This picker is
   the same everywhere: the big preview is ALWAYS the last thing clicked —
   a basic swatch, a recent color, a point in the spectrum, the hue bar,
   a typed hex — and the change lands live.

   The popover is rendered by ONE host at the editor root (ColorPickerHost),
   not by the field that opened it: a field inside a palette popover or an
   inspector row may be unmounted by the very change it makes (the palette
   closes, the row re-keys), and that used to take the picker down with it
   on the first click. The host keeps it open until OK, Cancel, Escape or a
   click outside — so colors can be tried and compared.

   Same contract as the native input so call sites do not change: `value`
   is a #rrggbb, `onInput` fires on every live change (while dragging),
   `onChange` fires on release/pick and when the picker closes. */
import React, { useEffect, useRef, useState } from "react";
import { eyedropAvailable, startEyedrop } from "./eyedrop";

type Ev = { target: HTMLInputElement };
export interface ColorInputProps {
  value?: string;
  onChange?: (e: Ev) => void;
  onInput?: (e: Ev) => void;
  /* Cancel/Escape for a field with live (onInput) changes: undo them.
     Without it the picker restores the color it opened with. */
  onCancel?: () => void;
  title?: string;
  className?: string;
  style?: React.CSSProperties;
  disabled?: boolean;
}

const BASIC = [
  "#ff8080", "#ffff80", "#80ff80", "#00ff80", "#80ffff", "#0080ff", "#ff80c0", "#ff80ff",
  "#ff0000", "#ffff00", "#80ff00", "#00ff40", "#00ffff", "#0080c0", "#8080c0", "#ff00ff",
  "#804040", "#ff8040", "#00ff00", "#008080", "#004080", "#8080ff", "#800040", "#ff0080",
  "#800000", "#ff8000", "#008000", "#008040", "#0000ff", "#0000a0", "#800080", "#8000ff",
  "#400000", "#804000", "#004000", "#004040", "#000080", "#000040", "#400040", "#400080",
  "#000000", "#808000", "#808040", "#808080", "#408080", "#c0c0c0", "#400040", "#ffffff",
];
const RECENT_KEY = "lmc.recentColors";

const ev = (value: string): Ev => ({ target: { value } as unknown as HTMLInputElement });
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const isHex = (s: string) => /^#[0-9a-f]{6}$/i.test(s);

function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const n = m ? parseInt(m[1], 16) : 0;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function rgbToHex(r: number, g: number, b: number): string {
  const c = (v: number) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}
function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60; if (h < 0) h += 360;
  }
  return [h, max ? d / max : 0, max];
}
function hsvToHex(h: number, s: number, v: number): string {
  const c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c;
  let r = 0, g = 0, b = 0;
  if (h < 60) [r, g, b] = [c, x, 0]; else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x]; else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c]; else [r, g, b] = [c, 0, x];
  return rgbToHex((r + m) * 255, (g + m) * 255, (b + m) * 255);
}
function loadRecent(): string[] {
  try { const v = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]"); return Array.isArray(v) ? v.filter(isHex).slice(0, 16) : []; } catch { return []; }
}
function pushRecent(hex: string) {
  try {
    const next = [hex.toLowerCase(), ...loadRecent().filter((c) => c !== hex.toLowerCase())].slice(0, 16);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch { /* private mode etc. */ }
}

/* ---------------- the one picker, opened by any field ---------------- */

interface Req {
  rect: DOMRect;
  value: string;
  onInput?: (e: Ev) => void;
  onChange?: (e: Ev) => void;
  onCancel?: () => void;
  /* the field's value was a real color (not a gradient / mixed / unset) */
  known: boolean;
  /* the field that opened it, to mirror the live color on its swatch */
  onLive?: (hex: string) => void;
}
let hostOpen: ((r: Req) => void) | null = null;
let hostClose: (() => void) | null = null;

export function ColorPickerHost() {
  const [req, setReq] = useState<Req | null>(null);
  useEffect(() => {
    hostOpen = (r) => setReq(r);
    hostClose = () => setReq(null);
    return () => { hostOpen = null; hostClose = null; };
  }, []);
  if (!req) return null;
  return <Picker key={req.rect.left + ":" + req.rect.top + ":" + req.value} req={req} dismiss={() => setReq(null)} />;
}

function Picker({ req, dismiss }: { req: Req; dismiss: () => void }) {
  const start = isHex(req.value) ? req.value.toLowerCase() : "#000000";
  const [hsv, setHsv] = useState<[number, number, number]>(() => rgbToHsv(...hexToRgb(start)));
  const [hex, setHex] = useState(start);
  const [hexField, setHexField] = useState(start);
  const [recent] = useState<string[]>(() => loadRecent());
  /* the page eyedropper hides the popover while it is armed so the whole
     page is visible to sample; `hexRef` is the live color for its callbacks */
  const [sampling, setSampling] = useState(false);
  const hexRef = useRef(start);
  const stopEyedrop = useRef<(() => void) | null>(null);
  useEffect(() => () => { stopEyedrop.current?.(); }, []);
  const sqRef = useRef<HTMLDivElement>(null);
  const hueRef = useRef<HTMLDivElement>(null);
  const W = 292, H = 392;
  const left = Math.max(6, Math.min(req.rect.left, (typeof window !== "undefined" ? window.innerWidth : 1200) - W - 6));
  const below = req.rect.bottom + H + 6 <= (typeof window !== "undefined" ? window.innerHeight : 800);
  const top = below ? req.rect.bottom + 6 : Math.max(6, req.rect.top - H - 6);

  /* every click or drag lands here: the preview, the fields and the live
     value all follow the LAST thing clicked; the picker stays open.

     History: a field that gives us onInput (a live, non-committing
     change) is only COMMITTED once, by OK — picking five colors and
     pressing OK is one undo step, and Cancel leaves no trace. A field
     with onChange alone has no live channel, so each finished pick is
     its change (as with the native control) and OK does not repeat it. */
  const liveOnly = !!req.onInput;
  const committed = useRef(start);
  const apply = (h: number, s: number, v: number, final: boolean) => {
    const next = hsvToHex(h, s, v);
    hexRef.current = next;
    setHsv([h, s, v]); setHex(next); setHexField(next);
    req.onLive?.(next);
    if (liveOnly) req.onInput?.(ev(next));
    else if (final && next !== committed.current) { committed.current = next; req.onChange?.(ev(next)); }
  };
  const pick = (c: string, final = true) => {
    const [r, g, b] = hexToRgb(c);
    const [h, s, v] = rgbToHsv(r, g, b);
    apply(s === 0 ? hsv[0] : h, s, v, final);     // a gray keeps the hue so the square stays put
  };
  const ok = () => {
    const cur = hexRef.current;
    if (cur !== start) pushRecent(cur);
    if (cur !== committed.current) { committed.current = cur; req.onChange?.(ev(cur)); }
    dismiss();
  };
  const cancel = () => {
    req.onLive?.(req.known ? start : "");
    if (liveOnly) {
      if (hexRef.current !== start || !req.known) {
        /* the field's own undo when it has one; else put the opening
           color back — but never a color the field did not actually have */
        if (req.onCancel) req.onCancel();
        else if (req.known) req.onInput?.(ev(start));
      }
    }
    else if (committed.current !== start) req.onChange?.(ev(start));
    dismiss();
  };
  /* The picker owns the keyboard while it is open. Focus stays on whatever
     was clicked (a swatch, the field that opened it), so keys used to fall
     through to the editor: Escape deselected the element and left the
     picker up, Delete removed the selected element, B/T/L inserted things.
     Capture phase on window, ahead of the editor's own listener. */
  const popRef = useRef<HTMLDivElement>(null);
  const keyFns = useRef({ cancel, sampling });
  keyFns.current = { cancel, sampling };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (keyFns.current.sampling) return;            // the eyedropper handles its own Escape
      const t = e.target as HTMLElement | null;
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); keyFns.current.cancel(); return; }
      const typing = !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA") && !!popRef.current?.contains(t);
      if (typing) return;                             // the hex field
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const drag = (el: HTMLElement | null, e: React.PointerEvent, at: (x: number, y: number, final: boolean) => void) => {
    if (!el) return;
    el.setPointerCapture(e.pointerId);
    at(e.clientX, e.clientY, false);
    const onMove = (m: PointerEvent) => at(m.clientX, m.clientY, false);
    const onUp = (m: PointerEvent) => { at(m.clientX, m.clientY, true); el.removeEventListener("pointermove", onMove); el.removeEventListener("pointerup", onUp); };
    el.addEventListener("pointermove", onMove); el.addEventListener("pointerup", onUp);
  };
  const dragSquare = (e: React.PointerEvent) => drag(sqRef.current, e, (x, y, final) => {
    const r = sqRef.current!.getBoundingClientRect();
    apply(hsv[0], clamp01((x - r.left) / r.width), clamp01(1 - (y - r.top) / r.height), final);
  });
  const dragHue = (e: React.PointerEvent) => drag(hueRef.current, e, (x, _y, final) => {
    const r = hueRef.current!.getBoundingClientRect();
    apply(clamp01((x - r.left) / r.width) * 359.99, hsv[1], hsv[2], final);
  });
  /* Pick from the page: the color follows the pointer live (so the text or
     balloon shows the sampled color against the art while aiming), a click
     keeps it, Escape puts the color from before back */
  const eyedropPage = () => {
    const before = hexRef.current;
    setSampling(true);
    stopEyedrop.current = startEyedrop({
      onHover: (c) => { if (c) pick(c, false); },
      onPick: (c) => { stopEyedrop.current = null; setSampling(false); pick(c, true); },
      onCancel: () => { stopEyedrop.current = null; setSampling(false); if (hexRef.current !== before) pick(before, true); },
    });
  };
  /* the browser's screen-wide eyedropper, where it exists (Chromium only) */
  const eyedropScreen = async () => {
    type ED = { open: () => Promise<{ sRGBHex: string }> };
    const Ctor = (window as unknown as { EyeDropper?: new () => ED }).EyeDropper;
    if (!Ctor) return;
    try { const r = await new Ctor().open(); if (isHex(r.sRGBHex)) pick(r.sRGBHex.toLowerCase()); } catch { /* cancelled */ }
  };
  const hasScreenEyedropper = typeof window !== "undefined" && "EyeDropper" in window;
  const hueHex = hsvToHex(hsv[0], 1, 1);

  return (
    <>
      <div className="menuBackdrop" style={{ zIndex: 419 }} onPointerDown={ok} />
      <div ref={popRef} className={"colorPop" + (sampling ? " sampling" : "")} style={{ left, top }} role="dialog" aria-label="Color"
        onPointerDown={(e) => e.stopPropagation()}>
        <div className="colorTop">
          <div className="colorSq" ref={sqRef} style={{ background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, ${hueHex})` }}
            onPointerDown={dragSquare}>
            <span className="colorDot" style={{ left: `${hsv[1] * 100}%`, top: `${(1 - hsv[2]) * 100}%` }} />
          </div>
          <div className="colorSide">
            {/* new color over the old one, for comparing */}
            <div className="colorCompare" title="New color (top) over the color you started with">
              <div style={{ background: hex }} />
              <div style={{ background: start }} />
            </div>
            <input className="colorHex" value={hexField} spellCheck={false}
              onChange={(e) => { const v = e.target.value.trim(); setHexField(v); const h = v.startsWith("#") ? v : "#" + v; if (isHex(h)) pick(h.toLowerCase(), false); }}
              onBlur={() => { const h = hexField.startsWith("#") ? hexField : "#" + hexField; if (isHex(h)) pick(h.toLowerCase()); else setHexField(hex); }}
              onKeyDown={(e) => { if (e.key === "Enter") ok(); }} />
            {eyedropAvailable() && (
              <button type="button" className="colorEye" onClick={eyedropPage}
                title="Pick a color from the page: move over the art to preview, click to keep it, Esc to cancel">
                <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden><path fill="currentColor" d="M13.6.9a2 2 0 0 1 2.8 2.8l-1.2 1.2.5.5a1 1 0 0 1-1.4 1.4l-.3-.3-7.3 7.3L3 15l-1.5-.4L1 13l1.2-3.7L9.5 2l-.3-.3A1 1 0 0 1 10.6.3l.5.5zM10.9 3.4 3.9 10.4l-.8 2.5 2.5-.8 7-7z" /></svg>
                Eyedropper
              </button>
            )}
            {hasScreenEyedropper && <button type="button" className="colorEye" onClick={eyedropScreen} title="Pick a color from anywhere on the screen">Screen…</button>}
          </div>
        </div>
        <div className="colorHue" ref={hueRef} onPointerDown={dragHue}>
          <span className="colorHueDot" style={{ left: `${(hsv[0] / 360) * 100}%` }} />
        </div>
        <div className="colorLbl">Basic colors</div>
        <div className="colorGrid">
          {BASIC.map((c, i) => (
            <button key={i} type="button" className={"colorSw" + (c === hex ? " on" : "")} style={{ background: c }} title={c}
              onClick={() => pick(c)} />
          ))}
        </div>
        {recent.length > 0 && (
          <>
            <div className="colorLbl">Recent</div>
            <div className="colorGrid">
              {recent.map((c) => (
                <button key={c} type="button" className={"colorSw" + (c === hex ? " on" : "")} style={{ background: c }} title={c}
                  onClick={() => pick(c)} />
              ))}
            </div>
          </>
        )}
        <div className="colorFoot">
          <span className="colorHint">Stays open until OK — try colors and compare.</span>
          <button type="button" onClick={cancel}>Cancel</button>
          <button type="button" className="okBtn" onClick={ok}>OK</button>
        </div>
      </div>
    </>
  );
}

/* ---------------- the field ---------------- */

export function ColorInput({ value, onChange, onInput, onCancel, title, className, style, disabled }: ColorInputProps) {
  const [live, setLive] = useState<string | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const shown = live ?? (isHex(value || "") ? (value as string).toLowerCase() : null);
  /* the parent's value catching up ends the field's own live mirror */
  useEffect(() => { setLive(null); }, [value]);
  const show = () => {
    if (disabled || !btnRef.current || !hostOpen) return;
    hostClose?.();
    hostOpen({
      rect: btnRef.current.getBoundingClientRect(),
      value: shown ?? "#000000",
      onInput, onChange, onCancel,
      known: shown != null,
      onLive: (hex) => setLive(hex || null),
    });
  };
  return (
    <button ref={btnRef} type="button" className={"colorIn" + (className ? " " + className : "")} title={title}
      style={{ ...style, ...(shown ? { background: shown, backgroundImage: "none" } : {}) }}
      disabled={disabled} onClick={show} aria-label={title || "Color"} />
  );
}
