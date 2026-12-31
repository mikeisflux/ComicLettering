/* Balloon tray (bottom bar), context menu and modal dialogs.
   Plain exported render functions taking the EditorCtx bag. */
import { clamp, makeText } from "@/lib/model";
import { STORE_LINKS } from "@/lib/storeLinks";
import { spawnAt } from "./viewSpot";
import { LETTER_STYLES, applyLetterStyle } from "@/lib/presets";
import { STAMPS, StyledWord, WORD_STAMPS, letterTs } from "./textHelpers";
import { describeScript, parseScript } from "@/lib/scriptParse";
import { TrayBtn } from "./chrome";
import { EditorCtx } from "./ctx";
import {
  addAttachedBubble, addFromTray, alignSel, copySel, cutSel, deleteSel,
  doFindReplace, duplicateSel, importScript, insertCustomStamp, insertSfxStamp,
  fitToArtwork, fitToPage, pasteClip, removeCustomStamp, reorder, resizeToActual,
  resolveTailAsk, runExport, saveStyleFromSelection, setLocked, toggleTail } from "./ops";
import { readScriptFile } from "./scriptImport";
import { updateScript } from "./scriptUpdate";
import { detectPanelsFromArt } from "./panelOps";
import { SFX_STAMPS } from "@/lib/sfxStamps";
import type { TuckMode } from "./tuck";


/* The Stamps picker. It hangs off the tray's Stamps button — and floats on
   its own when the tray is hidden, because Insert → Stamps… still opens it
   (it used to be rendered inside the tray: with the tray hidden the menu
   entry did nothing at all). */
function stampPopup(ed: EditorCtx, floating: boolean) {
  const { setStampOpen, pendingLockRef, commit, setSelId, customStamps, fileStampRef, stampQuery, setStampQuery } = ed;
  const page = ed.page!;
  const q = stampQuery.trim().toLowerCase();
  const sfxMatches = q ? SFX_STAMPS.filter((st) => st.l.toLowerCase().includes(q)) : SFX_STAMPS;
  return (<>
        <div className="ctxBackdrop" style={{ zIndex: 119 }} onClick={() => setStampOpen(false)} />
        <div className={floating ? "stampPop floating" : "stampPop"}>
          <div className="stampWords">
            {WORD_STAMPS.map(([word, styleName, tilt]) => {
              const st = LETTER_STYLES.find((s) => s.name === styleName) || LETTER_STYLES[0];
              return (
                <button key={word} title={word} onClick={() => {
                  const p = page!;
                  const w = Math.round(p.w * 0.34), h = Math.round(p.w * 0.14);
                  const at = spawnAt(ed, w, h);
                  const el = makeText(at.x, at.y, w, h, true);
                  el.text = word;
                  el.rot = tilt;
                  el.ts = applyLetterStyle({ ...el.ts, size: Math.round(p.w * 0.075) }, st);
                  el.ts.outlineW = Math.round(el.ts.size * st.outlineF);
                  p.els.push(el);
                  pendingLockRef.current.add(el.id);
                  commit();
                  setSelId(el.id);
                  setStampOpen(false);
                }}>
                  <StyledWord ts={letterTs(st, 15)} style={{ transform: `rotate(${tilt}deg)`, display: "inline-block" }}>{word}</StyledWord>
                </button>
              );
            })}
          </div>
          <div className="stampSearch">
            <input value={stampQuery} placeholder={`Search ${SFX_STAMPS.length} sound effects…`}
              onChange={(e) => setStampQuery(e.target.value)} />
            {stampQuery && <button onClick={() => setStampQuery("")} title="Clear">✕</button>}
          </div>
          <div className="stampSfx">
            {sfxMatches.length === 0 && <p className="stampNone">No sound effect matches “{stampQuery}”.</p>}
            {sfxMatches.map((st) => (
              <button key={st.s} title={st.l} className="sfxStamp"
                onClick={() => insertSfxStamp(ed, st.s, st.l)}>
                <img src={`/stamps/${st.s}.png`} alt={st.l} loading="lazy" />
              </button>
            ))}
          </div>
          <div className="stampCustom">
            {customStamps.map((s) => (
              <span key={s.id} className="stampThumb">
                <button style={{ backgroundImage: `url(${s.url})` }} title="Place stamp"
                  onClick={() => insertCustomStamp(ed, s.url)} />
                <i className="stampDel" role="button" tabIndex={0} aria-label="Remove this stamp from your library" title="Remove from library"
                  onClick={() => removeCustomStamp(ed, s.id)}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); removeCustomStamp(ed, s.id); } }}>✕</i>
              </span>
            ))}
            <button className="stampImport" onClick={() => fileStampRef.current?.click()}>＋ Import stamps…</button>
          </div>
          <div className="stampEmoji">
            {STAMPS.map((s) => (
              <button key={s} onClick={() => {
                const p = page!;
                const size = Math.round(p.w * 0.16);
                const at = spawnAt(ed, size, size);
                const el = makeText(at.x, at.y, size, size, true);
                el.text = s;
                el.ts = { ...el.ts, size: Math.round(size * 0.7), outlineW: 0, shadow: false, caps: false };
                p.els.push(el);
                pendingLockRef.current.add(el.id);
                commit();
                setSelId(el.id);
                setStampOpen(false);
              }}>{s}</button>
            ))}
          </div>
        </div>
  </>);
}

