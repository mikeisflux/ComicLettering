/* Book-wide lettering settings (the Format menu). */
import { CrossbarMode, setCrossbarDefault } from "@/lib/model";
import type { EditorCtx } from "./ctx";

/* Format → Crossbar I … (whole book): the crossbar-I rule for EVERY
   balloon and text box on every page, locked or not, and the default
   for new ones. "pronoun" is the comic-book rule (I, I'm, I'll only);
   "all" crosses every capital I; "off" draws none. */
export function setBookCrossbar(ed: EditorCtx, mode: CrossbarMode) {
  const { docRef, commit, rebuildThumbs, setStatus } = ed;
  const d = docRef.current;
  if (!d) return;
  d.crossbar = mode;
  setCrossbarDefault(mode);
  let n = 0;
  for (const pg of d.pages) {
    for (const e of pg.els) {
      if (e.type !== "balloon" && e.type !== "text") continue;
      e.ts.crossbarI = mode !== "off";
      e.ts.crossbarAll = mode === "all";
      n++;
    }
  }
  commit();
  rebuildThumbs();
  const what = mode === "off" ? "off" : mode === "all" ? "every I" : "the pronoun I only (the comic-book rule)";
  setStatus(`Crossbar I set to ${what} for the whole book — ${n} balloon${n === 1 ? "" : "s"} & text box${n === 1 ? "" : "es"} updated, and new ones start that way.`);
}
