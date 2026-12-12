/* Insert → Import Art Pages…: a folder's worth of page art becomes the
   book in one go.

   - The page each file belongs to comes from the number in its name —
     "page03.png", "SW3_07.jpg", "012.tif", "P2-_7.png" — decided across
     the whole batch: the digit run that changes from file to file is the
     page, a run that is the same in every name is a series or chapter
     prefix (see planArtPages). Files with no number go in name order
     after the numbered ones.
   - Pages are added until the book has enough to hold them.
   - Each picture is scaled so its WIDTH matches the page exactly (the
     left and right edges line up with the page's), and centered vertically;
     a taller scan overhangs top and bottom into the bleed, which is fine
     for art. It is placed BEHIND whatever is already on the page.
   The same TIFF/BMP/… normalising and local art store as a single image
   import, so nothing about rendering or saving changes. */
import { makeImage, newPage } from "@/lib/model";
import { loadImage } from "@/lib/exportPng";
import type { EditorCtx } from "./ctx";
import { ART_FORMATS_LABEL, isSupportedArtFile, isTiffFile, nextAid, normalizeArtFile, stashArt } from "./ops";

/* the page number in a file's stem (1-based): a run of digits labelled
   "page"/"pg"/"p" wins ("Issue2-p07" → 7); otherwise the LAST run, except a
   version suffix ("pg_10_v2" → 10, not 2) */
export function pageNumberOf(name: string): number | null {
  const stem = name.replace(/\.[^.]+$/, "");
  const runs = [...stem.matchAll(/\d+/g)].map((m) => ({ n: parseInt(m[0], 10), before: stem.slice(0, m.index) }));
  if (!runs.length) return null;
  const ok = (n: number) => Number.isFinite(n) && n > 0 && n <= 2000;
  const labelled = runs.filter((r) => /(?:^|[^a-z])(?:page|pg|p)[ _.-]*$/i.test(r.before));
  if (labelled.length) { const n = labelled[labelled.length - 1].n; return ok(n) ? n : null; }
  const unversioned = runs.filter((r) => !/(?:^|[^a-z])v[ _.-]*$/i.test(r.before));
  const pick = (unversioned.length ? unversioned : runs).slice(-1)[0].n;
  return ok(pick) ? pick : null;
}

/* Which page each file belongs on (1-based), decided from the WHOLE batch
   rather than one name at a time. A single name is ambiguous — "P2-_7"
   could be page 2 or page 7 — but across the batch the answer is plain:
   the digit run that CHANGES from file to file is the page number, and a
   run that is the same in every name (a series, issue or chapter code
   like "P2-", "SW3_", "Issue2-") is just a prefix. Among the runs that
   vary, the one that counts along like pages (1, 2, 3…) wins, then the
   labelled "page/pg/p" run, then the last run. Numbers starting at 0 are
   shifted up a page; if the chosen numbers still collide, the files
   simply go in name order. Files with no number follow in name order. */
export function planArtPages(names: string[]): Map<string, number> {
  const out = new Map<string, number>();
  const stems = names.map((n) => n.replace(/\.[^.]+$/, ""));
  const runsOf = stems.map((stem) => [...stem.matchAll(/\d+/g)].map((m) => ({
    n: parseInt(m[0], 10), before: stem.slice(0, m.index),
    labelled: /(?:^|[^a-z])(?:page|pg|p)[ _.-]*$/i.test(stem.slice(0, m.index)),
    version: /(?:^|[^a-z])v[ _.-]*$/i.test(stem.slice(0, m.index)),
  })));
  const numbered = names.map((_, i) => i).filter((i) => runsOf[i].length);
  if (numbered.length >= 2) {
    /* candidate slots: the k-th run from the END (names in a batch share
       their suffix structure more reliably than their prefix) */
    const depth = Math.min(...numbered.map((i) => runsOf[i].length));
    let best: { k: number; score: number } | null = null;
    for (let k = 1; k <= depth; k++) {
      const vals = numbered.map((i) => runsOf[i][runsOf[i].length - k]);
      if (vals.some((v) => v.version)) continue;
      const distinct = new Set(vals.map((v) => v.n)).size;
      if (distinct < 2) continue;                       // constant across the batch: a prefix
      const sorted = [...new Set(vals.map((v) => v.n))].sort((a, b) => a - b);
      const span = sorted[sorted.length - 1] - sorted[0] + 1;
      /* how much it looks like page numbering: all distinct, counting
         along with few gaps, labelled as a page, close to the end */
      let score = distinct / vals.length;                 // 1 when every file has its own number
      score += (sorted.length / span) * 0.5;              // 0.5 when contiguous
      if (vals.every((v) => v.labelled)) score += 0.3;
      score -= (k - 1) * 0.05;
      if (!best || score > best.score) best = { k, score };
    }
    if (best) {
      const vals = numbered.map((i) => runsOf[i][runsOf[i].length - best!.k].n);
      const shift = Math.min(...vals) <= 0 ? 1 - Math.min(...vals) : 0;
      const seen = new Set<number>();
      let collide = false;
      for (const v of vals) { if (seen.has(v + shift)) collide = true; seen.add(v + shift); }
      if (!collide && vals.every((v) => v + shift <= 2000)) {
        numbered.forEach((i, j) => out.set(names[i], vals[j] + shift));
      }
    }
  }
  /* fallbacks: one name on its own, or numbers that collide → name order */
  const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
  if (!out.size && numbered.length === 1) {
    const n = pageNumberOf(names[numbered[0]]);
    if (n) out.set(names[numbered[0]], n);
  }
  let next = out.size ? Math.max(...out.values()) + 1 : 1;
  const rest = names.filter((n) => !out.has(n)).sort(natural);
  for (const n of rest) out.set(n, next++);
  return out;
}

