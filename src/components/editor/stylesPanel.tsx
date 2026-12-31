/* The STYLES sidebar. What it offers follows the selection: lettering
   colorways for text, balloon colorways for word balloons, box colorways
   for captions. Clicking a swatch restyles whatever is selected — and also
   becomes the style the next new element of that kind is created with. */
import { BalloonEl, FONTS, TextEl, TAILLESS_KINDS } from "@/lib/model";
import { LETTER_STYLES, LetterStyle, applyLetterStyle } from "@/lib/presets";
import { BALLOON_STYLES, BOX_STYLES, ShapeStyle, applyShapeStyle, shapeCss } from "@/lib/balloonStyles";
import { EditorCtx } from "./ctx";
import { StyledWord, letterTs } from "./textHelpers";
import { deleteSavedStyle } from "./ops";

export type StyleTab = "letter" | "balloon" | "box";

/** which swatch set matches the current selection */
export function tabForSelection(sel: { type: string; kind?: string } | null): StyleTab | null {
  if (!sel) return null;
  if (sel.type === "text") return "letter";
  if (sel.type === "balloon") {
    return TAILLESS_KINDS.includes(sel.kind as BalloonEl["kind"]) ? "box" : "balloon";
  }
  return null;
}

function ShapeSwatch({ s, on, box, mine, onPick, onRemove }: {
  s: ShapeStyle; on: boolean; box: boolean; mine?: boolean;
  onPick: () => void; onRemove?: () => void;
}) {
  return (
    <button className={"styleBtn shapeSwatchBtn" + (on ? " on" : "") + (mine ? " mine" : "")}
      title={mine ? `${s.name} — saved in this book (✕ or right-click to remove)` : s.name}
      onContextMenu={(e) => { if (!mine) return; e.preventDefault(); onRemove?.(); }}
      onClick={onPick}>
      {mine && onRemove && (
        <span className="styleDel" role="button" aria-label={`Remove saved style ${s.name}`}
          onClick={(e) => { e.stopPropagation(); onRemove(); }}>✕</span>
      )}
      <span className={"shapeSw" + (box ? " box" : "") + (s.none ? " none" : "")}
        style={{ background: shapeCss(s), borderColor: s.stroke, borderWidth: Math.max(1, Math.round(s.strokeW / 1.6)) }}>
        {/* a saved style carries its bubble's whole lettering look (glow,
            brush, outline…) — preview it live; colorways show the ink */}
        {s.letter
          ? <i style={{ display: "inline-block" }}><StyledWord ts={letterTs(s.letter, 13)}>ABC</StyledWord></i>
          : <i style={{ color: s.ink ?? "#000000", fontFamily: s.font ? FONTS[s.font]?.css : undefined }}>ABC</i>}
      </span>
    </button>
  );
}

export function StylesPanel({ ed }: { ed: EditorCtx }) {
  const {
    selEl, mutateSel, setStatus, styleTab, setStyleTab,
    activeStyle, setActiveStyle, activeShape, setActiveShape,
  } = ed;
  /* Restyling deliberately works on LOCKED elements too — a lock pins an
     element's place on the page, it doesn't freeze its look. */

  /* Styles this book saved off its own artwork come first — you reach for
     your own far more often than the shipped set. */
  const saved = ed.doc?.styles;
  const mine = ((saved?.shapes ?? []) as (ShapeStyle & { forBox?: boolean })[])
    .filter((x) => !!x.forBox === (styleTab === "box"));
  const myLetters = (saved?.letters ?? []) as LetterStyle[];
  const shapes = [...mine, ...(styleTab === "box" ? BOX_STYLES : BALLOON_STYLES)];
  const letters = [...myLetters, ...LETTER_STYLES];
  const isMine = (n: string) => styleTab === "letter"
    ? myLetters.some((x) => x.name === n)
    : mine.some((x) => x.name === n);
  const kindWord = styleTab === "box" ? "caption boxes" : "balloons";

  return (
    <>
      <div className="sideTitle">Styles</div>
      <div className="styleTabs" role="tablist">
        {([["letter", "Text"], ["balloon", "Balloon"], ["box", "Box"]] as [StyleTab, string][]).map(([k, label]) => (
          <button key={k} role="tab" aria-selected={styleTab === k}
            className={styleTab === k ? "on" : ""} onClick={() => setStyleTab(k)}>{label}</button>
        ))}
      </div>
      <div className="stylesGrid">
        {styleTab === "letter"
          ? letters.map((s) => (
            <button key={s.name}
              className={"styleBtn" + (activeStyle === s.name ? " on" : "") + (isMine(s.name) ? " mine" : "")}
              title={isMine(s.name) ? `${s.name} — saved in this book (✕ or right-click to remove)` : s.name}
              onContextMenu={(e) => {
                if (!isMine(s.name)) return;
                e.preventDefault();
                if (window.confirm(`Remove the saved style “${s.name}”?`)) deleteSavedStyle(ed, "letters", s.name);
              }}
              onClick={() => {
                setActiveStyle(s.name);
                if (selEl && (selEl.type === "text" || selEl.type === "balloon")) {
                  ed.mutateText((x) => {
                    x.ts = applyLetterStyle(x.ts, s);
                    x.ts.outlineW = Math.round(x.ts.size * s.outlineF);
                  });
                } else {
                  setStatus(`Style “${s.name}” selected — new lettering will use it.`);
                }
              }}>
              {isMine(s.name) && (
                <span className="styleDel" role="button" aria-label={`Remove saved style ${s.name}`}
                  onClick={(e) => { e.stopPropagation(); if (window.confirm(`Remove the saved style “${s.name}”?`)) deleteSavedStyle(ed, "letters", s.name); }}>✕</span>
              )}
              <StyledWord ts={letterTs(s, 21)}>ABC</StyledWord>
            </button>
          ))
          : shapes.map((s) => (
            <ShapeSwatch key={s.name} s={s} box={styleTab === "box"}
              on={activeShape[styleTab] === s.name}
              mine={isMine(s.name)}
              onRemove={() => {
                if (window.confirm(`Remove the saved style “${s.name}”?`)) deleteSavedStyle(ed, "shapes", s.name);
              }}
              onPick={() => {
                setActiveShape(styleTab, s.name);
                if (selEl && selEl.type === "balloon") {
                  ed.mutateBalloon((x) => applyShapeStyle(x, s));
                } else {
                  setStatus(`Style “${s.name}” selected — new ${kindWord} will use it.`);
                }
              }} />
          ))}
      </div>
    </>
  );
}
