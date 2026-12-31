/* Editor operations — element, page, asset, project and export commands.
   Extracted verbatim from Editor.tsx; each op takes the per-render
   EditorCtx bag (plain function calls, not components). */
import React from "react";
import {
  BalloonEl, BalloonKind, DEFAULT_TEXT_SIZE, DPI, Doc, El, FONTS, FillStyle, defaultTail,
  GradStop, Page,
  TAILLESS_KINDS, TextEl, TextStyle, applyCrossbarI, applyRunEmphasis, clamp, makeBalloon, makeImage, newPage,
  pageMargins, rotVec,
  makePanel, makeText, solid, uid, textStretch } from "@/lib/model";
import { balloonGeom, arcTextLayout } from "@/lib/geometry";
import { textOval } from "@/lib/ovalText";
import { ovalLayoutFor } from "./OvalText";
import { Warp, isWarped } from "@/lib/warp";
import {
  artIdTaken, artUrl, ensureArt, fmtBytes, holdArt, noteArtId, putArt,
  requestPersistence, storageEstimate, kvGet, kvSet, releaseArt } from "@/lib/assetStore";
import { LETTER_STYLES, LetterStyle, applyLetterStyle, captureLetterStyle } from "@/lib/presets";
import {
  BALLOON_STYLES, BOX_STYLES, ShapeStyle, applyShapeStyle, captureShapeStyle,
} from "@/lib/balloonStyles";
import { forgetImage, loadImage, spreadNeighbor } from "@/lib/exportPng";
import { BalloonPreset, measureBlock, measureCharWidths, parseScript, pasteMarkup, toggleEmphasis } from "./textHelpers";
import { EditorCtx } from "./ctx";
import { askText } from "./askText";
import { beginClipboardRead, endClipboardRead } from "./editGuard";
import { bringGroupIntoView, spawnAt } from "./viewSpot";
import { remapComments } from "./spreadOps";
import { FontRec, ensureDocFonts, fontKeyFor } from "./useFontsStamps";

/* fit-to-text & line balancing live in fitText.ts (1500-line cap);
   re-exported here so every call site keeps importing from ops */
export { balanceRag, fitBalloonToText } from "./fitText";
export * from "./assetOps";


/* Dedicated add-on bubble: a linked balloon that inherits the parent's
   look and stays joined (replaces the old drag-to-join behavior). */
export function addAttachedBubble(ed: EditorCtx) {
  const { docRef, pageIndexRef, selId, setStatus, pendingLockRef, commit, setSelId, finishEditing } = ed;
  const d = docRef.current!;
  const p = d.pages[pageIndexRef.current];
  const src = p.els.find((x) => x.id === selId);
  if (!src || src.type !== "balloon") {
    setStatus("Select a balloon first, then click Add Bubble to link a second one to it.");
    return;
  }
  /* If the parent is still being typed in, its words live only in the DOM —
     while `editingId` points at it, React renders its children as null and
     the seed effect won't re-run because editingId hasn't changed. Commit
     the edit first, or the parent goes blank the instant selection moves to
     the new child. This is what made the first bubble's text "vanish". */
  finishEditing();
  const b = src as BalloonEl;
  const w = Math.round(b.w * 0.8), h = Math.round(b.h * 0.8);
  let x = b.x + Math.round(b.w * 0.55);
  const y = Math.max(0, Math.min(p.h - h, b.y + Math.round(b.h * 1.06)));
  if (x + w > p.w) x = Math.max(0, b.x - Math.round(w * 0.9));
  /* the add-on is a CLONE of the parent — kind (a whisper's dashes, a
     burst's spikes), fill, outline, shadow, shape glow, lettering style,
     rotation, opacity, custom outline — with only its own box, words and
     link. Copying a hand-picked list of fields missed whatever the list
     forgot (the shape glow, the rotation), so the add-on did not match. */
  const fresh = makeBalloon(b.kind, x, y, w, h);
  const el: BalloonEl = { ...(JSON.parse(JSON.stringify(b)) as BalloonEl), id: fresh.id, x, y, w, h, text: "", locked: false, hidden: false };
  delete el.runs;
  delete el.img;
  el.attachTo = b.id;
  /* straight connector by default — NO seeded bend; the band only curves
     when the user drags the middle handle */
  const pcx = b.x + b.w / 2 - (x + w / 2), pcy = b.y + b.h / 2 - (y + h / 2);
  el.tail = { dx: Math.round(pcx), dy: Math.round(pcy) };
  p.els.push(el);
  pendingLockRef.current.add(el.id);
  commit();
  setSelId(el.id);
  setStatus("Linked bubble added — it matches the first bubble's style and stays joined. Drag the orange tip to detach.");
}

/* Right-click → Hide Tail / Show Tail. A hidden tail comes back at the
   default reach, pointing down-left, ready to be aimed. */
export function toggleTail(ed: EditorCtx, b: BalloonEl) {
  const { setStatus, commit } = ed;
  if (b.locked) { setStatus("That balloon is locked — unlock it to change its tail."); return; }
  const hadTail = !!b.tail;
  b.tail = hadTail ? null : defaultTail(b.w, b.h);
  commit();
  setStatus(hadTail ? "Tail hidden — right-click the balloon → Show Tail to bring it back." : "Tail shown — drag the orange tip to aim it.");
}

export function resolveTailAsk(ed: EditorCtx, choice: "speech" | "thought" | "none") {
  const { tailAsk, setTailAsk, docRef, pageIndexRef, commit, setStatus } = ed;
  const id = tailAsk;
  setTailAsk(null);
  if (!id) return;
  const d = docRef.current!;
  const pg = d.pages[pageIndexRef.current];
  const el = pg.els.find((x) => x.id === id);
  if (!el || el.type !== "balloon") return;
  if (choice === "none") {
    el.tail = null;
  } else {
    el.tail = defaultTail(el.w, el.h);
    el.tailStyle = choice;
  }
  commit();
  setStatus(choice === "none"
    ? "Custom balloon created — double-click to type."
    : "Custom balloon created — double-click to type, drag the orange dot to aim the tail.");
}

/* The one way elements leave a page. A joined child whose parent is
   removed keeps a dangling attachTo; ids are reissued after undo/redo, so
   the next new balloon could inherit that id and the orphan would snap a
   connector onto it. Every delete entry point (Delete key, context menu,
   Layers trash, adjustment dialog) goes through here. */
export function removeEls(page: Page, ids: Set<string>) {
  page.els = page.els.filter((x) => !ids.has(x.id));
  for (const b of page.els) {
    if (b.type === "balloon" && b.attachTo && ids.has(b.attachTo)) b.attachTo = null;
  }
}

export function deleteSel(ed: EditorCtx) {
  const { docRef, pageIndexRef, selIds, setStatus, pendingLockRef, setSelId, commit } = ed;
  const d = docRef.current!;
  const p = d.pages[pageIndexRef.current];
  const doomed = p.els.filter((x) => selIds.includes(x.id));
  if (!doomed.length) return;
  const locked = doomed.filter((x) => x.locked).length;
  const free = doomed.filter((x) => !x.locked);
  if (!free.length) {
    setStatus(doomed.length > 1
      ? "Everything selected is locked — unlock before deleting."
      : "This item is locked — right-click it to unlock before deleting.");
    return;
  }
  for (const el of free) pendingLockRef.current.delete(el.id);
  removeEls(p, new Set(free.map((x) => x.id)));
  setSelId(null);
  commit();
  if (locked) {
    setStatus(`Deleted ${free.length} item${free.length > 1 ? "s" : ""}; `
      + `${locked} locked one${locked > 1 ? "s were" : " was"} left alone.`);
  } else if (free.length > 1) {
    setStatus(`Deleted ${free.length} items.`);
  }
}

/* Lock / unlock the selection — the ONE path for the Inspector checkbox,
   Arrange menu, context menu, Layers button and Ctrl+L. It also clears the
   auto-lock "pending" flag: three of the five entry points forgot, so Lock
   → Unlock → click the page re-locked the element (read as "unlock didn't
   work"). */
export function setLocked(ed: EditorCtx, v: boolean) {
  ed.mutateSel((x) => { x.locked = v; ed.pendingLockRef.current.delete(x.id); });
}

/* Duplicate the WHOLE selection (it used to copy only the primary while
   Copy/Cut/Delete acted on the set). Joins between duplicated balloons are
   kept between the copies. */
export function duplicateSel(ed: EditorCtx) {
  const { docRef, pageIndexRef, selIds, pendingLockRef, commit, setSelIds } = ed;
  const d = docRef.current!;
  const p = d.pages[pageIndexRef.current];
  const src = p.els.filter((x) => selIds.includes(x.id));
  if (!src.length) return;
  const copies = JSON.parse(JSON.stringify(src)) as El[];
  const idMap = new Map<string, string>();
  for (const c of copies) { const nid = uid(); idMap.set(c.id, nid); c.id = nid; }
  for (const c of copies) {
    c.x += 40; c.y += 40;
    c.locked = false;
    /* a copied pair stays joined to each other; a child copied alone stays
       joined to the ORIGINAL parent (two children on one balloon) */
    if (c.type === "balloon" && c.attachTo) c.attachTo = idMap.get(c.attachTo) ?? c.attachTo;
    p.els.push(c);
    pendingLockRef.current.add(c.id);
  }
  commit();
  setSelIds(copies.map((c) => c.id));
}