export function renderTray(ed: EditorCtx) {
  const { drawMode, setDrawMode, setStatus, stampOpen, setStampOpen, status } = ed;
  if (ed.winHide.tray) {
    /* Tray hidden: the status line stays — it carries every tool's hints
       and every "nothing happened because…" message — as a slim strip
       that is only there while there is something to say. */
    return (<>
      {status && <footer className="tray trayMin"><div className="statusbar">{status}</div></footer>}
      {stampOpen && stampPopup(ed, true)}
    </>);
  }
  return (
  <footer className="tray">
    <TrayBtn onClick={() => addFromTray(ed, "text")} label="Text">
      <svg viewBox="0 0 40 30"><rect x="4" y="6" width="32" height="18" fill="#fff" stroke="#333" strokeWidth="1.5" /><text x="20" y="19" textAnchor="middle" fontSize="9" fill="#333">ABCDE…</text></svg>
    </TrayBtn>
    <TrayBtn onClick={() => addFromTray(ed, "sfx")} label="Lettering">
      <svg viewBox="0 0 40 30"><text x="20" y="22" textAnchor="middle" fontSize="15" fontFamily="Impact, sans-serif" fill="#fc3" stroke="#222" strokeWidth="1.2" transform="rotate(-6 20 15)">POW!</text></svg>
    </TrayBtn>
    <span className="traySep" />
    <TrayBtn onClick={() => addFromTray(ed, "speech")} label="Speech">
      <svg viewBox="0 0 40 30"><ellipse cx="20" cy="12" rx="16" ry="10" fill="#fff" stroke="#222" strokeWidth="2" /><path d="M14 20 L10 28 L21 21 Z" fill="#fff" stroke="#222" strokeWidth="2" /></svg>
    </TrayBtn>
    <TrayBtn onClick={() => addFromTray(ed, "rough")} label="Rough">
      <svg viewBox="0 0 40 30"><path d="M6 12 Q5 7 10 5 Q14 2 20 3 Q27 2 31 5 Q36 8 35 12 Q36 17 31 19 Q26 22 20 21 Q13 22 9 19 Q4 17 6 12 Z" fill="#fff" stroke="#222" strokeWidth="1.8" /><path d="M14 20 L10 28 L21 21 Z" fill="#fff" stroke="#222" strokeWidth="1.8" /></svg>
    </TrayBtn>
    <TrayBtn onClick={() => addFromTray(ed, "buzz")} label="Buzz">
      <svg viewBox="0 0 40 30"><path d="M20 2 L23 5 L28 3 L29 7 L35 8 L33 12 L37 15 L32 17 L33 21 L27 20 L24 24 L20 21 L16 24 L13 20 L7 21 L8 17 L3 15 L7 12 L5 8 L11 7 L12 3 L17 5 Z" fill="#fff" stroke="#222" strokeWidth="1.6" /></svg>
    </TrayBtn>
    <TrayBtn onClick={() => addFromTray(ed, "double")} label="Radio">
      <svg viewBox="0 0 40 30"><ellipse cx="20" cy="13" rx="16" ry="10" fill="#fff" stroke="#222" strokeWidth="1.8" /><ellipse cx="20" cy="13" rx="13" ry="7.6" fill="none" stroke="#222" strokeWidth="1.4" /></svg>
    </TrayBtn>
    <TrayBtn onClick={() => addFromTray(ed, "thought")} label="Thought">
      <svg viewBox="0 0 40 30"><ellipse cx="20" cy="11" rx="15" ry="9" fill="#fff" stroke="#222" strokeWidth="2" /><circle cx="12" cy="23" r="3" fill="#fff" stroke="#222" strokeWidth="2" /><circle cx="8" cy="28" r="1.7" fill="#fff" stroke="#222" strokeWidth="1.5" /></svg>
    </TrayBtn>
    <TrayBtn onClick={() => addFromTray(ed, "shout")} label="Shout">
      <svg viewBox="0 0 40 30"><path d="M36.2 10.5 L30.5 14.1 L36.1 17.9 L28.4 18.5 L29.8 23.8 L23.1 21.1 L19.8 26.0 L16.6 21.0 L9.8 23.6 L11.4 18.3 L3.8 17.5 L9.5 13.9 L3.9 10.1 L11.6 9.5 L10.2 4.2 L16.9 6.9 L20.2 2.0 L23.4 7.0 L30.2 4.4 L28.6 9.7 Z" fill="#fff" stroke="#222" strokeWidth="1.6" strokeLinejoin="miter" /></svg>
    </TrayBtn>
    <TrayBtn onClick={() => addFromTray(ed, "burst2")} label="Exclaim 2">
      <svg viewBox="0 0 40 30"><path d="M36.9 15.2 L31.0 16.6 L34.5 20.3 L28.3 19.7 L29.2 24.1 L24.0 21.7 L22.1 25.9 L18.8 22.1 L14.6 25.4 L14.0 21.0 L8.1 22.6 L10.3 18.4 L4.0 18.1 L8.5 15.0 L3.1 12.8 L9.0 11.4 L5.5 7.7 L11.7 8.3 L10.8 3.9 L16.0 6.3 L17.9 2.1 L21.2 5.9 L25.4 2.6 L26.0 7.0 L31.9 5.4 L29.7 9.6 L36.0 9.9 L31.5 13.0 Z" fill="#fff" stroke="#222" strokeWidth="1.4" strokeLinejoin="miter" /></svg>
    </TrayBtn>
    <TrayBtn onClick={() => addFromTray(ed, "whisper")} label="Whisper">
      <svg viewBox="0 0 40 30"><ellipse cx="20" cy="12" rx="16" ry="10" fill="#fff" stroke="#222" strokeWidth="2" strokeDasharray="4 3" /><path d="M14 20 L10 28 L21 21 Z" fill="#fff" stroke="#222" strokeWidth="2" strokeDasharray="3 3" /></svg>
    </TrayBtn>
    <TrayBtn onClick={() => addFromTray(ed, "square")} label="Square">
      <svg viewBox="0 0 40 30"><rect x="4" y="3" width="32" height="18" fill="#fff" stroke="#222" strokeWidth="2" /><path d="M14 21 L10 28 L21 21 Z" fill="#fff" stroke="#222" strokeWidth="2" /></svg>
    </TrayBtn>
    <TrayBtn onClick={() => addFromTray(ed, "tv")} label="TV">
      <svg viewBox="0 0 40 30"><rect x="4" y="3" width="32" height="17" rx="3" fill="#fff" stroke="#222" strokeWidth="2" /><path d="M15 20 L12 23 L16 24 L11 29 L20 22 L16 22 Z" fill="#fff" stroke="#222" strokeWidth="1.5" /></svg>
    </TrayBtn>
    <TrayBtn onClick={() => addFromTray(ed, "extend")} label="Pill">
      <svg viewBox="0 0 40 30"><rect x="4" y="5" width="32" height="15" rx="7.5" fill="#fff" stroke="#222" strokeWidth="2" /><path d="M14 19 L10 28 L20 20 Z" fill="#fff" stroke="#222" strokeWidth="2" /></svg>
    </TrayBtn>
    <TrayBtn onClick={() => addFromTray(ed, "caption")} label="Caption">
      <svg viewBox="0 0 40 30"><rect x="4" y="7" width="32" height="16" fill="#ffef9e" stroke="#222" strokeWidth="2" /><line x1="8" y1="12" x2="32" y2="12" stroke="#999" strokeWidth="2" /><line x1="8" y1="17" x2="26" y2="17" stroke="#999" strokeWidth="2" /></svg>
    </TrayBtn>
    <TrayBtn onClick={() => addFromTray(ed, "rounded")} label="Rounded">
      <svg viewBox="0 0 40 30"><rect x="4" y="6" width="32" height="18" rx="6" fill="#fff" stroke="#222" strokeWidth="2" /></svg>
    </TrayBtn>
    <TrayBtn onClick={() => addFromTray(ed, "cosmic")} label="Dotted">
      <svg viewBox="0 0 40 30">
        <ellipse cx="20" cy="15" rx="13" ry="9" fill="#fff" />
        {[0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330].map((a, i) => (
          <circle key={a} cx={20 + 15 * Math.cos((a * Math.PI) / 180)} cy={15 + 11 * Math.sin((a * Math.PI) / 180)} r={i % 3 === 0 ? 2 : 1.3} fill="#222" />
        ))}
      </svg>
    </TrayBtn>
    <TrayBtn onClick={() => addFromTray(ed, "sketch")} label="Sketchy">
      <svg viewBox="0 0 40 30">
        <ellipse cx="20" cy="13" rx="14" ry="9" fill="#fff" stroke="#222" strokeWidth="1.2" />
        <ellipse cx="20.6" cy="13.5" rx="13.6" ry="8.6" fill="none" stroke="#222" strokeWidth="1" />
        <path d="M15 21 L11 28 L21 22 Z" fill="#fff" stroke="#222" strokeWidth="1.2" />
      </svg>
    </TrayBtn>
    <TrayBtn onClick={() => addFromTray(ed, "emitter")} label="Emitter">
      <svg viewBox="0 0 40 30">
        <ellipse cx="20" cy="15" rx="9" ry="6" fill="#fff" stroke="#222" strokeWidth="1.6" strokeDasharray="5 3" />
        <ellipse cx="20" cy="15" rx="14" ry="10" fill="none" stroke="#222" strokeWidth="1.6" strokeDasharray="6 4" />
      </svg>
    </TrayBtn>
    <TrayBtn active={drawMode} label="Draw" onClick={() => {
      setDrawMode((d) => !d);
      if (!drawMode) setStatus("Draw mode: drag on the page to sketch your own balloon outline in one stroke. Esc cancels.");
    }}>
      <svg viewBox="0 0 40 30"><path d="M7 20 Q4 11 13 7 Q24 3 33 9 Q39 14 31 20 Q24 25 14 23 L7 27 Z" fill="#fff" stroke="#222" strokeWidth="2" strokeDasharray="3 2" /></svg>
    </TrayBtn>
    <TrayBtn onClick={() => addAttachedBubble(ed)} label="Add Bubble">
      <svg viewBox="0 0 40 30">
        <ellipse cx="23" cy="12" rx="13" ry="8.5" fill="#fff" stroke="#222" strokeWidth="2" />
        <path d="M16 18 L11 25 L20 19 Z" fill="#fff" stroke="#222" strokeWidth="1.5" />
        <path d="M7 21 v8 M3 25 h8" stroke="#222" strokeWidth="2.5" fill="none" />
      </svg>
    </TrayBtn>
    <span className="traySep" />
    <div style={{ position: "relative" }}>
      <TrayBtn onClick={() => setStampOpen((s) => !s)} label="Stamps">
        <svg viewBox="0 0 40 30"><text x="20" y="23" textAnchor="middle" fontSize="20">💥</text></svg>
      </TrayBtn>
      {stampOpen && stampPopup(ed, false)}
    </div>
    <TrayBtn onClick={() => addFromTray(ed, "panel")} label="Panel">
      <svg viewBox="0 0 40 30"><rect x="3" y="3" width="34" height="24" fill="#fff" stroke="#222" strokeWidth="3" /></svg>
    </TrayBtn>
    <TrayBtn onClick={() => addFromTray(ed, "image")} label="Image">
      <svg viewBox="0 0 40 30"><rect x="3" y="3" width="34" height="24" fill="#cde" /><circle cx="13" cy="11" r="4" fill="#fc3" /><path d="M6 25 L17 14 L24 21 L30 16 L36 25 Z" fill="#4a7" /></svg>
    </TrayBtn>
    <div className="tbSpacer" />
    <div className="statusbar">{status}</div>
  </footer>
  );
}

