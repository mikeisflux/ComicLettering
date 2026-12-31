/* Top chrome: menu bar, toolbar and format bar.
   Plain exported render functions taking the EditorCtx bag. */
import { demoLock } from "@/lib/storeMode";
import {
  ActionEl, BalloonEl, COLOR_PALETTE, DEFAULT_TEXT_SIZE, FONTS, GRADIENT_PRESETS,
  MULTI_GRADIENTS, TextEl, clamp, textStretch } from "@/lib/model";
import { fillCss } from "@/lib/fills";
import { NumField, ToolBtn, Slider } from "./chrome";
import { FontMenu, SubtypeSelect, tsVariant } from "./FontMenu";
import { gradCss } from "./GradientMaker";
import { BRUSHES } from "@/lib/brushes";
import { GLOWS, glowFilter } from "@/lib/glows";
import { EditorCtx } from "./ctx";
import {
  addFromTray, alignSel, applyQuickFill, applyQuickStroke, balanceRag, clipboardText,
  copySel, copyStyle, cutSel, deleteCustomFont, deleteSel, deletePage, duplicatePage,
  duplicateSel, exportJSON, fitBalloonToText, pasteClip, pasteStyle,
  printPage, reorder, rotateSel, runInstantAlpha, runProof, saveProject, toggleSelEmphasis, setLocked } from "./ops";
import { ActionControls } from "./ActionControls";
import { clearArt, exportLettering, lockArtAllPages } from "./letteringIO";
import { gatherPastBleed, selectPastBleed } from "./bleedOps";
import { setBookCrossbar } from "./bookSettings";
import { detectPanelsFromArt } from "./panelOps";
import { newDocument } from "./projectOps";
import { ColorInput } from "./ColorInput";

/* the menu-bar menus — the only openMenu values that own the menu-bar veil */
const MENU_NAMES = new Set(["File", "Edit", "View", "Insert", "Format", "Arrange", "Window", "Help"]);

/* Help → Check for Updates. The service worker only caches immutable
   hashed assets, so a plain reload always lands on the latest deploy —
   but an installed app window (Store/PWA) can sit open for days and never
   reload. This compares the window's baked build stamp against the one
   the server is currently serving and offers that reload. */
async function checkForUpdates(ed: EditorCtx) {
  ed.setStatus("Checking for updates…");
  let server: string | undefined;
  try {
    const res = await fetch("/api/version", { cache: "no-store" });
    server = (await res.json())?.build;
  } catch { /* offline / server unreachable */ }
  if (!server) {
    ed.setStatus("Couldn't reach the update server — check your connection and try again.");
    return;
  }
  const mine = process.env.NEXT_PUBLIC_LMC_BUILD;
  if (server === mine || server === "dev") {
    ed.setStatus(`You're up to date (build ${mine}).`);
    return;
  }
  if (!window.confirm(
    `A new version of LetterMyComic is available.\n\nYou're on build ${mine}; the latest is ${server}. ` +
    "Restart the studio now to update?" +
    (ed.current && !ed.demo ? "\n\nYour project will be saved first." : ""))) return;
  if (ed.current && !ed.demo) { try { await saveProject(ed, false); } catch { /* save reports its own errors */ } }
  try {
    if ("caches" in window) for (const k of await window.caches.keys()) await window.caches.delete(k);
    await (await navigator.serviceWorker?.getRegistration())?.update();
  } catch { /* cache cleanup is best-effort — the reload alone gets the new build */ }
  window.location.reload();
}

