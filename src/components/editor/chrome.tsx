"use client";
/* ComicLettering Studio — editor chrome: rulers, toolbar/tray buttons and
   the Page Setup dialog, split out of Editor.tsx (module-level code, unchanged). */
import React, { ReactNode, useEffect, useRef, useState } from "react";
import { DPI, MARGIN_IN, PAPER_CATEGORIES, Page, PageMargin, bleedFor, clamp, pageBleed, pageMargins, COMIC_TRIM_W_IN, COMIC_TRIM_H_IN } from "@/lib/model";

/* ---------------- rulers ---------------- */

export function Ruler({ length, zoom, vertical, offset = 0, hi }: {
  length: number; zoom: number; vertical: boolean; offset?: number;
  hi?: [number, number] | null;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const px = Math.max(1, Math.round(length * zoom)) + offset;
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const T = 22;
    c.width = vertical ? T : px;
    c.height = vertical ? px : T;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#e6e8ec";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.strokeStyle = "#8a919c";
    ctx.fillStyle = "#4a505a";
    ctx.font = "9px Arial";
    const minor = DPI / 8;
    ctx.beginPath();
    /* tick 0 sits exactly at the page's corner (offset = stage margin) */
    for (let v = 0; v <= length; v += minor) {
      const p = offset + v * zoom;
      const idx = Math.round(v / minor);
      const size = idx % 8 === 0 ? T * 0.85 : idx % 4 === 0 ? T * 0.5 : T * 0.3;
      if (vertical) { ctx.moveTo(T, p); ctx.lineTo(T - size, p); }
      else { ctx.moveTo(p, T); ctx.lineTo(p, T - size); }
      if (idx % 8 === 0) {
        const label = String(idx / 8);
        if (vertical) ctx.fillText(label, 2, p + 9);
        else ctx.fillText(label, p + 3, 9);
      }
    }
    ctx.stroke();
    /* highlight the dragged element's span, like Comic Life */
    if (hi) {
      const a = offset + hi[0] * zoom, b = offset + hi[1] * zoom;
      ctx.fillStyle = "rgba(30,136,229,0.30)";
      if (vertical) ctx.fillRect(0, a, T, b - a); else ctx.fillRect(a, 0, b - a, T);
      ctx.strokeStyle = "#1e88e5";
      ctx.beginPath();
      if (vertical) { ctx.moveTo(0, a + 0.5); ctx.lineTo(T, a + 0.5); ctx.moveTo(0, b - 0.5); ctx.lineTo(T, b - 0.5); }
      else { ctx.moveTo(a + 0.5, 0); ctx.lineTo(a + 0.5, T); ctx.moveTo(b - 0.5, 0); ctx.lineTo(b - 0.5, T); }
      ctx.stroke();
    }
    ctx.strokeStyle = "#70767f";
    ctx.strokeRect(0.5, 0.5, c.width - 1, c.height - 1);
  }, [px, zoom, length, vertical, offset, hi?.[0], hi?.[1]]);
  return <canvas ref={ref} className={vertical ? "rulerV" : "rulerH"} />;
}

/* stage offsets inside the canvas area — rulers compensate so 0 = page corner */
export const STAGE_MX = 40;
export const STAGE_MY = 26;

/* A number field you can actually type in.

   The obvious version — value straight from the model, clamp on every
   change — is unusable for any number whose first digit is below the
   minimum. Typing "24" into a field with a minimum of 8 goes: "2" clamps to
   8, the field now reads 8, the "4" lands after it, and you get 84. The only
   way through was to type a big number and backspace it.

   So: while the field has focus you are editing text, not a number. Values
   are pushed through live once they are legal on their own, and what you
   leave behind is clamped on blur or Enter. Escape puts it back. */
/* how to put the document AS IT STANDS into history — registered by the
   Editor. A field that has pushed a live value and then loses its subject
   (another element picked, the panel closed) has no value left to commit,
   only a document that already holds one. */
let flushLive: (() => void) | null = null;
export function setNumFieldFlush(fn: (() => void) | null) { flushLive = fn; }