/* context menu */
export function renderContextMenu(ed: EditorCtx) {
  const { ctxMenu, setCtxMenu, commit, pendingLockRef, setUserZoomed, setStatus,
    setZoom, clipboardRef, setEditingId, panelImageTarget, filePanelImageRef } = ed;
  const page = ed.page!;
  if (!ctxMenu) return null;
    const el = page.els.find((e) => e.id === ctxMenu.id);
    if (!el) return null;
    const close = () => setCtxMenu(null);
    const many = ed.selIds.length > 1;
    return (
      <>
        <div className="ctxBackdrop" onClick={close} onContextMenu={(e) => { e.preventDefault(); close(); }} />
        {/* Anchored at the cursor and never taller than the room it has. Low
            on the screen it opens upward instead, and if even that is not
            enough it scrolls — so no item is ever stranded off-screen. */}
        <div className="ctxMenu" style={(() => {
          const M = 8;
          const left = Math.max(M, Math.min(ctxMenu.x, window.innerWidth - 190));
          const below = window.innerHeight - ctxMenu.y - M;
          const above = ctxMenu.y - M;
          return above > below
            ? { left, bottom: window.innerHeight - ctxMenu.y, maxHeight: above }
            : { left, top: Math.max(M, ctxMenu.y), maxHeight: below };
        })()}>
          {(el.type === "balloon" || el.type === "text") && (
            <>
              <button onClick={() => { saveStyleFromSelection(ed); close(); }}>Save Style</button>
              <div className="ctxSep" />
            </>
          )}
          {el.type === "image" && !el.cut && (
            /* stamps follow the LETTERING rules at the bleed line (clip at
               the trim, carry across the spine); artwork may fill the bleed.
               Stamps placed before the flag existed default to artwork —
               this is where they get flipped. */
            <>
              <button onClick={() => {
                el.stamp = !el.stamp;
                commit();
                setStatus(el.stamp
                  ? "Now a STAMP — it clips at the bleed line like lettering."
                  : "Now ARTWORK — it may fill the bleed.");
                close();
              }}>{el.stamp ? "✓ Clip At Bleed (Stamp)" : "Clip At Bleed (Stamp)"}</button>
              {!el.stamp && (
                <button onClick={() => { detectPanelsFromArt(ed, el.id); close(); }}>Detect Panels From Art</button>
              )}
              <div className="ctxSep" />
            </>
          )}
          {/* the pan/zoom crop control lives in the Inspector — surface it
              here too: users hunting "how do I move the picture inside the
              panel" look in the right-click menu first (a reported gap) */}
          {(el.type === "panel" || el.type === "image") && el.img && (
            <>
              <button onClick={() => {
                ed.showTab("inspector");
                setStatus("Picture in frame: slide Across / Down / Zoom in the Inspector — or hold Alt and drag the frame to move the picture by hand.");
                close();
              }}>Position Picture In Frame…</button>
              <div className="ctxSep" />
            </>
          )}
          <button disabled={el.locked} onClick={() => { reorder(ed, 1); close(); }}>Bring Forward</button>
          <button disabled={el.locked} onClick={() => { reorder(ed, 1e9); close(); }}>Bring To Front</button>
          <button disabled={el.locked} onClick={() => { reorder(ed, -1); close(); }}>Send Backward</button>
          <button disabled={el.locked} onClick={() => { reorder(ed, -1e9); close(); }}>Send To Back</button>
          <div className="ctxSep" />
          <button onClick={() => { setUserZoomed(true); setZoom((z) => clamp(z * 1.2, 0.05, 4)); close(); }}>Zoom In</button>
          <button onClick={() => { setUserZoomed(true); setZoom((z) => clamp(z / 1.2, 0.05, 4)); close(); }}>Zoom Out</button>
          <div className="ctxSep" />
          {/* act on the whole selection, so "select all then lock" is one go.
              Only the action that APPLIES is offered — an all-locked selection
              gets just Unlock (and vice versa); offering both invited a
              misclick that read as "unlock didn't work". A mixed selection
              keeps both. */}
          {(() => {
            const sel = page.els.filter((x) => ed.selIds.includes(x.id));
            const anyLocked = sel.some((x) => x.locked);
            const allLocked = sel.length > 0 && sel.every((x) => x.locked);
            return (
              <>
                {!allLocked && (
                  <button onClick={() => {
                    setLocked(ed, true);
                    setStatus(many ? `Locked ${ed.selIds.length} items.` : "Locked.");
                    close();
                  }}>{many ? `Lock ${ed.selIds.length} Items` : "Lock"}</button>
                )}
                {anyLocked && (
                  <button onClick={() => {
                    setLocked(ed, false);
                    setStatus(many ? `Unlocked ${ed.selIds.length} items.` : "Unlocked.");
                    close();
                  }}>{many ? `Unlock ${ed.selIds.length} Items` : "Unlock"}</button>
                )}
              </>
            );
          })()}
          <div className="ctxSep" />
          {/* while a balloon is being typed in, right-click shows the
              browser's own menu instead (see renderEls onContextMenu) —
              these act on the object */}
          <button disabled={el.locked} onClick={() => { cutSel(ed); close(); }}>Cut</button>
          <button onClick={() => { copySel(ed); close(); }}>Copy</button>
          <button disabled={!clipboardRef.current} onClick={() => { pasteClip(ed); close(); }}>Paste</button>
          <button onClick={() => { duplicateSel(ed); close(); }}>Duplicate</button>
          <button disabled={el.locked} className="danger" onClick={() => { deleteSel(ed); close(); }}>Delete</button>
          {(el.type === "balloon" || el.type === "text") && (
            <>
              <div className="ctxSep" />
              <button disabled={el.locked} onClick={() => { setEditingId(el.id); close(); }}>Edit Text</button>
              {el.type === "balloon" && el.attachTo && (
                <button disabled={el.locked} onClick={() => { el.attachTo = null; commit(); close(); }}>Detach Balloon</button>
              )}
              {/* a joined bubble's tail IS the connector band — nothing to hide */}
              {el.type === "balloon" && !el.attachTo && (
                <button disabled={el.locked} onClick={() => { toggleTail(ed, el); close(); }}>{el.tail ? "Hide Tail" : "Show Tail"}</button>
              )}
            </>
          )}
          {(el.type === "panel" || el.type === "image") && (
            <>
              <div className="ctxSep" />
              <button disabled={el.locked} onClick={() => { panelImageTarget.current = el.id; filePanelImageRef.current?.click(); close(); }}>
                {el.img ? "Replace Image…" : "Set Image…"}
              </button>
              {el.img && <button disabled={el.locked} onClick={() => { fitToPage(ed, true); close(); }}>Fill Page (full bleed)</button>}
              {el.img && <button disabled={el.locked} onClick={() => { fitToPage(ed, false); close(); }}>Fit Inside Page</button>}
              {el.img && <button disabled={el.locked} onClick={() => { fitToArtwork(ed); close(); }}>Fit Frame to Artwork (un-crop)</button>}
              {el.img && <button disabled={el.locked} onClick={() => { resizeToActual(ed); close(); }}>Resize Image to Actual Size</button>}
            </>
          )}
          {/* Align lives at the BOTTOM. It is a submenu, so sitting in the
              middle it opened under the cursor on the way past and covered
              whatever you were actually reaching for. */}
          <div className="ctxSep" />
          <div className="ctxSub">
            {/* hover opens it with a mouse; a tap toggles it (touch has no hover) */}
            <button disabled={el.locked} className="ctxSubHead"
              onClick={(e) => e.currentTarget.parentElement?.classList.toggle("open")}>Align Object ▸</button>
            <div className="ctxSubMenu">
              <button disabled={el.locked} onClick={() => { alignSel(ed, "left"); close(); }}>Left</button>
              <button disabled={el.locked} onClick={() => { alignSel(ed, "hcenter"); close(); }}>Center</button>
              <button disabled={el.locked} onClick={() => { alignSel(ed, "right"); close(); }}>Right</button>
              <button disabled={el.locked} onClick={() => { alignSel(ed, "top"); close(); }}>Top</button>
              <button disabled={el.locked} onClick={() => { alignSel(ed, "vcenter"); close(); }}>Middle</button>
              <button disabled={el.locked} onClick={() => { alignSel(ed, "bottom"); close(); }}>Bottom</button>
            </div>
          </div>
        </div>
      </>
    );
}