export function renderMenuBar(ed: EditorCtx) {
  const {
    openMenu, setOpenMenu, docRef, assetsRef, histRef, hIndexRef, setCurrent, setSelId, setPageIndex, setThumbs, autosave, force, fitZoom, setTab, fileOpenRef, demo, setStatus, setShowSetup, setShowExport, undo, redo, setShowFind, setUserZoomed, setZoom, showSafe, setShowSafe, spread, setSpread, pageIndex, commit, fileImageRef, setStampOpen, fileStampRef, fileFontRef, setShowScript, mutateSel,
  } = ed;
  const page = ed.page!;
  return (
  <nav className="menuBar">
    {/* the click-away veil belongs to the MENU BAR's menus only. `openMenu`
        is shared with the fade popup, layer menus and tuck flyout, whose
        own backdrops live inside stacking contexts (the phone drawer)
        that this z-179 veil painted over — every tap on those popups was
        eaten here, and a popup unmounted by Esc/Delete left this veil up
        invisibly, swallowing the next click anywhere. */}
    {openMenu && MENU_NAMES.has(openMenu) && <div className="ctxBackdrop" style={{ zIndex: 179 }} onClick={() => setOpenMenu(null)} />}
    {([
      ["File", [
        ["New Document", () => newDocument(ed)],
        ["Open Library", () => ed.showTab("library")],
        ["Save", () => saveProject(ed, false)],
        /* Save As… writes a real project FILE (.lmc) to disk, desktop-app
           style; the library copy lives under "Save a Copy to Library…" */
        ["Save As… (.lmc)", () => exportJSON(ed)],
        ["Save a Copy to Library…", () => saveProject(ed, true)],
        ["Open Project File…", () => fileOpenRef.current?.click()],
        ["Import Art Pages…", () => ed.fileArtPagesRef.current?.click()],
        ["—", null],
        ["Export Lettering & Styles… (.lmc, no art)", () => { void exportLettering(ed); }],
        ["Import Lettering & Styles…", () => ed.fileLetteringRef.current?.click()],
        ["—", null],
        ["Share & Review…", () => ed.setShowTeam(true)],
        ["Install as App…", () => ed.installApp()],
        ["—", null],
        ["Page Setup…", () => setShowSetup(true)],
        ["Export…", () => demo ? setStatus(demoLock("Export is off in the demo — subscribe to unlock.", "Export")) : setShowExport(true)],
        ["Print…", () => printPage(ed)],
      ]],
      ["Edit", [
        ["Undo", () => undo()], ["Redo", () => redo()],
        ["—", null],
        /* while lettering is being edited these act on the words */
        ["Cut", () => ed.editingId ? clipboardText(ed, "cut") : cutSel(ed)],
        ["Copy", () => ed.editingId ? clipboardText(ed, "copy") : copySel(ed)],
        ["Paste", () => ed.editingId ? clipboardText(ed, "paste") : pasteClip(ed)],
        ["Duplicate", () => duplicateSel(ed)],
        ["Delete", () => deleteSel(ed)],
        ["Select Items Past the Bleed Line", () => selectPastBleed(ed)],
        ["Gather Items at the Bleed Line (Ctrl+Shift+G)", () => gatherPastBleed(ed)],
        ["—", null],
        ["Lock Art All Pages", () => lockArtAllPages(ed)],
        ["Clear Art…", () => clearArt(ed)],
        ["—", null],
        ["Copy Style", () => copyStyle(ed)],
        ["Paste Style to Selection", () => pasteStyle(ed)],
        ["Find & Replace…", () => setShowFind(true)],
        ["—", null],
        ["Check Spelling & Grammar", () => { ed.showTab("proof"); runProof(ed); }],
      ]],
      ["View", [
        ["Zoom In", () => { setUserZoomed(true); setZoom((z) => clamp(z * 1.2, 0.05, 4)); }],
        ["Zoom Out", () => { setUserZoomed(true); setZoom((z) => clamp(z / 1.2, 0.05, 4)); }],
        ["Fit Page", () => { setUserZoomed(false); fitZoom(true); }],
        ["—", null],
        [showSafe ? "Hide Safe Area" : "Show Safe Area", () => setShowSafe((s) => !s)],
        ["Single Page View", () => { setSpread(false); ed.setSpreadPrint(false); }],
        ["Two-Page Spread View", () => { setSpread(true); ed.setSpreadPrint(false); }],
        /* print view: facing pages join at the spine, inner bleeds dropped */
        ["Two-Page Print View", () => {
          setSpread(true);
          ed.setSpreadPrint(true);
          setStatus("Print view joins facing pages at the spine — the bleed between them is dropped.");
        }],
        ["—", null],
        ["Panel Layouts", () => ed.showTab("layouts")],
        ["Inspector", () => ed.showTab("inspector")],
        ["Layers", () => ed.showTab("layers")],
        ["Photos", () => ed.showTab("photos")],
        ["Library", () => ed.showTab("library")],
      ]],
      ["Insert", [
        ["New Page", () => ed.setAskAddPage(true)],
        ["Duplicate Page", () => duplicatePage(ed)],
        ["Delete Page", () => deletePage(ed)],
        ["—", null],
        ["Panel", () => addFromTray(ed, "panel")],
        ["Detect Panels From Art", () => detectPanelsFromArt(ed)],
        ["Image…", () => fileImageRef.current?.click()],
        ["Import Art Pages…", () => ed.fileArtPagesRef.current?.click()],
        ["Speech Balloon", () => addFromTray(ed, "speech")],
        ["Thought Balloon", () => addFromTray(ed, "thought")],
        ["Caption", () => addFromTray(ed, "caption")],
        ["Text", () => addFromTray(ed, "text")],
        ["Lettering", () => addFromTray(ed, "sfx")],
        ["Stamps…", () => setStampOpen(true)],
        ["—", null],
        ["Import Custom Stamps…", () => fileStampRef.current?.click()],
        ["Import Custom Font…", () => fileFontRef.current?.click()],
        ["—", null],
        ["Import Script → Balloons…", () => setShowScript(true)],
      ]],
      ["Format", [
        ["Bold", () => toggleSelEmphasis(ed, "bold")],
        ["Italic", () => toggleSelEmphasis(ed, "italic")],
        ["Underline", () => toggleSelEmphasis(ed, "underline")],
        ["—", null],
        ["Align Left", () => ed.mutateText((x) => { if (x.ts) x.ts.align = "left"; })],
        ["Align Center", () => ed.mutateText((x) => { if (x.ts) x.ts.align = "center"; })],
        ["Align Right", () => ed.mutateText((x) => { if (x.ts) x.ts.align = "right"; })],
        ["Justify", () => ed.mutateText((x) => { if (x.ts) x.ts.align = "justify"; })],
        ["—", null],
        ["Bigger", () => ed.mutateText((x) => { if (x.ts) x.ts.size = clamp(Math.round(x.ts.size * 1.12), 8, 800); })],
        ["Smaller", () => ed.mutateText((x) => { if (x.ts) x.ts.size = clamp(Math.round(x.ts.size / 1.12), 8, 800); })],
        ["—", null],
        /* the book-wide crossbar-I rule — a tick marks the current setting */
        [`${(ed.doc?.crossbar ?? "off") === "off" ? "✓ " : "\u2003"}Crossbar I: Off (whole book)`, () => setBookCrossbar(ed, "off")],
        [`${(ed.doc?.crossbar ?? "off") === "pronoun" ? "✓ " : "\u2003"}Crossbar I: Pronoun Only — standard (whole book)`, () => setBookCrossbar(ed, "pronoun")],
        [`${(ed.doc?.crossbar ?? "off") === "all" ? "✓ " : "\u2003"}Crossbar I: Every I (whole book)`, () => setBookCrossbar(ed, "all")],

      ]],
      ["Arrange", [
        ["Bring Forward", () => reorder(ed, 1)], ["Bring To Front", () => reorder(ed, 1e9)],
        ["Send Backward", () => reorder(ed, -1)], ["Send To Back", () => reorder(ed, -1e9)],
        ["—", null],
        ["Rotate 90° Clockwise", () => rotateSel(ed, 90)],
        ["Rotate 90° Counter-clockwise", () => rotateSel(ed, -90)],
        ["Rotate 15° Clockwise", () => rotateSel(ed, 15)],
        ["Rotate 15° Counter-clockwise", () => rotateSel(ed, -15)],
        ["Reset Rotation", () => mutateSel((x) => { x.rot = 0; })],
        ["—", null],
        ["Fit Balloon to Text (Ctrl+\\)", () => fitBalloonToText(ed)],
        ["Balance Line Breaks", () => balanceRag(ed)],
        ["Tuck Back…", () => ed.startTuck()],
        ["Instaction (action lines)…", () => ed.startInstaction()],
        ["Center Horizontally (Ctrl+[)", () => alignSel(ed, "hcenter")],
        ["Center Vertically (Ctrl+])", () => alignSel(ed, "vcenter")],
        ["Flip Horizontal", () => mutateSel((x) => { x.flipH = !x.flipH; })],
        ["Flip Vertical", () => mutateSel((x) => { x.flipV = !x.flipV; })],
        ["—", null],
        ["Lock", () => setLocked(ed, true)],
        ["Unlock", () => setLocked(ed, false)],
      ]],
      /* per-panel visibility — each section hides on its own, so the
         artwork can take the whole window a piece at a time */
      ["Window", [
        [(ed.winHide.left ? "Show" : "Hide") + " Pages & Styles Panel", () => ed.toggleWindow("left")],
        [(ed.winHide.right ? "Show" : "Hide") + " Inspector Panel", () => ed.toggleWindow("right")],
        [(ed.winHide.format ? "Show" : "Hide") + " Format Bar", () => ed.toggleWindow("format")],
        [(ed.winHide.tray ? "Show" : "Hide") + " Balloon Tray", () => ed.toggleWindow("tray")],
        ["—", null],
        ["Show All Panels", () => ed.toggleWindow("all")],
      ]],
      ["Help", [
        ["User Guide", () => window.open("/guide", "_blank")],
        ["Open .lmc files with this app…", () => ed.setShowAssocHelp(true)],
        ["Keyboard Shortcuts", () => ed.setShowShortcuts(true)],
        ["FAQ & Support", () => window.open("/faq", "_blank")],
        ["Report a bug…", () => ed.setShowBugReport(true)],
        ["—", null],
        ["Check for Updates…", () => { void checkForUpdates(ed); }],
      ]],
    ] as [string, ([string, (() => void) | null])[]][]).map(([name, items]) => (
      <div key={name} className="menuWrap">
        {/* never take focus: a click here blurred the lettering being edited,
            which ended the edit before the item ran — Edit → Cut then cut
            the whole balloon instead of the highlighted words */}
        <button className={"menuTop" + (openMenu === name ? " on" : "")}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setOpenMenu(openMenu === name ? null : name)}
          onMouseEnter={() => { if (openMenu) setOpenMenu(name); }}>
          {name}
        </button>
        {openMenu === name && (
          <div className="menuDrop">
            {items.map(([label, fn], i) => fn === null
              ? <div key={i} className="ctxSep" />
              : <button key={i} onMouseDown={(e) => e.preventDefault()} onClick={() => { setOpenMenu(null); fn(); }}>{label}</button>)}
          </div>
        )}
      </div>
    ))}
    {/* loud install entry point, dead-center of the menu bar — File →
        Install as App… was going unnoticed. Hidden once the studio IS the
        installed app (standalone / the desktop wrapper). */}
    {typeof window !== "undefined" && !ed.appInstalled
      && !window.matchMedia?.("(display-mode: standalone)").matches
      && !/Electron/i.test(navigator.userAgent) && (
      <button className="installBtn"
        title="Install LetterMyComic as a desktop app — its own window, dock icon, and .lmc project files open straight into the studio"
        onClick={() => ed.installApp()}>
        ⬇ Install as App<span className="ibLong"> for Desktop</span>
      </button>
    )}
  </nav>
  );
}