export async function importArtPages(ed: EditorCtx, files: File[]) {
  const { docRef, setStatus, commit, rebuildThumbs, setPageIndex, setSelId, pageIndexRef } = ed;
  const d = docRef.current;
  if (!d) return;
  const usable = files.filter((f) => isSupportedArtFile(f) && !(f.type === "application/pdf" || /\.pdf$/i.test(f.name)));
  const skipped = files.length - usable.length;
  if (!usable.length) {
    setStatus(`No page art to import — pick image files (${ART_FORMATS_LABEL.replace(" or PDF", "")}); PDFs go through Insert → Image….`);
    return;
  }
  /* the whole batch decides the page numbers (planArtPages): the digit
     run that changes from file to file, not a series prefix */
  const pagePlan = planArtPages(usable.map((f) => f.name));
  const plan: { f: File; page: number }[] = usable
    .map((f) => ({ f, page: (pagePlan.get(f.name) ?? 1) - 1 }))
    .sort((a, b) => a.page - b.page);

  /* enough pages to hold the highest one — fresh page objects, the book's
     size, margin and bleed (what addPageAt does, without a commit each) */
  const need = Math.max(...plan.map((p) => p.page)) + 1;
  const tpl = d.pages[pageIndexRef.current] ?? d.pages[0];
  let added = 0;
  while (d.pages.length < need) {
    const pg = newPage(tpl.w, tpl.h, tpl.margin && { ...tpl.margin });
    pg.bleed = tpl.bleed;
    d.pages.push(pg);
    added++;
  }

  let placed = 0, failed = 0;
  for (let i = 0; i < plan.length; i++) {
    const { f, page } = plan[i];
    setStatus(`Importing page art ${i + 1} of ${plan.length} — ${f.name}…`);
    try {
      let src: Blob = f;
      if (isTiffFile(f)) src = await normalizeArtFile(f);
      const aid = nextAid(ed);
      const url = await stashArt(ed, aid, src);
      const img = await loadImage(url);
      const pg = d.pages[page];
      if (!img.naturalWidth || !img.naturalHeight) throw new Error("no size");
      /* width-matched: the art's left and right edges ARE the page's */
      const scale = pg.w / img.naturalWidth;
      const h = Math.round(img.naturalHeight * scale);
      const el = makeImage(0, Math.round((pg.h - h) / 2), pg.w, h, aid);
      pg.els.unshift(el);          // behind any lettering already there
      placed++;
    } catch {
      failed++;
    }
  }
  commit();
  rebuildThumbs();
  setSelId(null);
  if (plan.length) setPageIndex(plan[0].page);
  const pages = plan.map((p) => p.page + 1);
  const range = pages.length > 1 ? `pages ${Math.min(...pages)}–${Math.max(...pages)}` : `page ${pages[0]}`;
  setStatus(`Imported ${placed} page${placed === 1 ? "" : "s"} of art onto ${range}`
    + (added ? `, ${added} page${added === 1 ? "" : "s"} added` : "")
    + (failed ? `, ${failed} could not be read` : "")
    + (skipped ? `, ${skipped} skipped (PDF/unsupported)` : "") + ".");
}