/* tail chooser for a freshly sketched balloon */
export function renderTailAsk(ed: EditorCtx) {
  const { tailAsk } = ed;
  if (!tailAsk) return null;
  return (
    <div className="setupOverlay" onPointerDown={(e) => { if (e.target === e.currentTarget) resolveTailAsk(ed, "none"); }}>
      <div className="setupDlg" style={{ width: 330 }}>
        <div className="setupTitle">Add a tail?</div>
        <div className="setupBody" style={{ flexDirection: "column", gap: 8 }}>
          <div className="tailChoices">
            <button onClick={() => resolveTailAsk(ed, "speech")}>
              <svg viewBox="0 0 48 40"><ellipse cx="24" cy="15" rx="20" ry="12" fill="#fff" stroke="#222" strokeWidth="2" /><path d="M18 25 L13 37 L26 26 Z" fill="#fff" stroke="#222" strokeWidth="2" /></svg>
              Speech tail
            </button>
            <button onClick={() => resolveTailAsk(ed, "thought")}>
              <svg viewBox="0 0 48 40"><ellipse cx="24" cy="14" rx="20" ry="11" fill="#fff" stroke="#222" strokeWidth="2" /><circle cx="16" cy="30" r="4" fill="#fff" stroke="#222" strokeWidth="2" /><circle cx="10" cy="37" r="2.5" fill="#fff" stroke="#222" strokeWidth="2" /></svg>
              Thought bubbles
            </button>
            <button onClick={() => resolveTailAsk(ed, "none")}>
              <svg viewBox="0 0 48 40"><ellipse cx="24" cy="20" rx="20" ry="13" fill="#fff" stroke="#222" strokeWidth="2" /></svg>
              No tail
            </button>
          </div>
          <div style={{ fontSize: 12, color: "#667" }}>You can aim the tail afterwards by dragging the orange dot.</div>
        </div>
      </div>
    </div>
  );
}