export function renderToolbar(ed: EditorCtx) {
  const {
    setTab, undo, redo, histRef, hIndexRef, setUserZoomed, setZoom, fitZoom, selEl, mutateSel, setShowSetup, setShowExport, demo, setStatus, docRef, assetsRef, setCurrent, setSelId, setPageIndex, setThumbs, autosave, force, commit, pageIndex,
  } = ed;
  const page = ed.page!;
  const selTs = selEl && (selEl.type === "balloon" || selEl.type === "text") ? selEl.ts : null;
  return (
  <header className="toolbar">
    <a className="brand" href="/" title="lettermycomic.com">Letter<span>My</span>Comic</a>
    <ToolBtn label="New" icon="🗋" onClick={() => newDocument(ed)} />
    <ToolBtn label="Save" icon="✔" accent onClick={() => saveProject(ed, false)} />
    <ToolBtn label="Library" icon="🗀" onClick={() => ed.showTab("library")} />
    <ToolBtn label="New Page" icon="🗎+" onClick={() => ed.setAskAddPage(true)} />
    <span className="tbSep" />
    <ToolBtn label="Undo" icon="↶" disabled={hIndexRef.current <= 0} onClick={undo} />
    <ToolBtn label="Redo" icon="↷" disabled={hIndexRef.current >= histRef.current.length - 1} onClick={redo} />
    <span className="tbSep" />
    <ToolBtn label="Zoom In" icon="🔍+" onClick={() => { setUserZoomed(true); setZoom((z) => clamp(z * 1.2, 0.05, 4)); }} />
    <ToolBtn label="Zoom Out" icon="🔍−" onClick={() => { setUserZoomed(true); setZoom((z) => clamp(z / 1.2, 0.05, 4)); }} />
    <ToolBtn label="Fit" icon="⛶" onClick={() => { setUserZoomed(false); fitZoom(true); }} />
    <span className="tbSep" />
    <ToolBtn label="Front" icon="⬆" disabled={!selEl} onClick={() => reorder(ed, 1e9)} />
    <ToolBtn label="Back" icon="⬇" disabled={!selEl} onClick={() => reorder(ed, -1e9)} />
    <ToolBtn label="Rotate ⟲" icon="↺" disabled={!selEl} onClick={() => rotateSel(ed, -15)} />
    <ToolBtn label="Rotate ⟳" icon="↻" disabled={!selEl} onClick={() => rotateSel(ed, 15)} />
    <ToolBtn label="Bigger" icon="A+" disabled={!selTs} onClick={() =>
      ed.mutateText((x) => { x.ts.size = clamp(Math.round(x.ts.size * 1.12), 8, 800); })} />
    <ToolBtn label="Smaller" icon="A−" disabled={!selTs} onClick={() =>
      ed.mutateText((x) => { x.ts.size = clamp(Math.round(x.ts.size / 1.12), 8, 800); })} />
    <span className="tbSep" />
    <ToolBtn label="Select" icon="↖"
      title="Selection tool — the normal mouse. Drops the pen, shape marquees, Tuck Back, balloon sketch and note tools."
      onClick={() => ed.resetTools()} />
    <ToolBtn label="Instant Alpha" icon="🪄"
      disabled={!selEl || (selEl.type !== "image" && selEl.type !== "panel") || !selEl.img}
      onClick={() => { if (selEl && (selEl.type === "image" || selEl.type === "panel") && selEl.img) runInstantAlpha(ed, selEl.id, selEl.img); }} />
    {renderTuckBtn(ed)}
    {renderActionBtn(ed)}
    <ToolBtn label="Trim Up" icon="✂" accent onClick={() => ed.startTrimUp()}
      title="Trim Up — with action lines selected, loop the strokes you don't want and they're removed. Loop again for more; Esc when done." />
    <ToolBtn label="Note" icon="📌"
      title="Pin a review note to the page — teammates on the shared book see it (File → Share & Review)"
      onClick={() => {
        if (!ed.current?.id) { ed.setStatus("Save this book to the Library first — notes live with the cloud copy."); return; }
        ed.setCommentMode(!ed.commentMode);
        ed.setStatus(ed.commentMode ? "Note pinning cancelled." : "Click anywhere on a page to pin a note — Esc cancels.");
      }} />
    <ToolBtn label="Page Setup" icon="📐" onClick={() => setShowSetup(true)} />
    <ToolBtn label="Print" icon="🖨" onClick={() => printPage(ed)} />
    <ToolBtn label="Export" icon="🖼⇩" accent onClick={() => demo ? setStatus(demoLock("Export is off in the demo — subscribe to unlock.", "Export")) : setShowExport(true)} />
    <ToolBtn label="Inspector" icon="ⓘ" onClick={() => ed.showTab("inspector")} />
    <div className="tbSpacer" />
    <div className="tbHint">Runs entirely in your browser — nothing is uploaded.</div>
  </header>
  );
}

