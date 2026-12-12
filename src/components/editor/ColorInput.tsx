"use client";
/* The studio's own colour picker — a drop-in for <input type="color">.

   The browser's native colour field opens the OPERATING SYSTEM's dialog
   (on Windows the old GDI one), whose preview box ignores clicks in the
   spectrum until the brightness slider is moved, and which looks and
   behaves differently on Windows, macOS, Android and iOS. This popover is
   the same everywhere: the big preview is ALWAYS the last thing clicked —
   a basic swatch, a recent colour, a point in the spectrum, the hue bar,
   a typed hex — and the change lands live.

   Same contract as the native input so call sites do not change: `value`
   is a #rrggbb, `onInput` fires on every live change (while dragging),
   `onChange` fires on release and when the popover closes. */
import React, { useEffect, useRef, useState } from "react";

type Ev = { target: HTMLInputElement };
export interface ColorInputProps {
  value?: string;
  onChange?: (e: Ev) => void;
  onInput?: (e: Ev) => void;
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
const isHex = (s: string) => /^#[0-9a-f]{6}$/i.test(s);

function loadRecent(): string[] {
  try { const v = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]"); return Array.isArray(v) ? v.filter(isHex).slice(0, 16) : []; } catch { return []; }
}
function pushRecent(hex: string) {
  try {
    const next = [hex.toLowerCase(), ...loadRecent().filter((c) => c !== hex.toLowerCase())].slice(0, 16);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch { /* private mode etc. */ }
}

export function ColorInput({ value, onChange, onInput, title, className, style, disabled }: ColorInputProps) {
  const start = isHex(value || "") ? (value as string).toLowerCase() : "#000000";
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const [hsv, setHsv] = useState<[number, number, number]>(() => rgbToHsv(...hexToRgb(start)));
  const [hex, setHex] = useState(start);
  const [hexField, setHexField] = useState(start);
  const [recent, setRecent] = useState<string[]>([]);
  const btnRef = useRef<HTMLButtonElement>(null);
  const sqRef = useRef<HTMLDivElement>(null);
  const hueRef = useRef<HTMLDivElement>(null);
  const openedWith = useRef(start);

  /* follow the value while closed (the element under it may change) */
  useEffect(() => {
    if (open) return;
    const v = isHex(value || "") ? (value as string).toLowerCase() : "#000000";
    setHex(v); setHexField(v); setHsv(rgbToHsv(...hexToRgb(v)));
  }, [value, open]);

  const place = () => {
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    const W = 292, H = 372;
    const left = Math.max(6, Math.min(r.left, window.innerWidth - W - 6));
    const top = r.bottom + H + 6 <= window.innerHeight ? r.bottom + 6 : Math.max(6, r.top - H - 6);
    setPos({ left, top });
  };
  const show = () => {
    if (disabled) return;
    place();
    openedWith.current = hex;
    setRecent(loadRecent());
    setOpen(true);
  };

  /* every click or drag lands here: the preview, the fields and the live
     value all follow the LAST thing clicked */
  const apply = (h: number, s: number, v: number, final: boolean) => {
    const next = hsvToHex(h, s, v);
    setHsv([h, s, v]); setHex(next); setHexField(next);
    onInput?.(ev(next));
    if (final) onChange?.(ev(next));
  };
  const pick = (c: string, final = true) => {
    const [r, g, b] = hexToRgb(c);
    const [h, s, v] = rgbToHsv(r, g, b);
    /* keep the hue when picking a grey, so the square does not jump */
    apply(s === 0 ? hsv[0] : h, s, v, final);
  };
  const close = () => {
    setOpen(false);
    if (hex !== openedWith.current) { pushRecent(hex); onChange?.(ev(hex)); }
  };

  const dragSquare = (e: React.PointerEvent) => {
    const el = sqRef.current; if (!el) return;
    el.setPointerCapture(e.pointerId);
    const move = (x: number, y: number, final: boolean) => {
      const r = el.getBoundingClientRect();
      apply(hsv[0], clamp01((x - r.left) / r.width), clamp01(1 - (y - r.top) / r.height), final);
    };
    move(e.clientX, e.clientY, false);
    const onMove = (m: PointerEvent) => move(m.clientX, m.clientY, false);
    const onUp = (m: PointerEvent) => { move(m.clientX, m.clientY, true); el.removeEventListener("pointermove", onMove); el.removeEventListener("pointerup", onUp); };
    el.addEventListener("pointermove", onMove); el.addEventListener("pointerup", onUp);
  };
  const dragHue = (e: React.PointerEvent) => {
    const el = hueRef.current; if (!el) return;
    el.setPointerCapture(e.pointerId);
    const move = (x: number, final: boolean) => {
      const r = el.getBoundingClientRect();
      apply(clamp01((x - r.left) / r.width) * 359.99, hsv[1], hsv[2], final);
    };
    move(e.clientX, false);
    const onMove = (m: PointerEvent) => move(m.clientX, false);
    const onUp = (m: PointerEvent) => { move(m.clientX, true); el.removeEventListener("pointermove", onMove); el.removeEventListener("pointerup", onUp); };
    el.addEventListener("pointermove", onMove); el.addEventListener("pointerup", onUp);
  };
  const eyedrop = async () => {
    type ED = { open: () => Promise<{ sRGBHex: string }> };
    const Ctor = (window as unknown as { EyeDropper?: new () => ED }).EyeDropper;
    if (!Ctor) return;
    try { const r = await new Ctor().open(); if (isHex(r.sRGBHex)) pick(r.sRGBHex.toLowerCase()); } catch { /* cancelled */ }
  };
  const hasEyedropper = typeof window !== "undefined" && "EyeDropper" in window;
  const hueHex = hsvToHex(hsv[0], 1, 1);

  return (
    <>
      <button ref={btnRef} type="button" className={"colorIn" + (className ? " " + className : "")} title={title}
        style={{ ...style, background: hex }} disabled={disabled} onClick={show} aria-label={title || "Colour"} />
      {open && (
        <>
          <div className="menuBackdrop" onPointerDown={close} />
          <div className="colorPop" style={{ left: pos.left, top: pos.top }} role="dialog" aria-label="Colour"
            onPointerDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } }}>
            <div className="colorTop">
              <div className="colorSq" ref={sqRef} style={{ background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, ${hueHex})` }}
                onPointerDown={dragSquare}>
                <span className="colorDot" style={{ left: `${hsv[1] * 100}%`, top: `${(1 - hsv[2]) * 100}%` }} />
              </div>
              <div className="colorSide">
                {/* the preview: always the last thing clicked */}
                <div className="colorPreview" style={{ background: hex }} title="The colour you just picked" />
                <input className="colorHex" value={hexField} spellCheck={false}
                  onChange={(e) => { const v = e.target.value.trim(); setHexField(v); const h = v.startsWith("#") ? v : "#" + v; if (isHex(h)) pick(h.toLowerCase(), false); }}
                  onBlur={() => { const h = hexField.startsWith("#") ? hexField : "#" + hexField; if (isHex(h)) pick(h.toLowerCase()); else setHexField(hex); }}
                  onKeyDown={(e) => { if (e.key === "Enter") { (e.target as HTMLInputElement).blur(); close(); } }} />
                {hasEyedropper && <button type="button" className="colorEye" onClick={eyedrop} title="Pick a colour from the screen">Eyedropper</button>}
              </div>
            </div>
            <div className="colorHue" ref={hueRef} onPointerDown={dragHue}>
              <span className="colorHueDot" style={{ left: `${(hsv[0] / 360) * 100}%` }} />
            </div>
            <div className="colorLbl">Basic colours</div>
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
              <button type="button" onClick={() => { const v = openedWith.current; setOpen(false); onInput?.(ev(v)); if (v !== hex) onChange?.(ev(v)); }}>Cancel</button>
              <button type="button" className="okBtn" onClick={close}>OK</button>
            </div>
          </div>
        </>
      )}
    </>
  );
}