/* The studio's own prompt() — see askText.ts for why the browser's is not
   used. Uncontrolled input: Enter/OK resolve with the text, Escape (via
   closeTopDialog), Cancel and the backdrop resolve with null. */
export function renderTextAsk(ed: EditorCtx) {
  const { textAsk, setTextAsk } = ed;
  if (!textAsk) return null;
  const done = (v: string | null) => { setTextAsk(null); textAsk.resolve(v); };
  return (
    <div className="setupOverlay" onPointerDown={(e) => { if (e.target === e.currentTarget) done(null); }}>
      <form className="setupDlg" style={{ width: 360 }} onSubmit={(e) => {
        e.preventDefault();
        done(String(new FormData(e.currentTarget).get("v") ?? ""));
      }}>
        <div className="setupTitle">{textAsk.title}</div>
        <div className="setupBody" style={{ flexDirection: "column", gap: 8 }}>
          <input name="v" defaultValue={textAsk.value} placeholder={textAsk.placeholder}
            autoFocus autoComplete="off" spellCheck={false}
            onFocus={(e) => e.currentTarget.select()}
            style={{ width: "100%", fontSize: 16, padding: "8px 10px", boxSizing: "border-box" }} />
        </div>
        <div className="setupFoot">
          <button type="button" className="okBtn" onClick={() => done(null)}>Cancel</button>
          <button type="submit" className="okBtn primary">{textAsk.ok || "OK"}</button>
        </div>
      </form>
    </div>
  );
}

/* Install-as-app instructions — shown when the browser gives us no native
   install prompt to fire (Firefox, Safari, or Chromium withholding it).
   The steps match the browser actually being used; every path ends with a
   real installed app where the platform supports one. */
export function renderInstallHelp(ed: EditorCtx) {
  if (!ed.showInstallHelp) return null;
  const close = () => ed.setShowInstallHelp(false);
  const ua = navigator.userAgent;
  const isEdge = /Edg\//.test(ua);
  const isOpera = /OPR\//.test(ua);
  const isFirefox = /Firefox\//.test(ua) && !/Seamonkey/.test(ua);
  const isSafari = /Safari\//.test(ua) && !/Chrome|Chromium|Edg\/|OPR\//.test(ua);
  const browser = isEdge ? "Edge" : isOpera ? "Opera" : isFirefox ? "Firefox" : isSafari ? "Safari" : "Chrome";
  const steps: string[] =
    isEdge ? [
      "Look at the RIGHT end of the address bar for the install icon (a little screen with a ↓ arrow) and click it — then click Install.",
      "No icon? Open the ⋯ menu → Apps → “Install LetterMyComic”.",
      "Edge adds LetterMyComic to your Start menu and taskbar; .lmc project files open straight into it.",
    ] : isFirefox ? [
      "Firefox doesn't support installing web apps on desktop — so we made a Firefox add-on instead.",
      "Click “Get the Firefox Add-on” below: it adds a LetterMyComic button to your toolbar that opens the studio in its own app window (no tabs, no address bar). Clicking it again focuses your studio window.",
      "Prefer a full desktop install — Start-menu icon and .lmc files opening straight into the studio? Chrome or Edge installs do that; your account and cloud library are the same everywhere.",
    ] : isSafari ? [
      "In Safari's menu bar choose File → “Add to Dock…” and confirm.",
      "LetterMyComic then lives in your Dock and opens in its own window like any Mac app.",
    ] : isOpera ? [
      "Look at the right end of the address bar for the install icon and click it, then confirm.",
      "No icon? Open the Opera menu and pick “Install LetterMyComic…”.",
    ] : [
      "Look at the RIGHT end of the address bar for the install icon (a little screen with a ↓ arrow) and click it — then click Install.",
      "No icon? Open the ⋮ menu → “Cast, save and share” → “Install page as app…” (older Chrome: just “Install LetterMyComic”).",
      "Chrome adds LetterMyComic to your desktop and Start menu; .lmc project files open straight into it.",
    ];
  return (
    <div className="setupOverlay" onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="setupDlg" style={{ width: 460 }}>
        <div className="setupTitle">Install LetterMyComic — {browser}</div>
        <div className="setupBody" style={{ flexDirection: "column", gap: 10 }}>
          <ol style={{ margin: 0, paddingLeft: 20, display: "flex", flexDirection: "column", gap: 8, fontSize: 13.5, lineHeight: 1.45 }}>
            {steps.map((s, i) => <li key={i}>{s}</li>)}
          </ol>
          <div style={{ fontSize: 12, color: "#667" }}>
            Installed, the studio runs in its own window with its own icon, works like a desktop
            app, and gives your .lmc project files the LetterMyComic icon.
          </div>
          {/Windows/.test(ua) && (
            <div style={{ fontSize: 12, color: "#667" }}>
              On Windows you can also grab it straight from the Microsoft Store —
              the Store app registers .lmc files automatically.
            </div>
          )}
        </div>
        <div className="setupFoot">
          {/Windows/.test(ua) && (
            <a className="okBtn" style={{ textDecoration: "none" }}
              href={STORE_LINKS.windows}
              target="_blank" rel="noreferrer">
              Microsoft Store
            </a>
          )}
          {isFirefox && (
            <a className="okBtn" style={{ textDecoration: "none" }}
              href={STORE_LINKS.firefox}
              target="_blank" rel="noreferrer">
              Get the Firefox Add-on
            </a>
          )}
          <button className="okBtn" onClick={close}>Got it</button>
        </div>
      </div>
    </div>
  );
}

/* First run as the INSTALLED app: the one-time ".lmc files open here"
   walkthrough. Windows only paints the LetterMyComic icon on .lmc files
   once an association exists, and nothing in the OS says so — this does. */