/* ---------------- Instaction button with a controls flyout ---------------- */

/* A quick press arms the lasso. PRESS AND HOLD (or right-click) opens a
   panel of the selected burst's controls — the same panel the Inspector
   shows — so the lines can be tuned without leaving the toolbar. Same
   fixed-position mechanics as the Tuck Back flyout. */
let actHold: ReturnType<typeof setTimeout> | null = null;
let actFlyJustOpened = false;
let actFlyPos = { left: 0, top: 0 };

function renderActionBtn(ed: EditorCtx) {
  const { openMenu, setOpenMenu, selEl } = ed;
  const act = selEl && selEl.type === "action" ? (selEl as ActionEl) : null;
  const anchor = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    actFlyPos = { left: Math.max(4, Math.min(r.left, window.innerWidth - 300)), top: r.bottom + 4 };
  };
  const openFly = () => { actFlyJustOpened = true; setOpenMenu("actionfly"); };
  const arm = (el: HTMLElement) => {
    anchor(el);
    if (actHold) clearTimeout(actHold);
    actHold = setTimeout(openFly, 450);
  };
  const disarm = () => { if (actHold) { clearTimeout(actHold); actHold = null; } };
  return (
    <span className="tuckWrap">
      <button className="toolBtn accent"
        title="Instaction — draw around any object and action lines burst out around it (same magnetic lasso or pen as Tuck Back). PRESS AND HOLD with action lines selected to tune them: thickness, length, direction, spread, count, jitter, ink."
        onPointerDown={(e) => arm(e.currentTarget)}
        onPointerUp={disarm} onPointerLeave={disarm}
        onContextMenu={(e) => { e.preventDefault(); anchor(e.currentTarget); openFly(); }}
        onClick={() => {
          disarm();
          /* as on Tuck Back: only the click that ends the hold which just
             opened the panel is swallowed — never a later plain click */
          const swallow = actFlyJustOpened && openMenu === "actionfly";
          actFlyJustOpened = false;
          if (swallow) return;
          ed.startInstaction();
        }}>
        <span className="tIcon">✺</span>
        <span className="tLabel">Instaction ▾</span>
      </button>
      {openMenu === "actionfly" && (
        <>
          <div className="menuBackdrop" onPointerDown={() => { actFlyJustOpened = false; setOpenMenu(null); }} />
          <div className="tuckFly actionFly" style={{ left: actFlyPos.left, top: actFlyPos.top }}
            onPointerDown={(e) => e.stopPropagation()}>
            {act ? (
              <>
                <div className="actionFlyHead">Instaction lines</div>
                <ActionControls ed={ed} a={act} compact />
              </>
            ) : (
              <div className="actionFlyHint">Select a set of action lines to tune them here — or click the button and lasso an object to make some.</div>
            )}
          </div>
        </>
      )}
    </span>
  );
}

/* ---------------- glow pickers (lettering + bubble) ---------------- */

let glowFlyPos = { left: 0, top: 0 };
const GLOW_AMOUNTS: [number, string][] = [[0.5, "Soft"], [1, "Normal"], [1.6, "Strong"], [2.4, "Blazing"]];