/* quick fill/stroke from the format-bar pickers — applies to the selected
   balloon/panel/lettering, or the page background when nothing is selected */
export function applyQuickFill(ed: EditorCtx, opt: { solidColor?: string; gradient?: [string, string]; stops?: GradStop[] }, live: boolean | "keep" = false) {
  const { docRef, pageIndexRef, selId, setStatus, commit, setShowFill, force } = ed;
  const d = docRef.current!;
  const p = d.pages[pageIndexRef.current];
  const el = p.els.find((e) => e.id === selId);
  if (el?.locked) { setStatus("That item is locked — unlock it first."); return; }
  const asFill = (): FillStyle => opt.stops
    ? { kind: "gradient", a: opt.stops[0][0], b: opt.stops[opt.stops.length - 1][0], angle: 180, stops: opt.stops }
    : opt.gradient
      ? { kind: "gradient", a: opt.gradient[0], b: opt.gradient[1], angle: 180 }
      : solid(opt.solidColor!);
  if (el && (el.type === "balloon" || el.type === "panel")) {
    el.fill = asFill();
  } else if (el && el.type === "text") {
    if (opt.stops) { el.ts.fillA = opt.stops[0][0]; el.ts.fillB = opt.stops[opt.stops.length - 1][0]; }
    else if (opt.gradient) { el.ts.fillA = opt.gradient[0]; el.ts.fillB = opt.gradient[1]; }
    else { el.ts.fillA = opt.solidColor!; el.ts.fillB = null; }
  } else if (el && el.type === "image") {
    setStatus("Images have no fill — select a balloon, panel or lettering.");
    return;
  } else {
    p.bg = asFill();
  }
  if (live === true) { force(); return; }
  commit();
  /* "keep": the custom picker's OK — write history, leave the palette up */
  if (live !== "keep") setShowFill(false);
}

/* `live`: a drag in the custom color picker — show it, keep the palette
   open and do not write history (the release commits) */
export function applyQuickStroke(ed: EditorCtx, color: string, live: boolean | "keep" = false) {
  const { docRef, pageIndexRef, selId, setStatus, setShowStroke, commit, force } = ed;
  const d = docRef.current!;
  const p = d.pages[pageIndexRef.current];
  const el = p.els.find((e) => e.id === selId);
  if (!el) { setStatus("Select an item to change its stroke."); setShowStroke(false); return; }
  if (el.locked) { setStatus("That item is locked — unlock it first."); return; }
  if (el.type === "balloon") el.stroke = color;
  else if (el.type === "panel" || el.type === "image") {
    el.borderC = color;
    if (!el.borderW) el.borderW = 4;
  } else if (el.type === "text") {
    el.ts.outlineC = color;
    if (!el.ts.outlineW) el.ts.outlineW = Math.max(2, Math.round(el.ts.size * 0.08));
  } else if (el.type === "action") {
    /* Instaction strokes are ink — the toolbar's stroke color is their color */
    el.color = color;
  }
  if (live === true) { force(); return; }
  commit();
  if (live !== "keep") setShowStroke(false);
}

/* Copy / cut / paste carry the WHOLE selection (they used to take only the
   primary, so Ctrl+X on five things deleted five and pasted one). Pasted
   copies keep their joins to each other and drop joins to anything that
   did not come along. */
export function copySel(ed: EditorCtx) {
  const { page, selIds, clipboardRef, setStatus } = ed;
  const els = page?.els.filter((x) => selIds.includes(x.id)) ?? [];
  if (!els.length) return;
  clipboardRef.current = JSON.parse(JSON.stringify(els));
  setStatus(els.length > 1 ? `Copied ${els.length} items.` : "Copied.");
}

export function cutSel(ed: EditorCtx) {
  const { page, selIds, setStatus, clipboardRef } = ed;
  const els = page?.els.filter((x) => selIds.includes(x.id) && !x.locked) ?? [];
  if (!els.length) {
    if (selIds.length) setStatus("This item is locked — unlock it to cut.");
    return;
  }
  clipboardRef.current = JSON.parse(JSON.stringify(els));
  deleteSel(ed);
}

export function pasteClip(ed: EditorCtx) {
  const { clipboardRef, page, pendingLockRef, commit, setSelIds } = ed;
  if (!clipboardRef.current?.length || !page) return;
  const copies = JSON.parse(JSON.stringify(clipboardRef.current)) as El[];
  const idMap = new Map<string, string>();
  for (const c of copies) { const nid = uid(); idMap.set(c.id, nid); c.id = nid; }
  for (const c of copies) {
    c.x += 30; c.y += 30;
    c.locked = false;
    if (c.type === "balloon" && c.attachTo) c.attachTo = idMap.get(c.attachTo) ?? null;
  }
  /* copied on one part of the page, pasted while looking at another: the
     copies come to the view instead of landing off-screen */
  bringGroupIntoView(ed, copies);
  for (const c of copies) {
    page.els.push(c);
    pendingLockRef.current.add(c.id);
  }
  commit();
  setSelIds(copies.map((c) => c.id));
}

/* Cut/Copy/Paste mean two different things depending on where you are.

   Typing inside a balloon, they mean the WORDS. The keyboard already gets
   this right — the shortcut handler steps aside for an editable — but the
   menus called the element ops regardless, so right-click → Copy while
   editing copied the whole balloon, and Paste dropped a duplicate balloon on
   top of the one you were typing in. */
export async function clipboardText(ed: EditorCtx, mode: "cut" | "copy" | "paste") {
  const { setStatus } = ed;
  if (mode === "paste") {
    /* The caret is captured NOW, synchronously in the click: the clipboard
       read below is async and may move focus (permission sheet), after
       which the live selection is gone. The copy of the range is what the
       text is inserted into once it arrives. */
    const sel = window.getSelection();
    const anchor = sel?.anchorNode;
    const root = (anchor instanceof Element ? anchor : anchor?.parentElement)?.closest("[contenteditable=\"true\"]") as HTMLElement | null;
    const range = sel && sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
    if (!root || !range) { setStatus("Click where the words should go first, then paste."); return; }
    const keyHint = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘V" : "Ctrl+V";
    /* the SAME cleaning Ctrl+V gets (pasteMarkup): Word, Google Docs and
       web pages hand over HTML wrapped in blocks and Windows "\r\n" line
       endings — inserted raw, every paragraph broke twice and a stray
       carriage return rode along. Rich read first (keeps bold/italic),
       plain text when the browser only allows that. */
    let t = "", html = "";
    beginClipboardRead();
    try {
      if (navigator.clipboard.read) {
        for (const item of await navigator.clipboard.read()) {
          if (!html && item.types.includes("text/html")) html = await (await item.getType("text/html")).text();
          if (!t && item.types.includes("text/plain")) t = await (await item.getType("text/plain")).text();
        }
      }
      if (!t && !html) t = await navigator.clipboard.readText();
    } catch {
      /* reading the clipboard from a menu is blocked in some browsers; the
         keystroke is never blocked */
      try { if (!t && !html) t = await navigator.clipboard.readText(); } catch { /* still blocked */ }
      if (!t && !html) {
        endClipboardRead();
        setStatus(`This browser won't let a menu read the clipboard — press ${keyHint} instead.`);
        return;
      }
    }
    endClipboardRead();
    if (!t && !html) { setStatus("Nothing on the clipboard."); return; }
    const markup = pasteMarkup(html, t);
    if (!markup) { setStatus("Nothing on the clipboard."); return; }
    t = markup.replace(/<br>/g, "\n").replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    if (!root.isConnected || root.contentEditable !== "true") {
      setStatus(`The edit ended before the clipboard answered — click into the text and press ${keyHint}.`);
      return;
    }
    root.focus({ preventScroll: true });
    const live = window.getSelection();
    if (live) { live.removeAllRanges(); live.addRange(range); }
    let ok = false;
    try { ok = document.execCommand("insertHTML", false, markup); } catch { ok = false; }
    if (!ok) {
      /* no execCommand (or it refused): splice the text in by hand and
         raise the same input event the keystroke would, so the element's
         model and auto-grow follow */
      range.deleteContents();
      const node = document.createTextNode(t);
      range.insertNode(node);
      range.setStartAfter(node);
      range.collapse(true);
      live?.removeAllRanges(); live?.addRange(range);
      root.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: t }));
    }
    return;
  }
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed) { setStatus("Select the words you want first."); return; }
  document.execCommand(mode);
}

export function rotateSel(ed: EditorCtx, delta: number) {
  const { mutateSel } = ed;
  if (ed.selEls.length && ed.selEls.every((x) => x.locked)) { ed.setStatus("That item is locked — unlock it to rotate it."); return; }
  mutateSel((x) => {
    if (x.locked) return;
    let r = (x.rot || 0) + delta;
    r = ((r % 360) + 360) % 360;   // 0..360
    if (r > 180) r -= 360;          // keep in -180..180
    x.rot = Math.round(r * 10) / 10;
  });
}