export function renderAssocHelp(ed: EditorCtx) {
  if (!ed.showAssocHelp) return null;
  const close = () => {
    ed.setShowAssocHelp(false);
    try { localStorage.setItem("lmc.assoc.seen", "1"); } catch { /* private mode */ }
  };
  return (
    <div className="setupOverlay" onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="setupDlg" style={{ width: 470 }}>
        <div className="setupTitle">Give your .lmc files the LetterMyComic icon</div>
        <div className="setupBody" style={{ flexDirection: "column", gap: 10 }}>
          <div style={{ fontSize: 13.5, lineHeight: 1.45 }}>
            One quick step makes every <b>.lmc</b> project file show this app&apos;s
            icon and open here with a double-click:
          </div>
          <ol style={{ margin: 0, paddingLeft: 20, display: "flex", flexDirection: "column", gap: 8, fontSize: 13.5, lineHeight: 1.45 }}>
            <li><b>Right-click</b> any .lmc file (your Save As… files).</li>
            <li>Choose <b>Open with</b> → <b>Choose another app</b>.</li>
            <li>Pick <b>LetterMyComic</b> in the list and tick <b>“Always”</b>
              (Windows 11: the <i>Always</i> button at the bottom).</li>
          </ol>
          <div style={{ fontSize: 12, color: "#667" }}>
            Windows remembers it from then on — icons on every .lmc file, and
            double-clicking one opens it straight into the studio. You can
            reopen these steps any time from Help → “Open .lmc files with this
            app…”.
          </div>
        </div>
        <div className="setupFoot">
          <button className="okBtn" onClick={close}>Got it</button>
        </div>
      </div>
    </div>
  );
}

/* export dialog */
export function renderExportDialog(ed: EditorCtx) {
  const { showExport, setShowExport, exportFmt, setExportFmt, exportDpi, setExportDpi, exportScope, setExportScope, exportFrom, setExportFrom, exportTo, setExportTo, letteringOnly, setLetteringOnly, exportCropMarks, setExportCropMarks } = ed;
  const doc = ed.doc!;
  if (!showExport) return null;
  return (
    <div className="setupOverlay" onPointerDown={(e) => { if (e.target === e.currentTarget) setShowExport(false); }}>
      <div className="setupDlg" style={{ width: 430 }}>
        <div className="setupTitle">Export</div>
        <div className="setupBody" style={{ flexDirection: "column" }}>
          <fieldset className="setupGroup">
            <legend>Format</legend>
            <div className="setupRow" style={{ flexWrap: "wrap" }}>
              {([["png", "PNG"], ["jpg", "JPG"], ["tiff", "TIFF (print)"], ["pdf", "PDF"], ["cbz", "CBZ (comic reader)"]] as const).map(([k, label]) => (
                <label key={k}><input type="radio" name="expfmt" checked={exportFmt === k}
                  onChange={() => setExportFmt(k)} /> {label}</label>
              ))}
            </div>
          </fieldset>
          <fieldset className="setupGroup">
            <legend>Resolution</legend>
            <div className="setupRow">
              <span className="setupLbl">Image limit:</span>
              <select value={exportDpi} onChange={(e) => setExportDpi(+e.target.value)}>
                <option value={150}>150 dpi (web)</option>
                <option value={225}>225 dpi (native)</option>
                <option value={300}>300 dpi (print)</option>
                <option value={450}>450 dpi (high-res print)</option>
              </select>
            </div>
          </fieldset>
          <fieldset className="setupGroup">
            <legend>Pages</legend>
            <div className="setupRow" style={{ flexWrap: "wrap" }}>
              <label><input type="radio" name="expscope" checked={exportScope === "all"}
                onChange={() => setExportScope("all")} /> All ({doc.pages.length})</label>
              <label><input type="radio" name="expscope" checked={exportScope === "current"}
                onChange={() => setExportScope("current")} /> Current</label>
              <label><input type="radio" name="expscope" checked={exportScope === "range"}
                onChange={() => setExportScope("range")} /> From</label>
              <input type="number" min={1} max={doc.pages.length} value={exportFrom} style={{ width: 54 }}
                onFocus={() => setExportScope("range")}
                onChange={(e) => setExportFrom(clamp(+e.target.value || 1, 1, doc.pages.length))} />
              <span>to</span>
              <input type="number" min={1} max={doc.pages.length} value={exportTo} style={{ width: 54 }}
                onFocus={() => setExportScope("range")}
                onChange={(e) => setExportTo(clamp(+e.target.value || 1, 1, doc.pages.length))} />
            </div>
          </fieldset>
          <fieldset className="setupGroup">
            <legend>Options</legend>
            <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <input type="checkbox" checked={letteringOnly && exportFmt !== "pdf" && exportFmt !== "cbz"}
                disabled={exportFmt === "pdf" || exportFmt === "cbz"}
                onChange={(e) => setLetteringOnly(e.target.checked)} />
              Lettering only — transparent PNG (balloons &amp; text, no artwork; image formats only)
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 6, opacity: exportFmt === "pdf" ? 1 : 0.5 }}>
              <input type="checkbox" checked={exportCropMarks} disabled={exportFmt !== "pdf"}
                onChange={(e) => setExportCropMarks(e.target.checked)} />
              Printer crop marks (PDF only — adds a bleed margin &amp; trim marks)
            </label>
          </fieldset>
        </div>
        <div className="setupFoot">
          <button onClick={() => setShowExport(false)}>Cancel</button>
          <button className="okBtn" disabled={!!ed.exportProgress}
            onClick={() => runExport(ed, exportFmt, exportScope, exportDpi)}>
            {ed.exportProgress ? "Exporting…" : "Export"}
          </button>
        </div>
      </div>
    </div>
  );
}

/* Real-time export progress — ONE bar for every export path: the image
   loop (PNG/JPG/TIFF), PDF, CBZ, "Export all pages" and .lmc packing.
   The overlay also swallows clicks, so "nothing is happening" re-clicks
   can't stack a second export on top of the first. */