/* a T with a halo, and a speech bubble with a halo */
const GlowTIcon = () => (
  <svg className="glowIcon" viewBox="0 0 22 22" aria-hidden>
    <text x="11" y="16.5" textAnchor="middle" fontSize="16" fontWeight="800" fontFamily="Arial Black, Arial, sans-serif"
      fill="#111" style={{ filter: "drop-shadow(0 0 1.5px #0d7cff) drop-shadow(0 0 3px #a8f0ff)" }}>T</text>
  </svg>
);
const GlowBubbleIcon = () => (
  <svg className="glowIcon" viewBox="0 0 22 22" aria-hidden>
    <path d="M4 4.5h14a1.5 1.5 0 0 1 1.5 1.5v7a1.5 1.5 0 0 1-1.5 1.5h-7.5L7 18v-3.5H4A1.5 1.5 0 0 1 2.5 13V6A1.5 1.5 0 0 1 4 4.5z"
      fill="#fff" stroke="#111" strokeWidth="1.4" style={{ filter: "drop-shadow(0 0 1.5px #b20af5) drop-shadow(0 0 3px #e2b0ff)" }} />
  </svg>
);

function renderGlowBtns(ed: EditorCtx) {
  const { openMenu, setOpenMenu, selEl } = ed;
  const selTs = selEl && (selEl.type === "balloon" || selEl.type === "text") ? selEl.ts : null;
  const bal = selEl && selEl.type === "balloon" ? (selEl as BalloonEl) : null;
  const anchor = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    glowFlyPos = { left: Math.max(4, Math.min(r.left, window.innerWidth - 250)), top: r.bottom + 4 };
  };
  const open = (which: "glowfly" | "bubbleglowfly") => (e: React.MouseEvent<HTMLElement>) => {
    anchor(e.currentTarget);
    setOpenMenu(openMenu === which ? null : which);
  };
  const picker = (which: "glowfly" | "bubbleglowfly") => {
    const text = which === "glowfly";
    const cur = text ? (selTs?.glow ?? "none") : (bal?.glow ?? "none");
    const curW = text ? (selTs?.glowW ?? 1) : (bal?.glowW ?? 1);
    const setGlow = (k: string) => text
      ? ed.mutateText((x) => { x.ts.glow = k; })
      : ed.mutateBalloon((b) => { b.glow = k; });
    const setAmt = (v: number) => text
      ? ed.mutateText((x) => { x.ts.glowW = v; })
      : ed.mutateBalloon((b) => { b.glowW = v; });
    return (
      <>
        <div className="menuBackdrop" onPointerDown={() => setOpenMenu(null)} />
        <div className="tuckFly glowFly" style={{ left: glowFlyPos.left, top: glowFlyPos.top }}
          onPointerDown={(e) => e.stopPropagation()}>
          <div className="actionFlyHead">{text ? "Lettering glow" : "Bubble glow"}</div>
          <div className="glowAmts">
            {GLOW_AMOUNTS.map(([v, label]) => (
              <button key={v} className={"glowAmt" + (Math.abs(curW - v) < 0.01 ? " on" : "")}
                disabled={cur === "none"} onClick={() => setAmt(v)}>{label}</button>
            ))}
          </div>
          <div className="glowList">
            {GLOWS.map((g) => (
              <button key={g.k} className={"glowRow" + (cur === g.k ? " on" : "")}
                onClick={() => { setGlow(g.k); }}>
                <span className="glowSample" style={{ filter: g.ramp.length ? glowFilter(g.k, 22, 1) : undefined }}>
                  {text ? "Aa" : <span className="glowBubble" />}
                </span>
                <span>{g.label}</span>
              </button>
            ))}
          </div>
        </div>
      </>
    );
  };
  return (
    <span className="fbGroup fbGlow">
      <button className={"fbTog fbGlowBtn" + ((selTs?.glow ?? "none") !== "none" ? " on" : "")} disabled={!selTs}
        title="Glow around the lettering — click to pick one" onClick={open("glowfly")}>
        <GlowTIcon />
      </button>
      <button className={"fbTog fbGlowBtn" + ((bal?.glow ?? "none") !== "none" ? " on" : "")} disabled={!bal}
        title="Glow around the speech bubble itself — click to pick one (select a balloon)" onClick={open("bubbleglowfly")}>
        <GlowBubbleIcon />
      </button>
      {openMenu === "glowfly" && picker("glowfly")}
      {openMenu === "bubbleglowfly" && picker("bubbleglowfly")}
    </span>
  );
}

/* ---------------- Tuck Back button with tool flyout ---------------- */

/* press-and-hold timer + "the hold opened the flyout, swallow the click"
   flag — module level because renderToolbar is a plain function, not a
   component (one editor per page, so this is safe). The flyout renders
   position:FIXED at the button's screen spot: the toolbar scrolls
   (overflow-x auto), and an absolute flyout inside it was clipped
   invisible — the reported "picker never shows up". */
let tuckHold: ReturnType<typeof setTimeout> | null = null;
let tuckFlyJustOpened = false;
let tuckFlyPos = { left: 0, top: 0 };

const magnetSvg = (
  <svg viewBox="0 0 24 24" aria-hidden>
    <path d="M8 4 v7 a4 4 0 0 0 8 0 V4" fill="none" stroke="currentColor" strokeWidth={3.2} />
    <path d="M6.2 6.8 h3.6 M14.2 6.8 h3.6" stroke="currentColor" strokeWidth={1.8} />
  </svg>
);
const nibSvg = (
  <svg viewBox="0 0 24 24" aria-hidden>
    <path d="M12 2.5 L16 9 L13.4 18.5 L10.6 18.5 L8 9 Z" fill="none" stroke="currentColor" strokeWidth={1.8} />
    <line x1={12} y1={9} x2={12} y2={14} stroke="currentColor" strokeWidth={1.8} />
    <circle cx={12} cy={8.2} r={1.4} fill="currentColor" />
  </svg>
);

/* Tuck Back with a press-and-hold tool picker: a quick press starts the
   trace with the tool shown on the button; holding ~450ms (or right-
   clicking) opens the magnet/nib flyout to switch. The choice sticks. */