export async function saveBalloonPreset(ed: EditorCtx) {
  const { selEl, setStatus, savePresets, presets } = ed;
  if (!selEl || selEl.type !== "balloon") { setStatus("Select a balloon to save as a preset."); return; }
  const name = ((await askText(ed, "Name this balloon preset:", "My balloon", { ok: "Save" })) || "").trim();
  if (!name) return;
  const s = selEl;
  const preset: BalloonPreset = {
    name, kind: s.kind, fill: JSON.parse(JSON.stringify(s.fill)),
    stroke: s.stroke, strokeW: s.strokeW, shadow: s.shadow,
    ts: JSON.parse(JSON.stringify(s.ts)),
  };
  savePresets([...presets.filter((p) => p.name !== name), preset]);
  setStatus(`Saved balloon preset “${name}”.`);
}

export function applyBalloonPreset(ed: EditorCtx, name: string) {
  const { presets, selEl, setStatus, mutateSel } = ed;
  const p = presets.find((x) => x.name === name);
  if (!p) return;
  if (!selEl || selEl.type !== "balloon") { setStatus("Select a balloon to apply the preset to."); return; }
  ed.mutateBalloon((b) => {
    b.kind = p.kind;
    if (TAILLESS_KINDS.includes(b.kind)) b.tail = null;
    else if (!b.tail) b.tail = defaultTail(b.w, b.h);
    b.fill = JSON.parse(JSON.stringify(p.fill));
    b.stroke = p.stroke; b.strokeW = p.strokeW; b.shadow = p.shadow;
    b.ts = JSON.parse(JSON.stringify(p.ts));
  });
  setStatus(`Applied preset “${name}”.`);
}

export function deleteBalloonPreset(ed: EditorCtx, name: string) {
  const { savePresets, presets, setStatus } = ed;
  savePresets(presets.filter((p) => p.name !== name));
  setStatus(`Deleted preset “${name}”.`);
}

export function copyStyle(ed: EditorCtx) {
  const { selEl, setStatus, styleClipRef } = ed;
  if (!selEl || (selEl.type !== "text" && selEl.type !== "balloon")) {
    setStatus("Select a balloon or lettering first, then Copy Style.");
    return;
  }
  const s = selEl;
  const clip: Partial<TextStyle> & { fill?: FillStyle; stroke?: string; strokeW?: number } = { ...s.ts };
  if (s.type === "balloon") { clip.fill = JSON.parse(JSON.stringify(s.fill)); clip.stroke = s.stroke; clip.strokeW = s.strokeW; }
  styleClipRef.current = clip;
  setStatus("Style copied — select another balloon or lettering and choose Paste Style.");
}

export function pasteStyle(ed: EditorCtx) {
  const { styleClipRef, setStatus, mutateSel } = ed;
  const clip = styleClipRef.current;
  if (!clip) { setStatus("Copy a style first (Edit → Copy Style)."); return; }
  ed.mutateText((x) => {
    const { fill, stroke, strokeW, ...ts } = clip;
    x.ts = { ...x.ts, ...ts };
    /* the crossbar-I rule is a dialogue convention: pasting a balloon's
       style onto lettering/SFX must not cross its I's */
    if (x.type === "text") { delete x.ts.crossbarI; delete x.ts.crossbarAll; }
    if (x.type === "balloon") {
      /* envelope warp and vertical stretch belong to SFX lettering: the
         export honored them on a balloon while the editor ignored them */
      delete x.ts.env; delete x.ts.stretch;
      if (fill) x.fill = JSON.parse(JSON.stringify(fill));
      if (stroke !== undefined) x.stroke = stroke;
      if (strokeW !== undefined) x.strokeW = strokeW;
    }
  });
  setStatus("Style pasted.");
}

/* find & replace across every page (respects locks) */
export function doFindReplace(ed: EditorCtx, all: boolean) {
  const { findText, setStatus, docRef, findCase, replaceText, commit, rebuildThumbs } = ed;
  const needle = findText;
  if (!needle) { setStatus("Enter text to find."); return; }
  const d = docRef.current!;
  const flags = findCase ? "g" : "gi";
  const rx = new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), flags);
  let count = 0;
  for (const p of d.pages) {
    for (const el of p.els) {
      if ((el.type === "text" || el.type === "balloon") && !el.locked && rx.test(el.text)) {
        const before = el.text;
        el.text = all ? el.text.replace(rx, replaceText)
          /* replace-once: every match AFTER the first must be handed back
             unchanged (`m`) — returning the whole original text here
             duplicated the element's text into itself at each later hit */
          : el.text.replace(rx, (m) => { if (count === 0) { count++; return replaceText; } return m; });
        if (all) count += (before.match(rx) || []).length;
        if (el.text !== before) el.runs = undefined; // positions changed → drop inline emphasis
        rx.lastIndex = 0;
      }
    }
  }
  if (count) { commit(); rebuildThumbs(); setStatus(`Replaced ${count} occurrence${count > 1 ? "s" : ""} across the document.`); }
  else setStatus(`No matches for “${needle}”.`);
}

/* Page ops take the page to act on (default: the current one) so the
   thumbnail's right-click menu, the sidebar buttons, the Insert menu and
   the shortcuts all run through the SAME code. */
export function duplicatePage(ed: EditorCtx, at = ed.pageIndexRef.current) {
  const { docRef, setPageIndex, setSelId, commit, rebuildThumbs, setStatus } = ed;
  const d = docRef.current!;
  const src = d.pages[at];
  if (!src) return;
  const copy = JSON.parse(JSON.stringify(src)) as Page;
  /* fresh ids — and remap attachTo so joined balloons stay joined on the copy */
  const idMap = new Map<string, string>();
  for (const el of copy.els) { const nid = uid(); idMap.set(el.id, nid); el.id = nid; }
  for (const el of copy.els) {
    if (el.type === "balloon" && el.attachTo) el.attachTo = idMap.get(el.attachTo) ?? null;
  }
  d.pages.splice(at + 1, 0, copy);
  remapComments(ed, (i) => (i > at ? i + 1 : i));
  setPageIndex(at + 1);
  setSelId(null);
  commit();
  rebuildThumbs();
  setStatus("Page duplicated.");
}

export function movePage(ed: EditorCtx, dir: -1 | 1, at = ed.pageIndexRef.current) {
  const { docRef, setPageIndex, commit, rebuildThumbs } = ed;
  const d = docRef.current!;
  const i = at, j = i + dir;
  if (i < 0 || i >= d.pages.length || j < 0 || j >= d.pages.length) return;
  [d.pages[i], d.pages[j]] = [d.pages[j], d.pages[i]];
  remapComments(ed, (k) => (k === i ? j : k === j ? i : k));
  setPageIndex(j);
  commit();
  rebuildThumbs();
}

export function deletePage(ed: EditorCtx, at = ed.pageIndexRef.current) {
  const { docRef, setPageIndex, setSelId, setStatus, commit, rebuildThumbs } = ed;
  const d = docRef.current!;
  if (at < 0 || at >= d.pages.length) return;
  if (d.pages.length <= 1) { setStatus("A document needs at least one page."); return; }
  if (!window.confirm(`Delete page ${at + 1}?`)) return;
  d.pages.splice(at, 1);
  /* notes on later pages shift down; notes on the deleted page stay at
     that index (they now sit on the page that took its place) */
  remapComments(ed, (i) => (i > at ? i - 1 : i));
  setPageIndex((p) => clamp(p > at ? p - 1 : p, 0, d.pages.length - 1));
  setSelId(null);
  commit();
  rebuildThumbs();
  setStatus(`Deleted page ${at + 1}. Undo brings it back.`);
}


/* B/I/U from ANY entry point (format bar, Format menu, Ctrl+B/I/U): while
   lettering is open they act on the HIGHLIGHTED words, like a word
   processor; with the box merely selected they restyle the whole element.

   The live-DOM path only works when the text selection survived the click —
   true for Ctrl+B and mouse clicks on the guarded format-bar buttons. A
   tablet tap or a menu click blurs the editor first (exiting editing and
   killing the selection), which used to fall through and bold EVERYTHING.
   Editor.tsx records the highlighted range as character offsets on every
   selectionchange, so that path now re-finds the words in the runs model
   and styles just those. */
export function toggleSelEmphasis(ed: EditorCtx, kind: "bold" | "italic" | "underline") {
  if (ed.editingId) {
    /* the EDITABLE node — the spread canvas also renders a read-only carried
       copy with the same data-id earlier in the DOM */
    const dom = document.querySelector(`.el[data-id="${ed.editingId}"] .txt[contenteditable="true"]`) as HTMLElement | null;
    if (dom && toggleEmphasis(dom, kind)) { onLetteringInput(ed, ed.editingId, dom); return; }
  }
  const rec = ed.selRangeRef.current;
  if (rec && rec.end > rec.start && ed.selId === rec.id) {
    const el = ed.page?.els.find((x) => x.id === rec.id);
    if (el && (el.type === "balloon" || el.type === "text") && !el.locked) {
      applyRunEmphasis(el, rec.start, rec.end, kind);
      ed.commit();
      return;
    }
  }
  ed.mutateText((x) => {
    if (!x.ts) return;
    if (kind === "bold") x.ts.bold = !x.ts.bold;
    else if (kind === "italic") x.ts.italic = !x.ts.italic;
    else x.ts.underline = !x.ts.underline;
  });
}

