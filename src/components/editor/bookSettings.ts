/* Book-wide lettering settings (the Format menu). */
import { CrossbarMode, setCrossbarDefault } from "@/lib/model";
import type { EditorCtx } from "./ctx";

/* Format → Crossbar I … (whole book): the crossbar-I rule for every
   BALLOON and caption box on every page, locked or not, and the default
   for new ones. "pronoun" is the comic-book rule (I, I'm, I'll only);
   "all" crosses every capital I; "off" draws none. It is a DIALOGUE
   convention: sound effects and display lettering (text elements) never
   take it from here — they are cleared — though the Inspector can still
   switch it on for one piece. */
export function setBookCrossbar(ed: EditorCtx, mode: CrossbarMode) {
  const { docRef, commit, rebuildThumbs, setStatus } = ed;
  const d = docRef.current;
  if (!d) return;
  d.crossbar = mode;
  setCrossbarDefault(mode);
  let n = 0;
  for (const pg of d.pages) {
    for (const e of pg.els) {
      if (e.type === "balloon") {
        e.ts.crossbarI = mode !== "off";
        e.ts.crossbarAll = mode === "all";
        n++;
      } else if (e.type === "text" && !e.ts.crossbarOwn) {
        /* lettering/SFX: never crossed by the book rule (a crossbar chosen
           for the piece itself in the Inspector stays) */
        delete e.ts.crossbarI; delete e.ts.crossbarAll;
      }
    }
  }
  commit();
  rebuildThumbs();
  const what = mode === "off" ? "off" : mode === "all" ? "every I" : "the pronoun I only (the comic-book rule)";
  setStatus(`Crossbar I set to ${what} for the whole book — ${n} balloon${n === 1 ? "" : "s"} & caption${n === 1 ? "" : "s"} updated, and new ones start that way. Sound effects and lettering are left plain.`);
}