export function NumField({ value, min, max, step, disabled, width, title, className, onCommit, onLive }: {
  value: number; min: number; max: number; step?: number;
  disabled?: boolean; width?: number; title?: string; className?: string;
  /* the settled value: on blur / Enter, clamped — ONE history entry */
  onCommit: (n: number) => void;
  /* optional live preview while a legal number is being typed (no history);
     without it the legal keystrokes commit as they always did */
  onLive?: (n: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const parse = (s: string) => (step && step !== Math.floor(step) ? parseFloat(s) : parseInt(s, 10));
  /* the field keeps focus when another element is picked on the canvas
     (the canvas swallows the focus change), so a draft typed for the LAST
     selection stayed on screen over the new one's value. A value change
     that is not the one being typed means the subject changed: show it. */
  /* the value when the field took focus (what Escape goes back to), and
     whether a live value is sitting in the document without a history entry */
  const startRef = useRef(value);
  const dirtyRef = useRef(false);
  const flush = () => { if (dirtyRef.current) { dirtyRef.current = false; flushLive?.(); } };
  useEffect(() => {
    if (draft !== null && parse(draft) !== value) {
      /* …and the value typed for the last subject is already applied to
         it: give it its undo step now. It used to stay in the document
         with none — Undo then skipped it, or took it away along with
         whatever was done next. */
      flush();
      setDraft(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  /* the same when the field goes away mid-edit (no blur fires then) */
  useEffect(() => () => flush(), []);   // eslint-disable-line react-hooks/exhaustive-deps
  /* Escape: the blur it triggers must not settle the draft — put the
     original value back (undoing any live preview) instead */
  const cancelRef = useRef(false);
  /* Enter settles and then blurs: the blur must not settle a second time
     (two identical undo steps for one edit) */
  const doneRef = useRef(false);

  const settle = (raw: string | null) => {
    if (cancelRef.current) { cancelRef.current = false; setDraft(null); return; }
    if (doneRef.current) { doneRef.current = false; return; }
    const n = parse(raw ?? "");
    if (!isNaN(n)) { dirtyRef.current = false; onCommit(clamp(n, min, max)); }
    else flush();   // the field was cleared after a live value went through
    setDraft(null);
  };

  return (
    <input
      type="number" min={min} max={max} step={step} disabled={disabled} title={title} className={className}
      style={width != null ? { width } : className ? undefined : { width: 56 }}
      value={draft ?? String(value)}
      onFocus={(e) => { startRef.current = value; setDraft(String(value)); e.currentTarget.select(); }}
      onChange={(e) => {
        const t = e.target.value;
        setDraft(t);
        /* live-update only while the typed number already stands on its own;
           a half-typed one (or a lone "-") waits for blur rather than being
           clamped — the clamp-per-keystroke version made 1200, 24 and every
           negative angle physically untypeable */
        const n = parse(t);
        if (t !== "" && !isNaN(n) && n >= min && n <= max) {
          if (onLive) { onLive(n); dirtyRef.current = true; } else onCommit(n);
        }
      }}
      onBlur={() => settle(draft)}
      onKeyDown={(e) => {
        if (e.key === "Enter") { settle(draft); doneRef.current = true; e.currentTarget.blur(); doneRef.current = false; }
        else if (e.key === "Escape") {
          /* back to the value the field STARTED with — `value` is already
             the live one, so "restoring" it kept the typed number, applied
             and never committed */
          cancelRef.current = true;
          if (onLive) { if (dirtyRef.current) onLive(startRef.current); } else if (value !== startRef.current) onCommit(startRef.current);
          dirtyRef.current = false;
          setDraft(null); e.currentTarget.blur(); cancelRef.current = false;
        }
        e.stopPropagation();
      }}
    />
  );
}

/* A range slider whose history entry lands once, when the value actually
   changed: on pointer release, on blur, and after each arrow-key nudge.
   The plain `onPointerUp → commit()` pattern pushed an Undo step for a
   click that moved nothing, and keyboard nudges never committed at all. */
export function Slider({ onCommit, onPointerDown, onPointerUp, onFocus, onBlur, onKeyUp, ...props }:
  React.InputHTMLAttributes<HTMLInputElement> & { onCommit: () => void }) {
  const start = useRef<string | null>(null);
  const begin = (v: string) => { if (start.current == null) start.current = v; };
  const settle = (v: string, done: boolean) => {
    if (start.current != null && start.current !== v) onCommit();
    start.current = done ? null : v;
  };
  return (
    <input type="range" {...props}
      onPointerDown={(e) => { begin(e.currentTarget.value); onPointerDown?.(e); }}
      onFocus={(e) => { begin(e.currentTarget.value); onFocus?.(e); }}
      onPointerUp={(e) => { settle(e.currentTarget.value, false); onPointerUp?.(e); }}
      onBlur={(e) => { settle(e.currentTarget.value, true); onBlur?.(e); }}
      onKeyUp={(e) => { settle(e.currentTarget.value, false); onKeyUp?.(e); }} />
  );
}

/* ---------------- toolbar / tray buttons ---------------- */

export function ToolBtn({ label, icon, onClick, disabled, accent, title }: {
  label: string; icon: string; onClick: () => void; disabled?: boolean; accent?: boolean; title?: string;
}) {
  return (
    <button className={"toolBtn" + (accent ? " accent" : "")} onClick={onClick} disabled={disabled} title={title || label}>
      <span className="tIcon">{icon}</span>
      <span className="tLabel">{label}</span>
    </button>
  );
}

export function TrayBtn({ children, label, onClick, active }: { children: ReactNode; label: string; onClick: () => void; active?: boolean }) {
  return (
    <button className={`trayBtn${active ? " on" : ""}`} onClick={onClick} title={label}>
      {children}
      <span>{label}</span>
    </button>
  );
}

/* ---------------- Page Setup dialog (paper sizes, orientation, margins) ---------------- */

/* four decimals: the oversize bleed is 0.1875in, which three rounded to
   0.188 and drifted the page by a third of a pixel on every OK */
const inch = (px: number) => (px / DPI).toFixed(4);

export function PageSetupDialog({ page, onClose, onApply }: {
  page: Page;
  onClose: () => void;
  onApply: (w: number, h: number, margin: PageMargin | null, bleed: number, applyAll: boolean) => void;
}) {
  const m0 = pageMargins(page);
  const [cat, setCat] = useState(0);
  /* the PAGE size shown is the trim — the sheet in the file is page +
     2 × bleed, the way a layout app quotes it; the bleed is added outside */
  const b0 = pageBleed(page);
  const [wIn, setWIn] = useState(inch(page.w - 2 * b0));
  const [hIn, setHIn] = useState(inch(page.h - 2 * b0));
  const [mT, setMT] = useState(inch(m0.t));
  const [mR, setMR] = useState(inch(m0.r));
  const [mB, setMB] = useState(inch(m0.b));
  const [mL, setML] = useState(inch(m0.l));
  const [bIn, setBIn] = useState(inch(pageBleed(page)));
  const [applyAll, setApplyAll] = useState(true);
  const [selSize, setSelSize] = useState(-1);
  const landscape = parseFloat(wIn) > parseFloat(hIn);

  const setOrientation = (land: boolean) => {
    const w = parseFloat(wIn) || 0, h = parseFloat(hIn) || 0;
    if (land !== (w > h)) { setWIn(hIn); setHIn(wIn); }
  };

  const ok = () => {
    /* page units kept to a thousandth, not whole pixels: 6.875in is
       1546.875 units, and rounding it made the exported PDF a hair off
       the sheet size the letterer typed. The sheet = page + bleed on
       every edge. */
    const bleedIn = Math.max(0, parseFloat(bIn) || 0);
    const w = Math.round(((parseFloat(wIn) || COMIC_TRIM_W_IN) + 2 * bleedIn) * DPI * 1000) / 1000;
    const h = Math.round(((parseFloat(hIn) || COMIC_TRIM_H_IN) + 2 * bleedIn) * DPI * 1000) / 1000;
    /* kept exact: an eighth or a tenth of an inch is not a whole number of
       pixels at this DPI, and rounding hands the value back changed */
    const margin: PageMargin = {
      t: (parseFloat(mT) || 0) * DPI,
      r: (parseFloat(mR) || 0) * DPI,
      b: (parseFloat(mB) || 0) * DPI,
      l: (parseFloat(mL) || 0) * DPI,
    };
    const bleed = clamp((parseFloat(bIn) || 0) * DPI, 0, Math.min(w, h) / 4);
    /* Leaving the margins at the default means "no custom margins" — do not
       stamp a guide onto the page just because someone changed its size. */
    const s = MARGIN_IN * DPI;
    const plain = margin.t === s && margin.r === s && margin.b === s && margin.l === s;
    onApply(clamp(w, 200, 8000), clamp(h, 200, 8000), plain ? null : margin, bleed, applyAll);
  };

  return (
    <div className="setupOverlay" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="setupDlg">
        <div className="setupTitle">Page Setup</div>
        <div className="setupBody">
          <div className="setupLeft">
            <select value={cat} onChange={(e) => { setCat(+e.target.value); setSelSize(-1); }}>
              {PAPER_CATEGORIES.map((c, i) => <option key={c.name} value={i}>{c.name}</option>)}
            </select>
            <div className="sizeList">
              {PAPER_CATEGORIES[cat].sizes.map(([name, w, h], i) => (
                <div key={name} className={"sizeRow" + (i === selSize ? " on" : "")}
                  role="option" aria-selected={i === selSize} tabIndex={0}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); (e.currentTarget as HTMLElement).click(); } }}
                  onClick={() => {
                    setSelSize(i);
                    if (landscape) { setWIn(h.toFixed(3)); setHIn(w.toFixed(3)); }
                    else { setWIn(w.toFixed(3)); setHIn(h.toFixed(3)); }
                    /* sizes are PAGE (trim) sizes; the comic boards carry
                       their own bleed, and an oversize board scales its
                       bleed with everything else */
                    if (bleedFor(name) != null) setBIn(bleedFor(name)!.toFixed(4));
                  }}>{name}</div>
              ))}
            </div>
          </div>
          <div className="setupRight">
            <fieldset className="setupGroup">
              <div className="setupRow">
                <span className="setupLbl">Page Size:</span>
                <span className="dimBox"><input value={wIn} onChange={(e) => { setWIn(e.target.value); setSelSize(-1); }} /> in<br /><small>width</small></span>
                <span className="dimBox"><input value={hIn} onChange={(e) => { setHIn(e.target.value); setSelSize(-1); }} /> in<br /><small>height</small></span>
              </div>
              <div className="setupRow">
                <span className="setupLbl">Bleed:</span>
                <span className="dimBox"><input value={bIn} onChange={(e) => setBIn(e.target.value)} /> in<br /><small>each edge</small></span>
                <small style={{ opacity: .7, maxWidth: 210 }}>
                  Added outside the page size on every edge — the page is the
                  trim, where the blade lands; the sheet is page + 2 × bleed
                  ({((parseFloat(wIn) || 0) + 2 * (parseFloat(bIn) || 0)).toFixed(3)} × {((parseFloat(hIn) || 0) + 2 * (parseFloat(bIn) || 0)).toFixed(3)} in).
                </small>
              </div>
              <div className="setupRow">
                <span className="setupLbl">Orientation:</span>
                <label><input type="radio" name="orient" checked={!landscape} onChange={() => setOrientation(false)} /> Portrait</label>
                <label><input type="radio" name="orient" checked={landscape} onChange={() => setOrientation(true)} /> Landscape</label>
              </div>
            </fieldset>
            <fieldset className="setupGroup">
              <legend>Document Margins</legend>
              <div className="marginGrid">
                <span className="dimBox mid"><input value={mT} onChange={(e) => setMT(e.target.value)} /> in<br /><small>Top</small></span>
                <div className="marginMid">
                  <span className="dimBox"><input value={mL} onChange={(e) => setML(e.target.value)} /> in<br /><small>Left</small></span>
                  <span className="dimBox"><input value={mR} onChange={(e) => setMR(e.target.value)} /> in<br /><small>Right</small></span>
                </div>
                <span className="dimBox mid"><input value={mB} onChange={(e) => setMB(e.target.value)} /> in<br /><small>Bottom</small></span>
              </div>
            </fieldset>
            <label className="setupAll"><input type="checkbox" checked={applyAll} onChange={(e) => setApplyAll(e.target.checked)} /> Apply to all pages in this document</label>
          </div>
        </div>
        <div className="setupFoot">
          <button onClick={onClose}>Cancel</button>
          <button className="okBtn" onClick={ok}>OK</button>
        </div>
      </div>
    </div>
  );
}