/* Grow a balloon so its lettering fits. Balloons expand as you type rather
   than silently clipping; returns true if the size actually changed. */

/* Every keystroke in a balloon or caption: grow the shape to fit, and put the
   in-progress line into the autosave. React deliberately does not own the
   editable node during editing (see renderEls), so re-rendering here resizes
   the balloon without disturbing the caret. */
export function onLetteringInput(ed: EditorCtx, id: string, dom: HTMLElement) {
  const { docRef, pageIndexRef, force, autosaveSoon } = ed;
  autosaveSoon();
  const d = docRef.current;
  if (!d) return;
  const p = d.pages[pageIndexRef.current];
  const el = p.els.find((x) => x.id === id);
  if (!el || el.type !== "balloon") return;
  const txt = (dom.innerText || "")
    .replace(/\u200b/g, "")            // emphasis caret anchors are not content
    .replace(/\u00a0/g, " ").replace(/\s+$/, "");
  if (growBalloonToFit(p, el as BalloonEl, txt)) force();
}

export function growBalloonToFit(page: Page, el: BalloonEl, textOverride?: string): boolean {
  const text = textOverride ?? el.text;
  if (el.locked || !text.trim()) return false;
  const before = { w: el.w, h: el.h };
  const fitted = fitSize(page, el, text, true);
  if (fitted.w <= el.w && fitted.h <= el.h) return false;
  resizeAround(page, el, Math.max(el.w, fitted.w), Math.max(el.h, fitted.h));
  return el.w !== before.w || el.h !== before.h;
}

/** Size a lettering block to the letters themselves. The selection box used to
    be a fixed slab of the page with the word floating in the middle of it. */
export function sizeTextToContent(el: TextEl, pageW: number) {
  if (!el.text.trim()) return;
  const padX = Math.round(el.ts.size * 0.18 + el.ts.outlineW * 1.2);
  const padY = Math.round(el.ts.size * 0.14 + el.ts.outlineW * 1.2);
  /* wrap within the PAGE from where the box sits: a long paste used to
     size the box to the words and run it off the right edge, which
     widened the whole canvas (scrollbars appeared — "the document got
     bigger"). Lettering never belongs past the page anyway. */
  const room = pageW - Math.max(0, el.x) - padX * 2;
  const maxW = Math.max(el.ts.size * 2, Math.min(pageW * 0.92, room));
  const m = measureBlock(el.ts, el.text, maxW);
  const st = textStretch(el.ts);     // the box is the VISUAL (stretched) box
  el.w = Math.max(24, Math.round(m.w) + padX * 2);
  el.h = Math.max(20, Math.round((m.h + padY * 2) * st));
  /* and keep the box on the page even if a single word is wider than
     the room (it wraps mid-word in the renderer, the box must not hang) */
  if (el.x + el.w > pageW) el.x = Math.max(0, Math.round(pageW - el.w));
  if (el.x < 0) el.x = 0;
}

/* Legacy lettering migration — the sibling of normalizeDoc for TextEls.
   Lettering saved before boxes were sized to their content sits in a big
   slab with the words floating in the middle, so its drag bars, resize
   handles and warp dots all land far from the letters; users were deleting
   and re-adding every one. This shrinks each oversized box to the measured
   ink (same padding a freshly added element gets) while keeping the letters
   at the EXACT same page position — rotation included. Envelope-warped
   lettering is left alone: its box IS the warp's coordinate space, and
   resizing it would reshape the artwork. Returns how many boxes changed. */