function renderTuckBtn(ed: EditorCtx) {
  const { openMenu, setOpenMenu } = ed;
  const pen = ed.tuckTool === "pen";
  /* NOT disabled without a selection: the picker must open regardless, and
     a bare click gets the "select the lettering to tuck first" status hint */
  const anchor = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    tuckFlyPos = {
      left: Math.max(4, Math.min(r.left, window.innerWidth - 190)),
      top: r.bottom + 4,
    };
  };
  const openFly = () => { tuckFlyJustOpened = true; setOpenMenu("tuckfly"); };
  const arm = (el: HTMLElement) => {
    anchor(el);
    if (tuckHold) clearTimeout(tuckHold);
    tuckHold = setTimeout(openFly, 450);
  };
  const disarm = () => { if (tuckHold) { clearTimeout(tuckHold); tuckHold = null; } };
  const pick = (t: "lasso" | "pen") => { tuckFlyJustOpened = false; ed.setTuckTool(t); setOpenMenu(null); ed.startTuck(t); };
  return (
    <span className="tuckWrap">
      <button className="toolBtn accent"
        title={`Tuck Back — ${pen ? "pen path" : "magnetic lasso"}. Outline the art that should come forward; it is cut out and placed in front, so the lettering it overlaps — SFX text, an SFX picture or stamp, a balloon, a caption — sits behind it. PRESS AND HOLD to switch between the magnetic lasso and the pen.`}
        onPointerDown={(e) => arm(e.currentTarget)}
        onPointerUp={disarm} onPointerLeave={disarm}
        onContextMenu={(e) => { e.preventDefault(); anchor(e.currentTarget); openFly(); }}
        onClick={() => {
          disarm();
          /* swallow only the click that ENDS the press-and-hold which just
             opened the flyout. The flag alone outlived a flyout closed by
             Escape or by another menu opening, and then ate the next plain
             click on the button — it looked dead until clicked twice. */
          const swallow = tuckFlyJustOpened && openMenu === "tuckfly";
          tuckFlyJustOpened = false;
          if (swallow) return;
          ed.startTuck();
        }}>
        <span className="tIcon tuckIco">{pen ? nibSvg : magnetSvg}</span>
        <span className="tLabel">Tuck Back ▾</span>
      </button>
      {openMenu === "tuckfly" && (
        <>
          {/* the flag exists to swallow the click that ENDS a press-and-hold;
              a right-click / long-press open produces no click, so clear it
              here or the next plain click on the button did nothing */}
          <div className="menuBackdrop" onPointerDown={() => { tuckFlyJustOpened = false; setOpenMenu(null); }} />
          <div className="tuckFly" style={{ left: tuckFlyPos.left, top: tuckFlyPos.top }}>
            <button className={!pen ? "on" : ""} onClick={() => pick("lasso")}
              title="Freehand trace that snaps to the art's edges — hold Alt while tracing for pure freehand">
              {magnetSvg}<span>Magnetic Lasso</span>
            </button>
            <button className={pen ? "on" : ""} onClick={() => pick("pen")}
              title="Click points around the art; click-and-drag curves any point; close on your first point">
              {nibSvg}<span>Pen Path</span>
            </button>
          </div>
        </>
      )}
    </span>
  );
}