export function renderExportProgress(ed: EditorCtx) {
  const p = ed.exportProgress;
  if (!p) return null;
  const pct = p.total > 0 ? Math.round((p.done / p.total) * 100) : null;
  return (
    <div className="setupOverlay" style={{ zIndex: 4000 }}>
      <div className="setupDlg" style={{ width: 380 }}>
        <div className="setupTitle">Exporting…</div>
        <div className="setupBody" style={{ flexDirection: "column", gap: 8 }}>
          <div style={{ fontSize: 13 }}>{p.label}</div>
          <div className={"progTrack" + (pct === null ? " indet" : "")}
            role="progressbar" aria-valuemin={0} aria-valuemax={100}
            aria-valuenow={pct ?? undefined} aria-label={p.label}>
            <div className="progFill" style={pct === null ? undefined : { width: pct + "%" }} />
          </div>
          <div style={{ fontSize: 12, color: "#667", display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{ flex: 1 }}>{pct === null ? "Preparing…" : `${p.done} of ${p.total} done — ${pct}%`}</span>
            <button onClick={() => { ed.exportCancelRef.current = true; }}
              title="Stop after the current page">Cancel</button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* find & replace dialog */
export function renderFindDialog(ed: EditorCtx) {
  const { showFind, setShowFind, findText, setFindText, replaceText, setReplaceText, findCase, setFindCase } = ed;
  if (!showFind) return null;
  return (
    <div className="setupOverlay" onPointerDown={(e) => { if (e.target === e.currentTarget) setShowFind(false); }}>
      <div className="setupDlg" style={{ width: 420 }}>
        <div className="setupTitle">Find &amp; Replace</div>
        <div className="setupBody" style={{ flexDirection: "column" }}>
          <fieldset className="setupGroup">
            <legend>Find</legend>
            <input type="text" value={findText} autoFocus placeholder="Text to find…"
              style={{ width: "100%" }}
              onChange={(e) => setFindText(e.target.value)} />
          </fieldset>
          <fieldset className="setupGroup">
            <legend>Replace with</legend>
            <input type="text" value={replaceText} placeholder="Replacement text…"
              style={{ width: "100%" }}
              onChange={(e) => setReplaceText(e.target.value)} />
          </fieldset>
          <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <input type="checkbox" checked={findCase} onChange={(e) => setFindCase(e.target.checked)} />
            Match case
          </label>
          <div className="mutedNote" style={{ fontSize: 12, opacity: .7 }}>
            Searches all text and balloon lettering across every page. Locked items are skipped.
          </div>
        </div>
        <div className="setupFoot">
          <button onClick={() => setShowFind(false)}>Close</button>
          <button className="okBtn" disabled={!findText} onClick={() => doFindReplace(ed, true)}>Replace All</button>
        </div>
      </div>
    </div>
  );
}

/* import script dialog */
/* Tuck Back — the traced cutout, with the automatic routes demoted to
   alternatives. The preview is what will sit IN FRONT of the lettering. */
export function renderTuckDialog(ed: EditorCtx) {
  const { tuckAsk: t, setTuckAsk, retuneTuck, runTuckAuto, applyTuck } = ed;
  if (!t) return null;
  const modes: { k: TuckMode; label: string }[] = [
    { k: "trace", label: "My outline" },
    { k: "auto", label: "Auto-detect" },
    { k: "level", label: "Brightness" },
  ];
  return (
    /* no click-away close: the outline took time to trace, and a stray
       click outside the dialog threw it away — Cancel and Esc still work */
    <div className="setupOverlay">
      <div className="setupDlg" style={{ width: 460 }}>
        <div className="setupTitle">Tuck Back</div>
        <div className="setupBody" style={{ flexDirection: "column" }}>
          <div className="tuckPreview">
            {t.preview
              ? <img src={t.preview} alt="Foreground cutout preview" />
              : t.mode === "auto" && t.auto === "busy"
                ? <span>Reading the artwork…</span>
                : t.mode === "auto" && t.auto === "fail"
                  ? <span>Auto-detect couldn’t run — use your outline.</span>
                  : t.mode === "auto"
                    ? <span>Press Detect to try the automatic cutout.</span>
                    : <span>Could not read this artwork’s pixels.</span>}
          </div>
          <fieldset className="setupGroup">
            <legend>Cut from</legend>
            <div className="setupRow">
              {modes.map((m) => (
                <label key={m.k} style={{ marginRight: 14 }}>
                  <input type="radio" name="tuckMode" checked={t.mode === m.k}
                    onChange={() => retuneTuck({ mode: m.k })} /> {m.label}
                </label>
              ))}
            </div>
            {t.mode === "trace" && (
              <div className="setupRow">
                <span style={{ width: 74 }}>Soft edge</span>
                <input type="range" min={0} max={8} step={0.5} value={t.feather}
                  style={{ width: 200 }}
                  onChange={(e) => retuneTuck({ feather: +e.target.value })} />
                <span style={{ width: 30, textAlign: "right" }}>{t.feather}</span>
              </div>
            )}
            {t.mode === "auto" && (
              <div className="setupRow">
                <button onClick={runTuckAuto} disabled={t.auto === "busy"}>
                  {t.auto === "busy" ? "Detecting…" : t.mask ? "Detect again" : "Detect"}
                </button>
                <span style={{ fontSize: 12, opacity: .75 }}>
                  Runs on your machine. The first page takes a few seconds.
                </span>
              </div>
            )}
            {t.mode === "level" && (
              <div className="setupRow">
                <span style={{ width: 74 }}>Strength</span>
                <input type="range" min={5} max={95} step={1} value={t.threshold}
                  style={{ width: 180 }}
                  onChange={(e) => retuneTuck({ threshold: +e.target.value })} />
                <span style={{ width: 30, textAlign: "right" }}>{t.threshold}</span>
                <label style={{ marginLeft: 10 }}>
                  <input type="checkbox" checked={t.invert}
                    onChange={(e) => retuneTuck({ invert: e.target.checked })} /> Light
                </label>
              </div>
            )}
          </fieldset>
          <div className="tips" style={{ fontSize: 12 }}>
            The checkerboard shows what will sit IN FRONT of your lettering.
            Your own outline is the reliable one — it is the same clipping mask
            a letterer traces by hand. Auto-detect finds the subject’s edges
            for you; brightness only works when the art is flat dark shapes on
            a light background.
          </div>
        </div>
        <div className="setupFoot">
          <button onClick={() => setTuckAsk(null)}>Cancel</button>
          <button className="okBtn" disabled={!t.preview} onClick={() => applyTuck(t)}>Place cutout</button>
        </div>
      </div>
    </div>
  );
}

export function renderScriptDialog(ed: EditorCtx) {
  const { showScript, setShowScript, scriptText, setScriptText } = ed;
  if (!showScript) return null;
  /* live recognition readout — the writer sees what the parser understood
     BEFORE anything lands on the page */
  const recap = scriptText.trim() ? describeScript(parseScript(scriptText)) : "";
  return (
    <div className="setupOverlay" onPointerDown={(e) => { if (e.target === e.currentTarget) setShowScript(false); }}>
      <div className="setupDlg" style={{ width: 600 }}>
        <div className="setupTitle">Import Script → Balloons</div>
        <div className="setupBody" style={{ flexDirection: "column" }}>
          <div className="mutedNote" style={{ fontSize: 12.5, opacity: .8, marginBottom: 6 }}>
            Paste a script in any common format — <code>CHARACTER: dialogue</code>, or the
            screenplay style with the name on its own line. PAGE and PANEL headers place
            each balloon on the right page, near its panel. <b>Build balloons</b> lays out a
            fresh set; <b>Update existing balloons</b> rewords the ones already placed from a
            revised script, growing them if needed, without moving anything.
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6, fontSize: 12.5, flexWrap: "wrap" }}>
            {/* an explicit button + hidden input (the pattern every other
                file picker here uses) — a label-wrapped input did not open
                the picker inside this dialog */}
            <button type="button" onClick={() => (document.getElementById("scriptFileInput") as HTMLInputElement | null)?.click()}>
              Open script file…
            </button>
            <input id="scriptFileInput" type="file" accept=".txt,.docx,.md,.text,.fountain" style={{ display: "none" }}
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                let text = "";
                try {
                  text = await readScriptFile(f);
                  if (!text.trim()) text = `⚠ “${f.name}” has no text in it.`;
                } catch (err) {
                  text = `⚠ Could not read “${f.name}”: ${String((err as Error).message || err)}`;
                }
                /* the input is cleared AFTER the read, and the outcome —
                   the words or the error — lands in the box itself where
                   it cannot be missed (a status-bar line hides under the
                   dialog, and a same-value setState never re-rendered) */
                e.target.value = "";
                setScriptText(text);
              }} />
            <span style={{ opacity: .75 }}>Word (.docx) or plain text — or paste below.</span>
          </div>
          <textarea value={scriptText} autoFocus
            onChange={(e) => setScriptText(e.target.value)}
            placeholder={"PAGE ONE\nPANEL 1\nJANE: We shouldn't be here.\nMARK (whisper): Too late now.\nJANE (thought): He's lying.\nCAPTION: Later that night…\nSFX: KRAKKA-THOOM\n\nPANEL 2\nMARK\n(shouting)\nRUN!!"}
            style={{ width: "100%", height: 210, fontFamily: "ui-monospace, Menlo, monospace", fontSize: 13, resize: "vertical" }} />
          <div className={"scriptRecap" + (recap ? "" : " empty")}>
            {recap ? `Recognized: ${recap}` : "Nothing recognized yet — dialogue lines need a speaker."}
          </div>
          <div className="scriptCheat">
            Cues in parentheses pick the balloon: <code>(thought)</code> <code>(whisper)</code>{" "}
            <code>(shout)</code> <code>(radio)</code> / <code>(phone)</code> <code>(weak)</code>{" "}
            <code>(buzz)</code> · <code>CAPTION:</code> <code>NARRATION:</code> <code>TITLE:</code> make boxes ·{" "}
            <code>SFX:</code> or a bare <code>KRAKOOM!</code> line makes lettering ·{" "}
            <code>(CONT&apos;D)</code> / <code>(LINK)</code> joins to the previous balloon ·{" "}
            <code>!!</code> in the text reads as a shout.
          </div>
        </div>
        <div className="setupFoot">
          <button onClick={() => setShowScript(false)}>Cancel</button>
          <button disabled={!recap} onClick={() => updateScript(ed)}
            title="Revised script: match its lines to the balloons already on the pages and reword them in place — every balloon stays put and only grows if the new line needs room (locked or not); new lines are added, balloons with no line are left alone">
            Update existing balloons</button>
          <button className="okBtn" disabled={!recap} onClick={() => importScript(ed)}>Build balloons</button>
        </div>
      </div>
    </div>
  );
}