export async function refitLegacyLettering(doc: Doc): Promise<number> {
  if (typeof document === "undefined") return 0;
  /* a one-time migration: once a book has been refitted it is never touched
     again (it used to re-run on every restored session) */
  if (doc.refit) return 0;
  /* measure with the real fonts — a fallback-font measurement would bake a
     wrong box into the document permanently. Custom fonts are fetched on
     demand, so bring the ones this book uses in first. */
  const ready = new Set<string>();
  try {
    await ensureDocFonts(doc);
    const fams = new Set<string>();
    for (const p of doc.pages) for (const el of p.els) {
      if (el.type === "text" && el.text.trim()) fams.add(el.ts.font);
    }
    await Promise.all([...fams].map((k) => {
      const css = FONTS[k]?.css;
      if (!css) return Promise.resolve([]);
      const fam = css.split(",")[0].replace(/['"]/g, "").trim();
      return Promise.all([
        document.fonts.load(`16px "${fam}"`),
        document.fonts.load(`bold 16px "${fam}"`),
      ]).catch(() => []);
    }));
    await document.fonts.ready;
    for (const k of fams) {
      const css = FONTS[k]?.css;
      const fam = css ? css.split(",")[0].replace(/['"]/g, "").trim() : "";
      /* system stacks report false here; only a named face that is truly
         absent (a custom font that failed to load) is skipped */
      const named = !!fam && !/^(sans-serif|serif|monospace|cursive|fantasy|system-ui)$/i.test(fam);
      if (!named || document.fonts.check(`16px "${fam}"`)) ready.add(k);
    }
  } catch { /* measure with whatever is loaded */ }

  let changed = 0;
  let skipped = 0;
  for (const p of doc.pages) {
    for (const el of p.els) {
      if (el.type === "text" && !ready.has(el.ts.font)) { skipped++; continue; }
      if (el.type === "text" && refitLetteringEl(el)) changed++;
    }
  }
  if (!skipped) doc.refit = 1;   // fonts still missing? try again next time
  return changed;
}

/* Shrink ONE oversized lettering box to its measured ink, keeping the
   letters at the exact same page position — the per-element core of
   refitLegacyLettering, also run when the warp tool opens (envelope dots
   live in box units, so an oversized box would put a fresh warp's dots far
   from the letters). Returns whether the box changed. */
export function refitLetteringEl(el: TextEl): boolean {
  if (!el.text.trim() || el.w < 2 || el.h < 2) return false;
  if (isWarped(el.ts.env as Warp)) return false;   // box = warp space, hands off
  const ts = el.ts;
  const padX = Math.round(ts.size * 0.18 + ts.outlineW * 1.2);
  const padY = Math.round(ts.size * 0.14 + ts.outlineW * 1.2);

  if (el.warp) {
    /* arc-warped SFX lay glyphs out from the box CENTRE, independent of
       box size — shrink symmetrically about the center and nothing moves
       (safe under rotation and flips too) */
    let raw = (ts.caps ? el.text.toUpperCase() : el.text).replace(/\s*\n\s*/g, " ");
    if (ts.crossbarI) raw = applyCrossbarI(raw, ts.font);
    const chars = raw.match(/\P{M}\p{M}*/gu) || [];
    if (!chars.length) return false;
    const widths = measureCharWidths(ts, chars);
    const layout = arcTextLayout(widths, el.warp);
    let ex = 0, ey = 0;   // max half-extents from the center
    for (let i = 0; i < chars.length; i++) {
      if (chars[i] === " ") continue;
      const hw = widths[i] / 2, hh = ts.size / 2;
      const c = Math.abs(Math.cos(layout[i].rot)), s = Math.abs(Math.sin(layout[i].rot));
      ex = Math.max(ex, Math.abs(layout[i].x) + c * hw + s * hh);
      ey = Math.max(ey, Math.abs(layout[i].y) + s * hw + c * hh);
    }
    if (!ex || !ey) return false;
    const w2 = Math.min(el.w, Math.ceil(ex) * 2 + padX * 2);
    const h2 = Math.min(el.h, Math.ceil(ey) * 2 + padY * 2);
    if (el.w - w2 < 3 && el.h - h2 < 3) return false;
    el.x = Math.round(el.x + el.w / 2 - w2 / 2);
    el.y = Math.round(el.y + el.h / 2 - h2 / 2);
    el.w = w2; el.h = h2;
    return true;
  }

  /* straight lettering: shrink to the wrapped block. Measuring at the
     CURRENT width keeps every line break exactly where it is. Justified
     text spreads to the full box on purpose — leave it. Flips mirror
     about the box center, so a box change would shift them — skip. */
  if (ts.align === "justify" || el.flipH || el.flipV) return false;
  const m = measureBlock(ts, el.text, el.w);
  if (m.w < 1 || m.h < 1) return false;
  const w2 = Math.min(el.w, Math.max(24, Math.ceil(m.w) + padX * 2));
  const h2 = Math.min(el.h, Math.max(20, Math.ceil(m.h) + padY * 2));
  if (el.w - w2 < 3 && el.h - h2 < 3) return false;
  /* the block sits vertically centered, horizontally by align — pin its
     ink center to the same page point through the resize (the element
     rotates about its box center, so go through page space) */
  const inkCx = ts.align === "center" ? el.w / 2
    : ts.align === "right" ? el.w - m.w / 2 : m.w / 2;
  const [ox, oy] = rotVec(inkCx - el.w / 2, 0, el.rot);
  const pcx = el.x + el.w / 2 + ox, pcy = el.y + el.h / 2 + oy;
  const inkCx2 = ts.align === "center" ? w2 / 2
    : ts.align === "right" ? w2 - m.w / 2 : m.w / 2;
  const [ox2, oy2] = rotVec(inkCx2 - w2 / 2, 0, el.rot);
  el.x = Math.round(pcx - ox2 - w2 / 2);
  el.y = Math.round(pcy - oy2 - h2 / 2);
  el.w = w2; el.h = h2;
  return true;
}

/** size a freshly created balloon so it just contains its placeholder text */
export function sizeBalloonToText(page: Page, el: BalloonEl) {
  const fitted = fitSize(page, el, el.text, false, 7);
  el.w = fitted.w;
  el.h = fitted.h;
}

/* The usable text area is a fraction of the balloon that changes with the
   balloon's own size, so solving for it takes a couple of passes: measure the
   lettering, resize, re-read the new text rect, measure again. */
function fitSize(page: Page, el: BalloonEl, text: string, growOnly: boolean, wrapEm = 11): { w: number; h: number } {
  const probe = { ...el } as BalloonEl;
  let w = el.w, h = el.h;
  for (let pass = 0; pass < 4; pass++) {
    probe.w = w; probe.h = h;
    const [, , tw, th] = balloonGeom(probe).textRect;
    const fracW = tw / w, fracH = th / h;
    if (!(fracW > 0) || !(fracH > 0)) return { w, h };
    /* wrap at a comfortable measure — a couple of short lines reads better
       than one very long one, and it is what hand lettering does */
    const natural = measureBlock(el.ts, text, 1e6).w;
    const wrapAt = Math.max(el.ts.size * 4, Math.min(natural, el.ts.size * wrapEm));
    const m = measureBlock(el.ts, text, wrapAt);
    const needTW = m.w + el.ts.size * 0.7;
    const needTH = m.h + el.ts.size * 0.5;
    const nextW = clamp(Math.round(needTW / fracW), 70, page.w);
    const nextH = clamp(Math.round(needTH / fracH), 50, page.h);
    const w2 = growOnly ? Math.max(w, nextW) : nextW;
    const h2 = growOnly ? Math.max(h, nextH) : nextH;
    if (Math.abs(w2 - w) < 2 && Math.abs(h2 - h) < 2) { w = w2; h = h2; break; }
    w = w2; h = h2;
  }
  /* an oval balloon wraps its words to the oval: make sure that layout
     holds every line too, growing a little at a time if it does not */
  if (textOval(el)) {
    for (let i = 0; i < 10; i++) {
      const lay = ovalLayoutFor({ ...el, text, runs: undefined, w, h });
      if (!lay || !lay.overflow) break;
      w = Math.min(page.w, Math.round(w * 1.05)); h = Math.min(page.h, Math.round(h * 1.05));
    }
  }
  return { w, h };
}

function resizeAround(page: Page, el: BalloonEl, w: number, h: number) {
  const cx = el.x + el.w / 2, cy = el.y + el.h / 2;
  /* the tail tip is stored relative to the center, so a balloon that grows
     to fit pasted text swallowed its own tail. Keep the tail's REACH past
     the body constant: find how far the tip sits beyond the edge now, and
     put it the same distance beyond the new edge (same direction). The
     bend point rides along proportionally. Joined bubbles' connectors aim
     at their partner and are left alone. */
  const tail = el.tail;
  let keep: { dir: number[]; over: number; bendF: number | null } | null = null;
  if (tail && !el.attachTo) {
    const L = Math.hypot(tail.dx, tail.dy);
    if (L > 1) {
      const dir = [tail.dx / L, tail.dy / L];
      const edge = edgeDist(el.w, el.h, dir);
      const bendL = tail.bx != null && tail.by != null ? Math.hypot(tail.bx, tail.by) : null;
      keep = { dir, over: L - edge, bendF: bendL != null ? (bendL - edge) / Math.max(1, L - edge) : null };
    }
  }
  el.w = w; el.h = h;
  el.x = Math.round(clamp(cx - w / 2, 0, Math.max(0, page.w - w)));
  el.y = Math.round(clamp(cy - h / 2, 0, Math.max(0, page.h - h)));
  if (keep && tail) {
    const edge = edgeDist(w, h, keep.dir);
    const L = edge + keep.over;
    const next = { ...tail, dx: Math.round(keep.dir[0] * L), dy: Math.round(keep.dir[1] * L) };
    if (keep.bendF != null) {
      const bl = edge + keep.bendF * keep.over;
      next.bx = Math.round(keep.dir[0] * bl); next.by = Math.round(keep.dir[1] * bl);
    }
    el.tail = next;
  }
}

/* distance from the balloon center to its (elliptical) edge along a unit
   direction — the same ellipse every tail base is placed on */
function edgeDist(w: number, h: number, dir: number[]): number {
  const rx = w / 2, ry = h / 2;
  const d = Math.hypot(dir[0] / rx, dir[1] / ry);
  return d > 0 ? 1 / d : Math.min(rx, ry);
}


export { importScript } from "./scriptImport";

export function alignSel(ed: EditorCtx, mode: "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom") {
  const { page, selIds, setStatus, commit } = ed;
  if (!page) return;
  const sel = page.els.filter((x) => selIds.includes(x.id));
  if (!sel.length) return;
  const free = sel.filter((x) => !x.locked);
  if (!free.length) { setStatus(sel.length > 1 ? "Everything selected is locked." : "This item is locked."); return; }
  const m = pageMargins(page);
  for (const el of free) {
    if (mode === "left") el.x = m.l;
    if (mode === "hcenter") el.x = Math.round((page.w - el.w) / 2);
    if (mode === "right") el.x = page.w - m.r - el.w;
    if (mode === "top") el.y = m.t;
    if (mode === "vcenter") el.y = Math.round((page.h - el.h) / 2);
    if (mode === "bottom") el.y = page.h - m.b - el.h;
  }
  commit();
}

export async function resizeToActual(ed: EditorCtx) {
  const { page, selId, assetsRef, setStatus, commit } = ed;
  const el = page?.els.find((x) => x.id === selId);
  if (!el || (el.type !== "image" && el.type !== "panel") || !el.img) return;
  if (el.locked) { setStatus("This item is locked."); return; }
  const src = assetsRef.current[el.img];
  if (!src) return;
  const img = await loadImage(src);
  el.w = img.naturalWidth; el.h = img.naturalHeight;
  commit();
}

/* Move the selection through the stack as one block (relative order kept):
   a step moves it past the next unselected neighbour, front/back sends the
   whole block. Acting on the primary alone left the rest of a Ctrl+A group
   where it was. */
export function reorder(ed: EditorCtx, delta: number) {
  const { docRef, pageIndexRef, selIds, commit } = ed;
  const d = docRef.current!;
  const p = d.pages[pageIndexRef.current];
  /* locked items keep their place in the stack (the context menu already
     disabled these for them; the toolbar and shortcuts did not) */
  const sel = new Set(selIds.filter((id) => !p.els.find((x) => x.id === id)?.locked));
  const block = p.els.filter((x) => sel.has(x.id));
  if (!block.length) { if (selIds.length) ed.setStatus("That item is locked — unlock it to change its order."); return; }
  const rest = p.els.filter((x) => !sel.has(x.id));
  const first = p.els.findIndex((x) => sel.has(x.id));
  const before = p.els.slice(0, first).filter((x) => !sel.has(x.id)).length;   // unselected items under the block
  let at = before + (delta > 0 ? 1 : -1) * Math.min(Math.abs(delta), rest.length);
  at = clamp(at, 0, rest.length);
  if (at === before) return;
  p.els = [...rest.slice(0, at), ...block, ...rest.slice(at)];
  commit();
}

const TRAY_NON_BALLOON = ["panel", "image", "sfx", "text"];

export function addFromTray(ed: EditorCtx, kind: string) {
  const { docRef, pageIndexRef, fileImageRef, activeStyleRef, activeShapeRef,
    pendingLockRef, commit, setSelId, selId, setStatus } = ed;
  const d = docRef.current!;
  const p = d.pages[pageIndexRef.current];

  /* a balloon is selected and the user picked another balloon shape: swap the
     selection over to it rather than dropping a second balloon on the page */
  if (!TRAY_NON_BALLOON.includes(kind)) {
    const sel = p.els.find((x) => x.id === selId);
    if (sel && sel.type === "balloon") {
      if (sel.locked) { setStatus("That balloon is locked — unlock it to change its shape."); return; }
      const b = sel as BalloonEl;
      const wasCaption = TAILLESS_KINDS.includes(b.kind);
      const nowCaption = TAILLESS_KINDS.includes(kind as BalloonKind);
      b.kind = kind as BalloonKind;
      /* captions have no tail; give one back when leaving caption shapes */
      if (nowCaption) b.tail = null;
      else if (wasCaption && !b.tail) b.tail = defaultTail(b.w, b.h);
      commit();
      return;
    }
  }
  /* new things land in the middle of what is on SCREEN (viewSpot.ts),
     staggered a little so five quick adds do not stack exactly */
  const n = p.els.length % 5;
  const spawn = (w: number, h: number) => ({ ...spawnAt(ed, w, h, n * 40), w, h });
  let el: El | null = null;
  if (kind === "panel") {
    const w = Math.round(p.w * 0.42), h = Math.round(w * 0.75);
    const s = spawn(w, h);
    el = makePanel(s.x, s.y, w, h);
  } else if (kind === "image") {
    fileImageRef.current?.click();
    return;
  } else if (kind === "sfx" || kind === "text") {
    const w = Math.round(p.w * 0.4), h = Math.round(p.w * (kind === "sfx" ? 0.18 : 0.12));
    const s = spawn(w, h);
    const t = makeText(s.x, s.y, w, h, kind === "sfx");
    if (kind === "sfx") {
      /* new lettering uses the active style from the STYLES panel */
      /* styles saved in THIS book count too — the panel let you pick one
         and promised new lettering would use it, then fell back to Sunburst */
      const mine = (d.styles?.letters ?? []) as LetterStyle[];
      const st = [...mine, ...LETTER_STYLES].find((x) => x.name === activeStyleRef.current) || LETTER_STYLES[0];
      t.ts = applyLetterStyle(t.ts, st);
      t.ts.outlineW = Math.round(t.ts.size * st.outlineF);
    }
    sizeTextToContent(t, p.w);
    t.x = Math.round(s.x + (w - t.w) / 2);
    t.y = Math.round(s.y + (h - t.h) / 2);
    el = t;
  } else {
    const caption = TAILLESS_KINDS.includes(kind as BalloonKind);
    const w = Math.round(p.w * (caption ? 0.36 : 0.34));
    const h = caption ? Math.round(w * 0.32) : Math.round(w * 0.62);
    const s = spawn(w, h);
    const b = makeBalloon(kind as BalloonKind, s.x, s.y, w, h);
    /* a new balloon should hug its placeholder, not sprawl across the page */
    sizeBalloonToText(p, b);
    /* the tail was sized from the box BEFORE it shrank to the placeholder —
       re-derive it from the final height, or the stub became a long spike */
    if (b.tail) b.tail = defaultTail(b.w, b.h);
    b.x = Math.round(s.x + (w - b.w) / 2);
    b.y = Math.round(s.y + (h - b.h) / 2);
    /* new balloons use the colorway picked in the STYLES panel */
    const list = caption ? BOX_STYLES : BALLOON_STYLES;
    const mine = ((d.styles?.shapes ?? []) as (ShapeStyle & { forBox?: boolean })[]).filter((x) => !!x.forBox === caption);
    const want = caption ? activeShapeRef.current.box : activeShapeRef.current.balloon;
    const st = [...mine, ...list].find((x) => x.name === want);
    if (st) applyShapeStyle(b, st);
    el = b;
  }
  if (el) {
    p.els.push(el);
    pendingLockRef.current.add(el.id);
    commit();
    setSelId(el.id);
  }
}

export const readAsDataURL = (f: Blob) => new Promise<string>((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(r.result as string);
  r.onerror = rej;
  r.readAsDataURL(f);
});

/* Browsers cannot decode TIFF, yet scans and print masters commonly arrive as
   .tif — so dropped TIFFs are converted to PNG in-page (UTIF, lazy-loaded)
   and then flow through the normal artwork pipeline. Any other file type is
   returned untouched. Some pickers/OSes leave the MIME type empty for .tif,
   so the name is checked too. */
export const isTiffFile = (f: File) =>
  f.type === "image/tiff" || f.type === "image/tif" || /\.tiff?$/i.test(f.name);

/* The single source of truth for what artwork the importer accepts: every
   format browsers decode natively, plus PDF (rasterised on import) and TIFF
   (converted in-page). Mirrored in the site docs — update both together. */
const ART_MIMES = [
  "image/png", "image/jpeg", "image/webp", "image/gif", "image/avif",
  "image/bmp", "image/svg+xml", "image/tiff", "application/pdf",
];
const ART_EXTS = ["png", "jpg", "jpeg", "webp", "gif", "avif", "bmp", "svg", "tif", "tiff", "pdf"];
export const ART_ACCEPT = ART_MIMES.join(",") + ",.tif,.tiff,.pdf";
export const ART_FORMATS_LABEL = "PNG, JPG, WebP, GIF, AVIF, BMP, SVG, TIFF or PDF";
export const isSupportedArtFile = (f: File) =>
  ART_MIMES.includes(f.type) ||
  ART_EXTS.includes((f.name.split(".").pop() || "").toLowerCase());

export async function normalizeArtFile(f: File): Promise<Blob> {
  if (!isTiffFile(f)) return f;
  const UTIF = await import("utif2");
  const buf = await f.arrayBuffer();
  const ifds = UTIF.decode(buf);
  if (!ifds.length) throw new Error("no image in TIFF");
  /* multi-page TIFFs often carry a thumbnail page — decode all, keep the
     largest */
  for (const ifd of ifds) {
    try { UTIF.decodeImage(buf, ifd); } catch { /* skip undecodable pages */ }
  }
  const best = ifds.reduce((a, b) =>
    ((b.width || 0) * (b.height || 0) > ((a.width || 0) * (a.height || 0)) ? b : a));
  const rgba = UTIF.toRGBA8(best);
  const w = best.width, h = best.height;
  if (!w || !h || !rgba?.length) throw new Error("empty TIFF");
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  const id = ctx.createImageData(w, h);
  id.data.set(new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.byteLength));
  ctx.putImageData(id, 0, 0);
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/png"));
  if (!blob) throw new Error("TIFF convert failed");
  return blob;
}

export function placeAsset(ed: EditorCtx, aid: string, natW: number, natH: number, x?: number, y?: number, stamp = false) {
  const { docRef, pageIndexRef, pendingLockRef, commit, setSelId, setStatus } = ed;
  /* an image with no intrinsic size (some SVGs) would place a 0×NaN
     element — invisible and unclickable, and NaN poisons the document */
  if (!natW || !natH) { setStatus("That image has no usable size — save it as PNG and import again."); return; }
  const d = docRef.current!;
  const p = d.pages[pageIndexRef.current];
  const w = Math.min(Math.round(p.w * 0.45), natW);
  const h = Math.round(w * (natH / natW));
  /* dropped at a point: there; otherwise in the middle of the view */
  const at = x === undefined || y === undefined ? spawnAt(ed, w, h) : { x: Math.round(x - w / 2), y: Math.round(y - h / 2) };
  const el = makeImage(at.x, at.y, w, h, aid);
  if (stamp) el.stamp = true;
  p.els.push(el);
  pendingLockRef.current.add(el.id);
  commit();
  setSelId(el.id);
}

export async function importPdfFile(ed: EditorCtx, f: File, x?: number, y?: number) {
  const { setStatus, aidRef, assetsRef } = ed;
  setStatus("Rendering PDF…");
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
  const task = pdfjs.getDocument({ data: await f.arrayBuffer() });
  const pdf = await task.promise;
  const n = Math.min(pdf.numPages, 10);
  let first: { aid: string; w: number; h: number } | null = null;
  try {
  for (let i = 1; i <= n; i++) {
    const pg = await pdf.getPage(i);
    const vp1 = pg.getViewport({ scale: 1 });
    /* rasterise to the PAGE's pixel width (native 225 dpi), not a fixed
       1600 px — the old size printed soft at 300/450 dpi */
    const scale = Math.max(1, Math.min(4, (ed.page?.w ?? 1500) / vp1.width));
    const vp = pg.getViewport({ scale });
    const c = document.createElement("canvas");
    c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    await pg.render({ canvas: c, canvasContext: c.getContext("2d")!, viewport: vp }).promise;
    const aid = nextAid(ed);
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/png"));
    const url = blob ? await stashArt(ed, aid, blob) : c.toDataURL("image/png");
    if (!blob) assetsRef.current[aid] = url;
    await loadImage(url);
    if (!first) first = { aid, w: c.width, h: c.height };
  }
  } finally {
    /* each import used to leak a worker and the parsed document */
    await task.destroy().catch(() => { });
  }
  if (first) placeAsset(ed, first.aid, first.w, first.h, x, y);
  setStatus(`Imported ${n} PDF page${n > 1 ? "s" : ""} — extra pages are in the Photos tab.`);
}

export async function importImageFile(ed: EditorCtx, f: File, x?: number, y?: number) {
  const { aidRef, assetsRef, setStatus } = ed;
  if (!isSupportedArtFile(f)) {
    setStatus(`"${f.name}" isn't a supported image — use ${ART_FORMATS_LABEL}.`);
    return;
  }
  if (f.type === "application/pdf" || /\.pdf$/i.test(f.name)) {
    await importPdfFile(ed, f, x, y);
    return;
  }
  let src: Blob = f;
  if (isTiffFile(f)) {
    setStatus("Converting TIFF…");
    try {
      src = await normalizeArtFile(f);
    } catch {
      setStatus(`Could not read "${f.name}" — that TIFF uses a compression this browser can't open. Save it as PNG and drop that instead.`);
      return;
    }
  }
  const aid = nextAid(ed);
  const url = await stashArt(ed, aid, src);
  const img = await loadImage(url);
  placeAsset(ed, aid, img.naturalWidth, img.naturalHeight, x, y);
  if (isTiffFile(f)) setStatus("TIFF converted and placed.");
}

/* Put artwork in the local store as a Blob and hand back a URL the canvas and
   <img> can use. Never base64: a 40MB scan becomes a 53MB string on the JS
   heap, and a book's worth of those will take the tab down. */
/* Export walks every page, but pages only materialise their artwork as they
   are visited — so bring the whole book in first or the unvisited pages render
   blank. */
export async function ensureAllArt(ed: EditorCtx): Promise<string[]> {
  const { docRef, assetsRef } = ed;
  const d = docRef.current;
  if (!d) return [];
  const want = new Set<string>();
  for (const pg of d.pages) {
    for (const e of pg.els) {
      const id = "img" in e ? (e.img as string | null) : null;
      if (id && !assetsRef.current[id]) want.add(id);
    }
  }
  if (!want.size) return [];
  const got = new Set(await ensureArt([...want]));
  for (const id of got) assetsRef.current[id] = artUrl(id)!;
  /* referenced by the book but not on this computer — the caller warns
     rather than exporting blank frames with a success message */
  return [...want].filter((id) => !got.has(id));
}

/* After an export or a project save the whole book's artwork is decoded in
   memory. Drop everything that is not on the page being looked at (or its
   spread partner) — the rule the rest of the editor lives by. */
export function releaseOffscreenArt(ed: EditorCtx) {
  const { docRef, pageIndexRef, assetsRef } = ed;
  const d = docRef.current;
  if (!d) return;
  const keep = new Set<string>();
  const nb = spreadNeighbor(d, pageIndexRef.current);
  for (const pg of [d.pages[pageIndexRef.current], nb?.page]) {
    if (!pg) continue;
    for (const e of pg.els) if ("img" in e && e.img) keep.add(e.img as string);
  }
  for (const [id, url] of Object.entries(assetsRef.current)) {
    if (keep.has(id) || typeof url !== "string" || !url.startsWith("blob:")) continue;
    forgetImage(url);
    releaseArt([id]);
    delete assetsRef.current[id];
  }
}

/* Generated artwork (tuck cutouts, instant-alpha copies, stamps) arrives as a
   data URL. It still has to reach the artwork store or the element it belongs
   to comes back from a refresh with nothing to draw. */
export async function stashDataUrl(ed: EditorCtx, aid: string, dataUrl: string): Promise<string> {
  try {
    const blob = await (await fetch(dataUrl)).blob();
    return await stashArt(ed, aid, blob);
  } catch {
    ed.assetsRef.current[aid] = dataUrl;   // still usable this session
    return dataUrl;
  }
}

/* Hand out an artwork id nothing else is using.

   A bare counter is not enough. It is seeded from what is loaded, and a book's
   artwork is deliberately NOT all loaded — so the counter could restart low
   and re-issue an id another page was already using. The store then wrote the
   new bytes over the old page's artwork and served the old page's picture for
   the new one, which is what "I dragged in page 13 and page 7 appeared" was.
   Check every id that could exist before using one. */
export function nextAid(ed: EditorCtx): string {
  const { aidRef, assetsRef, docRef } = ed;
  const used = new Set<string>(Object.keys(assetsRef.current));
  const d = docRef.current;
  if (d) {
    for (const pg of d.pages) {
      for (const e of pg.els) {
        const id = "img" in e ? (e.img as string | null) : null;
        if (id) used.add(id);
      }
    }
  }
  /* globally unique, not a per-browser counter: "a7" on this computer and
     "a7" on a collaborator's were different pictures, and opening one
     book's file overwrote the other's art in the shared local store */
  const fresh = () => "a" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  void aidRef;
  let id = fresh();
  while (used.has(id) || artIdTaken(id)) id = fresh();
  noteArtId(id);
  return id;
}

export async function stashArt(ed: EditorCtx, aid: string, blob: Blob): Promise<string> {
  const { assetsRef, setStatus } = ed;
  /* first artwork of the session: ask the browser to stop treating this
     origin as evictable, so a big book is not cleared out when disk gets tight */
  if (!askedToPersist) { askedToPersist = true; requestPersistence(); }
  const ok = await putArt(aid, blob);
  const url = holdArt(aid, blob);
  assetsRef.current[aid] = url;
  if (!ok) {
    const est = await storageEstimate();
    setStatus(est && est.quota
      ? `Could not store this artwork on this computer — ${fmtBytes(est.usage)} of ${fmtBytes(est.quota)} used. Free some disk space, or it will not survive a refresh.`
      : "Could not store this artwork on this computer — it will not survive a refresh. Check your browser's storage settings.");
    return url;
  }
  /* warn while there is still room to do something about it */
  const est = await storageEstimate();
  if (est && est.quota && est.usage / est.quota > 0.8) {
    setStatus(`Artwork stored — ${fmtBytes(est.usage)} of ${fmtBytes(est.quota)} of local storage used. Export or free disk space before adding many more pages.`);
  }
  return url;
}

let askedToPersist = false;

/* Instant Alpha: flood-remove the background color from the image edges. */
export async function runInstantAlpha(ed: EditorCtx, elId: string, aid: string) {
  const { assetsRef, setStatus, aidRef, docRef, pageIndexRef, commit } = ed;
  const tolStr = await askText(ed, "Background removal strength (1–100):", "30", { ok: "Remove background" });
  if (!tolStr) return;
  const tol = clamp(+tolStr || 30, 1, 100);
  const src = assetsRef.current[aid];
  if (!src) return;
  setStatus("Removing background…");
  const img = await loadImage(src);
  const W = img.naturalWidth, H = img.naturalHeight;
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const ctx = c.getContext("2d")!;
  ctx.drawImage(img, 0, 0);
  const imgData = ctx.getImageData(0, 0, W, H);
  const d = imgData.data;
  const thr2 = (tol * 4.41) ** 2;
  const visited = new Uint8Array(W * H);
  for (const [sx, sy] of [[0, 0], [W - 1, 0], [0, H - 1], [W - 1, H - 1]]) {
    const si = sy * W + sx;
    if (visited[si]) continue;
    const sr = d[si * 4], sg = d[si * 4 + 1], sb = d[si * 4 + 2];
    const q = [si];
    visited[si] = 1;
    while (q.length) {
      const i = q.pop()!;
      const o = i * 4;
      const dr = d[o] - sr, dg = d[o + 1] - sg, db = d[o + 2] - sb;
      if (dr * dr + dg * dg + db * db > thr2) continue;
      d[o + 3] = 0;
      const px = i % W, py = (i / W) | 0;
      if (px > 0 && !visited[i - 1]) { visited[i - 1] = 1; q.push(i - 1); }
      if (px < W - 1 && !visited[i + 1]) { visited[i + 1] = 1; q.push(i + 1); }
      if (py > 0 && !visited[i - W]) { visited[i - W] = 1; q.push(i - W); }
      if (py < H - 1 && !visited[i + W]) { visited[i + W] = 1; q.push(i + W); }
    }
  }
  ctx.putImageData(imgData, 0, 0);
  const url = c.toDataURL("image/png");
  const newAid = nextAid(ed);
  await stashDataUrl(ed, newAid, url);
  await loadImage(url);
  const p = docRef.current!.pages[pageIndexRef.current];
  const el = p.els.find((e) => e.id === elId);
  if (el && (el.type === "image" || el.type === "panel")) {
    el.img = newAid;
    commit();
    setStatus("Background removed — undo (Ctrl+Z) if it took too much.");
  }
}

export function hitElAt(ed: EditorCtx, x: number, y: number): El | null {
  const { docRef, pageIndexRef } = ed;
  const p = docRef.current!.pages[pageIndexRef.current];
  for (let i = p.els.length - 1; i >= 0; i--) {
    const el = p.els[i];
    if (x >= el.x && x <= el.x + el.w && y >= el.y && y <= el.y + el.h) return el;
  }
  return null;
}

export async function onDrop(ed: EditorCtx, e: React.DragEvent) {
  const { pagePoint, aidRef, assetsRef, commit, setSelId, setStatus } = ed;
  e.preventDefault();
  const all = [...(e.dataTransfer?.files || [])];
  const files = all.filter(isSupportedArtFile);
  const rejected = all.length - files.length;
  if (rejected > 0) {
    setStatus(`${rejected === all.length ? "That file type isn't" : `${rejected} of those files aren't`} supported — use ${ART_FORMATS_LABEL}.`);
  }
  if (!files.length) return;
  let pt = pagePoint(e);
  /* Two-Page views: the page UNDER the drop takes the file. The drop was
     always handled in the current page's coordinates, so a file dropped
     on the facing page landed on the current one, past its edge and
     clipped away, and a panel on the facing page was never filled. */
  const tgt = ed.resolveSpreadTarget(pt.x);
  if (tgt.idx !== ed.pageIndexRef.current) {
    (ed.pageIndexRef as { current: number }).current = tgt.idx;
    ed.setPageIndex(tgt.idx);
    pt = { x: pt.x + tgt.shift, y: pt.y };
  }
  let off = 0;
  for (const f of files) {
    const isPdf = f.type === "application/pdf" || /\.pdf$/i.test(f.name);
    /* dropping an image onto a balloon or panel fills it in place */
    const target = !isPdf && off === 0 ? hitElAt(ed, pt.x, pt.y) : null;
    if (target && (target.type === "balloon" || target.type === "panel" || target.type === "image") && !target.locked) {
      let blob: Blob = f;
      if (isTiffFile(f)) {
        setStatus("Converting TIFF…");
        try {
          blob = await normalizeArtFile(f);
        } catch {
          setStatus(`Could not read "${f.name}" — save that TIFF as PNG and drop it again.`);
          continue;
        }
      }
      /* into the art store, not just the in-memory map — autosave stores
         only the doc, and a refresh rebuilds assets from the store; an
         image that never reached it came back as an empty panel */
      const aid = nextAid(ed);
      const url = await stashArt(ed, aid, blob);
      const img = await loadImage(url);
      target.img = aid;
      /* a bare image element is the picture, not a frame — see fitBoxToArt */
      if (target.type === "image") fitBoxToArt(target, img);
      commit();
      setSelId(target.id);
      setStatus(target.type === "balloon"
        ? "Image placed inside the balloon."
        : "Image placed in the panel — choose which part shows with Inspector → Picture in frame, or Alt-drag the panel.");
    } else {
      await importImageFile(ed, f, pt.x + off, pt.y + off);
    }
    off += 60;
  }
}

/* Artwork is drawn object-fit: cover, so anything whose box is not the
   artwork's shape gets silently cropped.

   For a PANEL or a BALLOON that is the point — the frame is the frame, and
   the art fills it. But an IMAGE element has no frame of its own: the box IS
   the picture, so keeping a stale box just eats the edges of the art with
   nothing on screen to say so. Reshape it around its center instead. */
export function fitBoxToArt(el: { x: number; y: number; w: number; h: number }, img: HTMLImageElement) {
  if (!img.naturalWidth || !img.naturalHeight) return;
  const cx = el.x + el.w / 2, cy = el.y + el.h / 2;
  /* keep the area it already occupies, so it does not jump in size */
  const area = el.w * el.h;
  const ar = img.naturalWidth / img.naturalHeight;
  const w = Math.max(1, Math.round(Math.sqrt(area * ar)));
  const h = Math.max(1, Math.round(w / ar));
  el.x = Math.round(cx - w / 2); el.y = Math.round(cy - h / 2);
  el.w = w; el.h = h;
}

export async function assignImageToPanel(ed: EditorCtx, elId: string, aid: string) {
  const { docRef, pageIndexRef, assetsRef, commit, setStatus } = ed;
  const d = docRef.current!;
  const p = d.pages[pageIndexRef.current];
  const el = p.els.find((x) => x.id === elId);
  if (!el || (el.type !== "panel" && el.type !== "image" && el.type !== "balloon")) return;
  /* load BEFORE touching the element: an evicted asset used to leave the
     doc changed outside history with an unhandled rejection */
  let img: HTMLImageElement;
  try {
    const src = assetsRef.current[aid];
    if (!src) throw new Error("missing");
    img = await loadImage(src);
  } catch {
    setStatus("That photo is no longer available — import it again.");
    return;
  }
  el.img = aid;
  if (el.type === "image") fitBoxToArt(el, img);
  commit();
  /* the cover-crop centers automatically — say HOW to re-aim it right at
     the moment of filling (users searched the menus for this, a reported
     discoverability gap) */
  if (el.type === "panel") {
    setStatus("Image fills the panel — choose which part shows with Inspector → Picture in frame, or Alt-drag the panel.");
  }
}

/* Un-crop: give a panel the artwork's shape without changing how much room it
   takes on the page. The one-click answer to "why is my art cut off". */
export async function fitToArtwork(ed: EditorCtx) {
  const { page, selId, assetsRef, setStatus, commit } = ed;
  const el = page?.els.find((x) => x.id === selId);
  if (!el || (el.type !== "image" && el.type !== "panel") || !el.img) return;
  if (el.locked) { setStatus("This item is locked."); return; }
  const src = assetsRef.current[el.img];
  if (!src) return;
  fitBoxToArt(el, await loadImage(src));
  commit();
  setStatus("Frame reshaped to the artwork — nothing is cropped now.");
}

/* Drop a finished page onto the page. `fill` runs the art to the page edges
   and past them where the shapes differ (full bleed, what page art is for);
   otherwise the whole image is brought inside the page with nothing lost.
   Either way the aspect ratio is kept — the art is never stretched. */
export async function fitToPage(ed: EditorCtx, fill: boolean) {
  const { page, selId, assetsRef, setStatus, commit } = ed;
  const el = page?.els.find((x) => x.id === selId);
  if (!el || (el.type !== "image" && el.type !== "panel") || !el.img || !page) return;
  if (el.locked) { setStatus("This item is locked."); return; }
  const src = assetsRef.current[el.img];
  if (!src) return;
  const img = await loadImage(src);
  if (!img.naturalWidth || !img.naturalHeight) return;
  const ar = img.naturalWidth / img.naturalHeight;
  const pageAr = page.w / page.h;
  /* fill wants the SHORT side covered, fit wants the LONG side contained */
  const widthLed = fill ? ar < pageAr : ar > pageAr;
  const w = widthLed ? page.w : Math.round(page.h * ar);
  const h = widthLed ? Math.round(page.w / ar) : page.h;
  el.w = w; el.h = h;
  el.x = Math.round((page.w - w) / 2);
  el.y = Math.round((page.h - h) / 2);
  el.rot = 0;
  commit();
  const over = fill && (w > page.w || h > page.h);
  setStatus(fill
    ? over
      ? `Page art placed full bleed — it runs ${((Math.max(w - page.w, h - page.h) / 2) / DPI).toFixed(2)}in past the page, so trim has something to cut into.`
      : "Page art placed full bleed."
    : "Page art fitted inside the page — nothing cropped.");
}

/* Save the look of the selected balloon or lettering as a reusable style,
   stored in the document so it belongs to this book and survives a refresh.
   Balloons file under Balloon or Box depending on their shape; lettering and
   sound effects file under Text. */
export function saveStyleFromSelection(ed: EditorCtx) {
  const { docRef, page, selId, setStatus, commit, setStyleTab } = ed;
  const el = page?.els.find((x) => x.id === selId);
  const d = docRef.current;
  if (!el || !d) return;
  if (el.type !== "balloon" && el.type !== "text") {
    setStatus("Only balloons, caption boxes and lettering have a style to save.");
    return;
  }
  const existing = d.styles ?? (d.styles = {});
  const isBox = el.type === "balloon" && TAILLESS_KINDS.includes((el as BalloonEl).kind);
  const bucket = el.type === "text" ? "letters" : "shapes";
  const list = (existing[bucket] ??= []) as { name: string }[];
  const stem = el.type === "text" ? "My Lettering" : isBox ? "My Box" : "My Balloon";
  /* names have to be unique — the panel keys and matches swatches by name */
  let name = stem, n = 1;
  const taken = new Set([
    ...((existing.shapes ?? []) as { name: string }[]).map((x) => x.name),
    ...((existing.letters ?? []) as { name: string }[]).map((x) => x.name),
    ...BALLOON_STYLES.map((x) => x.name), ...BOX_STYLES.map((x) => x.name),
    ...LETTER_STYLES.map((x) => x.name),
  ]);
  while (taken.has(name)) name = `${stem} ${++n}`;

  if (el.type === "text") {
    list.push(captureLetterStyle((el as TextEl).ts, name));
    setStyleTab("letter");
  } else {
    const st = captureShapeStyle(el as BalloonEl, name);
    (st as ShapeStyle & { forBox?: boolean }).forBox = isBox;
    list.push(st);
    setStyleTab(isBox ? "box" : "balloon");
  }
  commit();
  setStatus(`Saved “${name}” — it is in the Styles panel for this book.`);
}

export function deleteSavedStyle(ed: EditorCtx, bucket: "shapes" | "letters", name: string) {
  const { docRef, commit, setStatus } = ed;
  const d = docRef.current;
  const list = d?.styles?.[bucket] as { name: string }[] | undefined;
  if (!list) return;
  const i = list.findIndex((x) => x.name === name);
  if (i < 0) return;
  list.splice(i, 1);
  commit();
  setStatus(`Removed “${name}”.`);
}

/* project save/load, export and proofing ops moved to their own module
   when this file crossed the 1500-line cap — same public surface */
export * from "./projectOps";