export function renderFormatBar(ed: EditorCtx) {
  const {
    selEl, mutateSel, showStroke, setShowStroke, showFill, setShowFill, showTextColor, setShowTextColor, fileFontRef,
    setShowGradMaker, myGrads, commit,
  } = ed;
  const selTs = selEl && (selEl.type === "balloon" || selEl.type === "text") ? selEl.ts : null;
  /* B/I/U act on highlighted words while editing (shared op — same
     behavior from the Format menu and Ctrl+B/I/U). The buttons
     preventDefault on mousedown so clicking them doesn't blur the
     contentEditable and collapse the text selection. */
  const emphasis = (kind: "bold" | "italic" | "underline") => toggleSelEmphasis(ed, kind);
  return (
  <div className="formatBar">
    <span className="fbLabel">Stroke:</span>
    <NumField min={0} max={80} width={48} disabled={!selEl} title="Outline / border width"
      value={selEl?.type === "balloon" ? selEl.strokeW
        : selEl?.type === "panel" || selEl?.type === "image" ? selEl.borderW
        : selEl?.type === "text" ? selEl.ts.outlineW : 0}
      onCommit={(v) => mutateSel((x) => {
        if (x.type === "balloon") x.strokeW = v;
        else if (x.type === "panel" || x.type === "image") x.borderW = v;
        else if (x.type === "text") x.ts.outlineW = v;
      })} />
    <div style={{ position: "relative" }}>
      <button className="fillSwatch" title="Stroke / outline color"
        style={{
          background: selEl?.type === "balloon" ? selEl.stroke
            : selEl?.type === "panel" || selEl?.type === "image" ? selEl.borderC
            : selEl?.type === "text" ? selEl.ts.outlineC : "#111111",
        }}
        onClick={() => setShowStroke((s) => !s)} />
      {showStroke && (<>
        <div className="ctxBackdrop" style={{ zIndex: 149 }} onClick={() => setShowStroke(false)} />
        <div className="fillPop">
          <div className="fillPopHead">Stroke color</div>
          <div className="palGrid">
            {COLOR_PALETTE.flat().map((c, i) => (
              <button key={i} style={{ background: c }} title={c}
                onClick={() => applyQuickStroke(ed, c)} />
            ))}
          </div>
          <div className="palCustom">
            <ColorInput title="Custom stroke color — opens the color picker" value={ed.selEl && "stroke" in ed.selEl ? (ed.selEl as { stroke: string }).stroke : undefined}
              onInput={(e) => applyQuickStroke(ed, e.target.value, true)}
              onChange={(e) => applyQuickStroke(ed, e.target.value, "keep")}
              onCancel={ed.revertLive} />
            <span>Custom color… <small>any color, with picker and eyedropper</small></span>
          </div>
        </div>
      </>)}
    </div>
    <span className="fbLabel">Fill:</span>
    <div style={{ position: "relative" }}>
      <button className="fillSwatch" title="Fill with a color or gradient"
        style={(selEl?.type === "balloon" || selEl?.type === "panel")
          ? fillCss(selEl.fill)
          : (selEl?.type === "text" && selEl.ts.fillB)
            ? { background: `linear-gradient(180deg, ${selEl.ts.fillA}, ${selEl.ts.fillB})` }
            : { background: selEl?.type === "text" ? selEl.ts.fillA : "#ffffff" }}
        onClick={() => setShowFill((s) => !s)} />
      {showFill && (<>
        <div className="ctxBackdrop" style={{ zIndex: 149 }} onClick={() => setShowFill(false)} />
        <div className="fillPop">
          <div className="fillPopCols">
            <div>
              <div className="fillPopHead">Colors</div>
              <div className="palGrid">
                {COLOR_PALETTE.flat().map((c, i) => (
                  <button key={i} style={{ background: c }} title={c}
                    onClick={() => { applyQuickFill(ed, { solidColor: c }); }} />
                ))}
              </div>
              <div className="palCustom">
                <ColorInput title="Custom fill color — opens the color picker"
                  value={ed.selEl && "fill" in ed.selEl && ed.selEl.fill.kind === "solid" ? ed.selEl.fill.a : undefined}
                  onInput={(e) => applyQuickFill(ed, { solidColor: e.target.value }, true)}
                  onChange={(e) => applyQuickFill(ed, { solidColor: e.target.value }, "keep")}
                  onCancel={ed.revertLive} />
                <span>Custom color… <small>any color, with picker and eyedropper</small></span>
              </div>
            </div>
            <div>
              <div className="fillPopHead">Gradients</div>
              <div className="palGrid grads">
                {GRADIENT_PRESETS.map(([a, b], i) => (
                  <button key={i} style={{ background: `linear-gradient(180deg, ${a}, ${b})` }} title={`${a} → ${b}`}
                    onClick={() => { applyQuickFill(ed, { gradient: [a, b] }); }} />
                ))}
              </div>
              <div className="fillPopHead" style={{ marginTop: 8 }}>Multi-tier</div>
              <div className="palGrid grads">
                {MULTI_GRADIENTS.map((m) => (
                  <button key={m.name} title={m.name} style={{ background: gradCss(m.stops) }}
                    onClick={() => { applyQuickFill(ed, { stops: m.stops }); }} />
                ))}
              </div>
              {myGrads.length > 0 && (
                <>
                  <div className="fillPopHead" style={{ marginTop: 8 }}>Yours</div>
                  <div className="palGrid grads">
                    {myGrads.map((g) => (
                      <button key={g.name} title={g.name} style={{ background: gradCss(g.stops) }}
                        onClick={() => { applyQuickFill(ed, { stops: g.stops }); }} />
                    ))}
                  </div>
                </>
              )}
              <button className="gmOpen" onClick={() => { setShowFill(false); setShowGradMaker(true); }}>
                🎨 Make a gradient…
              </button>
            </div>
          </div>
          <div className="tips" style={{ margin: "6px 2px 0" }}>
            Applies to the selected balloon, panel or lettering — or the page background when nothing is selected.
          </div>
        </div>
      </>)}
    </div>
    <label className="fbCheck">
      <input type="checkbox" disabled={!selEl} checked={!!selEl?.shadow}
        onChange={(e) => mutateSel((x) => { x.shadow = e.target.checked; })} /> Shadow
    </label>
    <span className="tbSep" />
    <FontMenu value={selTs?.font || "comicneue"} disabled={!selTs}
      onImport={() => fileFontRef.current?.click()}
      onDeleteFont={(k) => deleteCustomFont(ed, k)}
      onPick={(k) => { void ed.ensureCustomFont(k); ed.mutateText((x) => {
        x.ts.font = k;
        const vars = FONTS[k]?.variants || ["regular"];
        if (!vars.includes(tsVariant(x.ts) as never)) { x.ts.bold = false; x.ts.italic = false; }
      }); }} />
    <SubtypeSelect ts={selTs}
      onSet={(bold, italic) => ed.mutateText((x) => { x.ts.bold = bold; x.ts.italic = italic; })} />
    <NumField min={8} max={800} width={56} disabled={!selTs} title="Font size"
      value={selTs?.size ?? DEFAULT_TEXT_SIZE}
      onCommit={(v) => ed.mutateText((x) => { x.ts.size = v; })} />
    <div style={{ position: "relative" }}>
      <button className="fillSwatch" title="Text color" disabled={!selTs}
        style={{ background: selTs?.fillA || "#111111", width: 28 }}
        onClick={() => setShowTextColor((s) => !s)} />
      {showTextColor && (<>
        <div className="ctxBackdrop" style={{ zIndex: 149 }} onClick={() => setShowTextColor(false)} />
        <div className="fillPop" style={{ width: 250 }}>
          <div className="fillPopHead">Text color</div>
          <div className="palGrid">
            {COLOR_PALETTE.flat().map((c, i) => (
              <button key={i} style={{ background: c }} title={c}
                onClick={() => {
                  ed.mutateText((x) => { x.ts.fillA = c; x.ts.fillB = null; });
                  setShowTextColor(false);
                }} />
            ))}
          </div>
          <div className="palCustom">
            <ColorInput title="Custom text color — opens the color picker" value={selTs?.fillA}
              onInput={(e) => ed.mutateText((x) => { x.ts.fillA = e.target.value; x.ts.fillB = null; }, false)}
              onChange={(e) => ed.mutateText((x) => { x.ts.fillA = e.target.value; x.ts.fillB = null; })}
              onCancel={ed.revertLive} />
            <span>Custom color… <small>any color, with picker and eyedropper</small></span>
          </div>
        </div>
      </>)}
    </div>
    <button className={"fbTog" + (selTs?.bold ? " on" : "")} disabled={!selTs}
      title="Bold — highlight words while editing to bold just those (Ctrl+B)"
      onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()}
      onClick={() => emphasis("bold")}><b>B</b></button>
    <button className={"fbTog" + (selTs?.italic ? " on" : "")} disabled={!selTs}
      title="Italic — highlight words while editing to italicise just those (Ctrl+I)"
      onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()}
      onClick={() => emphasis("italic")}><i>I</i></button>
    <button className={"fbTog" + (selTs?.underline ? " on" : "")} disabled={!selTs}
      title="Underline — highlight words while editing to underline just those (Ctrl+U)"
      onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()}
      onClick={() => emphasis("underline")}><u>U</u></button>
    {(["left", "center", "right", "justify"] as const).map((a) => (
      <button key={a} className={"fbTog" + (selTs?.align === a ? " on" : "")} disabled={!selTs}
        title={a[0].toUpperCase() + a.slice(1)}
        onClick={() => ed.mutateText((x) => { x.ts.align = a; })}>
        {a === "left" ? "⯇" : a === "center" ? "≡" : a === "right" ? "⯈" : "☰"}
      </button>
    ))}
    <span className="fbSep" />
    <span className="fbLead" title="Line spacing (leading)">
      <span className="fbLeadIcon" aria-hidden>≣</span>
      <select className="fbLeadSel" disabled={!selTs}
        value={String(selTs?.lineHeight ?? 1.05)}
        onChange={(e) => ed.mutateText((x) => { x.ts.lineHeight = parseFloat(e.target.value); })}>
        <option value="0.9">0.9×</option>
        <option value="1">1.0×</option>
        <option value="1.1">1.1×</option>
        <option value="1.25">1.25×</option>
        <option value="1.4">1.4×</option>
        <option value="1.6">1.6×</option>
        <option value="1.8">1.8×</option>
        <option value="2">2.0×</option>
      </select>
    </span>
    <span className="fbLead" title="Letter spacing (tracking)">
      <span className="fbLeadIcon" aria-hidden>A↔A</span>
      <select className="fbLeadSel" disabled={!selTs}
        value={String(selTs?.tracking ?? 0)}
        onChange={(e) => ed.mutateText((x) => { x.ts.tracking = parseFloat(e.target.value); })}>
        <option value="-2">Tight −2</option>
        <option value="-1">−1</option>
        <option value="0">Normal</option>
        <option value="1">+1</option>
        <option value="2">+2</option>
        <option value="4">Wide +4</option>
        <option value="6">+6</option>
        <option value="10">+10</option>
      </select>
    </span>

    {/* stretch: the SFX top/bottom handles set this too — taller or squatter
        letterforms at the same type size and length; the box follows */}
    {ed.selEl?.type === "text" && (
      <span className="fbLead" title="Stretch the letters taller or squatter (the top/bottom handles do this too)">
        <span className="fbLeadIcon" aria-hidden>A↕</span>
        <select className="fbLeadSel"
          value={String(Math.round(textStretch(selTs ?? {}) * 100))}
          onChange={(e) => {
            const n = parseInt(e.target.value, 10) / 100;
            ed.mutateText((x) => {
              if (x.type !== "text") return;
              const o = textStretch(x.ts), cy = x.y + x.h / 2;
              x.h = Math.max(20, Math.round(x.h / o * n));
              x.y = Math.round(cy - x.h / 2);
              if (Math.abs(n - 1) < 0.01) delete x.ts.stretch; else x.ts.stretch = n;
            });
          }}>
          {[50, 75, 100, 125, 150, 200, 250, 300].includes(Math.round(textStretch(selTs ?? {}) * 100)) ? null
            : <option value={String(Math.round(textStretch(selTs ?? {}) * 100))}>{Math.round(textStretch(selTs ?? {}) * 100)}%</option>}
          <option value="50">Squat 50%</option>
          <option value="75">75%</option>
          <option value="100">Normal</option>
          <option value="125">125%</option>
          <option value="150">Tall 150%</option>
          <option value="200">200%</option>
          <option value="250">250%</option>
          <option value="300">300%</option>
        </select>
      </span>
    )}

    {/* brushes: dry-media texture masked over the lettering */}
    <span className="fbGroup fbBrush">
      <span className="fbLeadIcon" aria-hidden>🖌</span>
      <select className="fbBrushSel" disabled={!selTs}
        title={BRUSHES.find((b) => b.k === (selTs?.brush ?? "none"))?.hint || "Brush texture"}
        value={selTs?.brush ?? "none"}
        onChange={(e) => ed.mutateText((x) => { x.ts.brush = e.target.value; })}>
        {BRUSHES.map((b) => <option key={b.k} value={b.k} title={b.hint}>{b.label}</option>)}
      </select>
    </span>

    {/* glow: a colored halo thrown off the lettering */}
    {/* glows: a click opens the picker — one for the lettering, one for the
        bubble's own shape */}
    {renderGlowBtns(ed)}

    {/* opacity: drop the letters see-through to line up a Tuck Back cutout
        over the artwork, then snap back to full with the % button */}
    <span className="fbGroup fbOpacity"
      title="Opacity — lower it to see the art through the letters while lining up Tuck Back, then click the % to snap back to full">
      <span className="fbLeadIcon" aria-hidden>◐</span>
      <Slider min={10} max={100} disabled={!selEl}
        value={Math.round((selEl?.opacity ?? 1) * 100)}
        onChange={(e) => mutateSel((x) => { x.opacity = (+e.target.value) / 100; }, false)} onCommit={() => commit()} />
      <button className="fbOpacityVal" disabled={!selEl}
        title="Back to fully opaque"
        onClick={() => { if ((selEl?.opacity ?? 1) < 1) mutateSel((x) => { x.opacity = 1; }); }}>
        {Math.round((selEl?.opacity ?? 1) * 100)}%
      </button>
    </span>
  </div>
  );
}