/* Help → Keyboard Shortcuts: a real dialog with key caps, replacing the
   browser alert() text dump. Data-driven so the list stays easy to extend. */
const SHORTCUTS: { group: string; rows: [string[], string][] }[] = [
  { group: "Selecting", rows: [
    [["Ctrl", "A"], "Select everything on the page"],
    [["Ctrl", "Shift", "A"], "Deselect"],
    [["Ctrl", "click"], "Add or remove one item"],
    [["Tab", "/", "Shift", "Tab"], "Step through items"],
    [["Esc"], "Deselect, or finish editing text"],
  ]},
  { group: "Adding", rows: [
    [["B"], "Balloon"], [["T"], "Text"], [["L"], "Lettering"], [["P"], "Panel"],
  ]},
  { group: "Editing", rows: [
    [["Ctrl", "Z"], "Undo"], [["Ctrl", "Y"], "Redo"],
    [["Ctrl", "D"], "Duplicate"],
    [["Ctrl", "C"], "Copy"], [["Ctrl", "X"], "Cut"], [["Ctrl", "V"], "Paste"],
    [["Del"], "Delete"],
    [["←", "↑", "→", "↓"], "Nudge 1px (Shift = 10px)"],
    [["Ctrl", "F"], "Find & replace"],
    [["Ctrl", "L"], "Lock"], [["Ctrl", "Shift", "L"], "Unlock"],
    [["Ctrl", "["], "Center across"], [["Ctrl", "]"], "Center down"],
    [["Ctrl", "\\"], "Fit balloons & text to their text (nothing selected = the whole page)"],
    [["Ctrl", "Shift", "["], "Send to back"], [["Ctrl", "Shift", "]"], "Bring to front"],
    [["Ctrl", "Shift", "G"], "Gather everything touching the bleed line to the page center"],
  ]},
  { group: "While dragging", rows: [
    [["Shift"], "Keep proportions · snap 15° rotating"],
    [["Alt"], "Ignore snapping"],
    [["Alt", "drag"], "Slide a picture inside its panel"],
  ]},
  { group: "Text", rows: [
    [["Double-click"], "Edit the words"],
    [["Ctrl", "B"], "Bold the selected words"],
    [["Ctrl", "I"], "Italic the selected words"],
  ]},
  { group: "Pages & view", rows: [
    [["PgUp"], "Previous page"], [["PgDn"], "Next page"],
    [["Ctrl", "Shift", "N"], "Duplicate page"],
    [["Ctrl", "="], "Zoom in"], [["Ctrl", "−"], "Zoom out"], [["Ctrl", "0"], "Fit page"],
  ]},
  { group: "File", rows: [
    [["Ctrl", "S"], "Save"], [["Ctrl", "Shift", "S"], "Save as"],
    [["Ctrl", "E"], "Export"], [["Ctrl", "P"], "Print"],
  ]},
];

export function renderShortcutsDialog(ed: EditorCtx) {
  if (!ed.showShortcuts) return null;
  const close = () => ed.setShowShortcuts(false);
  const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
  const cap = (k: string) => (isMac && k === "Ctrl" ? "⌘" : isMac && k === "Alt" ? "⌥" : k);
  return (
    <div className="setupOverlay" onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="setupDlg" style={{ width: 720 }}>
        <div className="setupTitle">Keyboard Shortcuts</div>
        <div className="setupBody" style={{ flexDirection: "column", maxHeight: "72vh", overflowY: "auto" }}>
          <div className="scGrid">
            {SHORTCUTS.map((g) => (
              <div className="scGroup" key={g.group}>
                <h4>{g.group}</h4>
                {g.rows.map(([keys, what], i) => (
                  <div className="scRow" key={i}>
                    <span className="keys">
                      {keys.map((k, j) => k === "/"
                        ? <span className="sep" key={j}>or</span>
                        : <kbd className="k" key={j}>{cap(k)}</kbd>)}
                    </span>
                    <span className="what">{what}</span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
        <div className="setupFoot">
          <button className="okBtn" onClick={close}>Done</button>
        </div>
      </div>
    </div>
  );
}
