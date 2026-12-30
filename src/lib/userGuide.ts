/* The LetterMyComic user guide — single source of truth.
   Rendered at /guide (linked from the editor's Help menu) and exported to
   docs/USER-GUIDE.md by scripts/build-user-guide.js. Same block shapes as
   the blog: h = sub-heading, p = paragraph, ul = bullet list. */

export interface GuideBlock { h?: string; p?: string; ul?: string[] }
export interface GuideSection { id: string; title: string; blocks: GuideBlock[] }

export const GUIDE_TITLE = "LetterMyComic User Guide";
export const GUIDE_INTRO =
  "Everything in the studio, one feature at a time. LetterMyComic runs entirely in your browser — " +
  "nothing to install, no plugins, no generative AI anywhere: nothing on your page is generated, and " +
  "your pages are never used to train anything. Work autosaves continuously as you go.";

export const GUIDE_SECTIONS: GuideSection[] = [
  {
    id: "getting-started",
    title: "Getting started",
    blocks: [
      { p: "Found something broken? Help → Report a bug… sends your description with the app version, which form of the app you are in, device and document stats, the app's own error log and, if you allow it, a picture of the page — all listed on the form before you send. Outside the studio, use Report a bug in the site footer." },
      { p: "Create an account and the full studio opens at lettermycomic.com/app. Demo mode lets you try every tool; a subscription unlocks saving to your library, printing and print-ready export." },
      { p: "Your work saves itself: every change autosaves to the browser, and Save (Ctrl+S) writes the project to your online library so it follows you across devices. File → Save As… writes a real .lmc project file to disk, desktop-app style — double-clicking an .lmc file opens it straight into the studio once LetterMyComic is installed as an app." },
      { ul: [
        "File → New Document starts a fresh book.",
        "The Library tab (right panel) lists every saved project with thumbnails — open, save-as-copy, export or delete from there.",
        "File → Open Project File… imports an .lmc from disk; Export file writes one out.",
      ] },
    ],
  },
  {
    id: "workspace",
    title: "The workspace",
    blocks: [
      { p: "The studio is laid out like the classic desktop lettering tools: a menu bar and toolbar across the top, a format bar for type, the balloon tray along the bottom, the page in the middle, and a tabbed panel on the right (Layouts, Inspector, Layers, Proof, Photos, Library)." },
      { p: "The status bar explains what the studio is doing and offers smart contextual tips while you work. Right-click anything on the page for a context menu with the actions that matter to it." },
    ],
  },
  {
    id: "views",
    title: "Views: single page, spread, print",
    blocks: [
      { p: "View → Single Page View shows one page at a time. Two-Page Spread View puts both facing pages on ONE live canvas — everything on either page is editable without clicking back and forth, and drags, lassos and sketches sweep freely across the spine. Two-Page Print View joins the facing pages at their trims, exactly as the printed spread will read." },
      { ul: [
        "Zoom with Ctrl+= / Ctrl+-, fit the page (or the whole spread) with Ctrl+0.",
        "On tablets, pinch the empty workspace with two fingers to zoom, anchored under your fingers.",
        "PageUp / PageDown step through pages; the filmstrip on the left jumps anywhere.",
      ] },
    ],
  },
  {
    id: "pages",
    title: "Pages, paper and guides",
    blocks: [
      { p: "File → Page Setup… picks the paper: standard comic (6.625×10.25 with a 0.125in bleed, the default), manga sizes, US and international paper, or custom dimensions — all at print resolution. The page size is the trim, where the blade lands; the bleed is added outside it on every edge, so the sheet in the file (and the PDF page) is page + 2 × bleed. Changing the sheet keeps the content centered. View → Show Safe Area draws the trim (bleed line) and safe-area guides." },
      { p: "Insert → New Page adds pages (the toolbar and filmstrip can too); Duplicate Page copies one wholesale, and pages reorder from the filmstrip. Right-click any page thumbnail in the Pages panel for a menu that acts on that page: go to it, add a page before or after, duplicate, move up or down, or delete it (Undo brings a deleted page back)." },
      { p: "File → Export Lettering & Styles… writes a .lmc of the book WITHOUT its page art: balloons, captions, lettering, action lines, panel frames (as empty masks), stamps, Tuck Back cutouts and the book's saved styles — small enough to email, and it opens like any project file. File → Import Lettering & Styles… merges such a file onto the open book, page for page (pages are added as needed), and adds its saved styles by name; the art already here is left alone. A PDF export is the full sheet with its bleed, no crop marks unless you tick them, at exactly the page size in Page Setup: the PDF's MediaBox is the sheet, its TrimBox the trim inside it, so a layout app set up at either sheet or trim size places the pages without a size mismatch. Edit → Lock Art All Pages locks every picture and art-filled panel frame on every page in one go, so the art never slides under a drag while you letter. Edit → Clear Art… strips the page art from every page — locked or not, after a confirmation — and keeps everything else, so a lettered book can be re-used on new art." },
      { p: "Import Art Pages… (File or Insert menu) takes a whole folder of page scans at once. The number in each file name decides its page — page03.png, SW3_07.jpg, 012.tif, P2-_7.png — so files land on pages 3, 7 and 12, and the book grows to hold them. The numbers are read across the whole batch: the digit run that changes from file to file is the page, and a run that is the same in every name (a series or issue code like P2- or SW3_) is just a prefix; files without a number follow in name order. Each picture is scaled so its left and right edges meet the page's exactly and centered vertically (a taller scan overhangs into the bleed), placed behind any lettering already on the page." },
    ],
  },
  {
    id: "panels",
    title: "Panels and artwork",
    blocks: [
      { p: "The Layouts tab applies classic panel grids — pick a category and click a layout; balloons, lettering and images on the page are kept. Panels are also elements in their own right: draw one from the tray, resize it, give it a border and a fill." },
      { h: "Auto panel detection" },
      { p: "Already have the page drawn? Right-click the artwork → Detect Panels From Art (also in the Layouts tab and Insert menu). The studio reads the art's gutters and lays transparent panel frames over the panels it finds — restyle or delete any of them. It works best with clear gutters between panels." },
      { h: "Importing art" },
      { p: "Import photos and artwork in PNG, JPG, WebP, GIF, AVIF, BMP, SVG, TIFF or PDF — from the Photos tab, Insert → Image…, or by dropping files straight onto the page. Select a panel first and a clicked photo fills it (cover-cropped); filters (B&W, sepia, vivid, faded, noir) apply per image. Instant Alpha removes flat backgrounds from a stamp or logo." },
      { h: "Position the picture in its frame" },
      { p: "A filled panel crops the art to fit automatically, centered. To choose which part shows: select the panel and open Inspector → Picture in frame — the Across and Down sliders pan the crop, Zoom punches in tighter (up to 3×), and Reset position returns to the automatic center. Faster by hand: hold Alt and drag the panel and the PICTURE slides inside the frame instead of the frame moving. Both are also one right-click away: Position Picture In Frame… in the context menu. The same controls appear on plain image elements, and everything pans identically in exports and print." },
      { p: "Page art is the ONLY thing allowed past the bleed line — balloons, text and stamps clip hard at the trim (see The bleed line below)." },
    ],
  },
  {
    id: "balloons",
    title: "Word balloons",
    blocks: [
      { p: "Balloons are the heart of the studio. The tray offers speech, thought, shout, burst, whisper, caption, and more; double-click any balloon to type. Balloons auto-fit their dialogue as you type, and Arrange → Fit Balloon to Text re-hugs one on demand." },
      { h: "Tails" },
      { p: "Drag the orange tail handle to aim the tail at the speaker; drag the red mid-handle to bend it. Captions and rounded boxes have no tail. Sketched custom balloons can carry a drawn tail, a speech taper or a thought-bubble trail." },
      { h: "Joining balloons" },
      { p: "Drop one balloon's tail inside another and they JOIN: connected by an open band, the way hand-inked dialogue chains are drawn. The band is open into both bubbles — no outline crosses the junctions — and its two edges stay parallel. Joined balloons share fill and gradient chain-wide, melt into one shape when they overlap, and separate cleanly. Chains join in any order, in either direction; right-click → Detach Balloon undoes a join. Right-click → Hide Tail removes a balloon's tail (a tailless bubble for a floating thought or a caption-like aside); Show Tail brings it back at the default reach." },
      { h: "Custom shapes" },
      { p: "The Sketch tool on the toolbar lets you draw a balloon outline by hand in one stroke — it is smoothed, closed and turned into a real balloon, keeping a tail if you drew one." },
      { h: "Styles and presets" },
      { p: "The Styles panel applies whole colorways; right-click → Save Style captures a balloon's look (or a lettering style) for reuse book-wide, and saved balloon presets restore shape + style together." },
    ],
  },
  {
    id: "lettering",
    title: "Text and display lettering",
    blocks: [
      { p: "Text boxes hold captions and credits; Lettering is display type for titles and sound effects. Both use the studio's 150+ comic fonts (Insert → Import Custom Font… adds your own), with per-word bold, italic and underline exactly as emphasis is done on the printed page. Dialogue follows comic grammar automatically, including the crossbar-I rule: with Crossbar “I” on, only the personal pronoun — I, I'm, I'll, I've — gets the crossbar, and IT, ICE and BIG keep the plain stroke (Blambot's Comic Book Grammar & Tradition); switch it to Every I for houses that cross them all. Format → Crossbar I … (whole book) sets the rule for every balloon and caption on every page at once and makes it the default for new ones; sound effects and display lettering are left plain, and the Inspector's Crossbar “I” choice still overrides it per item." },
      { h: "Warping" },
      { p: "Lettering warps two ways: arc/bend controls in the format bar, and the envelope warp tool — red dots on the corners and edges that you pull to reshape the word like taffy. Both work identically on the spread canvas, rotated or not." },
      { h: "Fills, outlines, glows" },
      { p: "Words in a balloon wrap to its oval, the way hand lettering does: short lines at the top and bottom, the longest across the middle, with the same margin all the way round — on the single-page and spread canvases, in thumbnails and in every export alike (the lines are laid out by one routine, so screen and print break identically). While you are typing, the words sit in a plain block and settle into the oval the moment you click away. Letters take solid colors, two-color and multi-stop gradients, textures and halftones; outlines have their own width and color; brush edges and glows finish the look (the two glow buttons in the format bar open a picker: one for the lettering, one that halos the speech bubble itself) — the Lightning glow adds forked purple bolts crackling off the letter edges, and Soft/Normal/Strong/Blazing sets how far they reach. Nearly 100 ready lettering styles apply from the Styles panel." },
      { h: "Custom colors and the eyedropper" },
      { p: "Every color palette (stroke, fill, text color) ends with Custom color…, which opens the studio's own color picker: a spectrum square, hue bar, hex field, basic and recent swatches, and a new-over-old swatch to compare. It stays open until OK, Cancel or Escape so you can try colors. Its Eyedropper button picks a color straight off the page: move over the art and the selected lettering or balloon previews that color live, click to keep it, Escape to put the old color back. It samples exactly what you see — artwork, balloon fills, lettering — on both the single-page and spread canvases, in every browser." },
      { h: "Stamps" },
      { p: "Insert → Stamps… opens a searchable library of ready SFX word art; Import Custom Stamps… adds your own PNGs. A stamp follows the LETTERING rules at the bleed line — right-click an imported image → Clip At Bleed (Stamp) marks it as one." },
    ],
  },
  {
    id: "instaction",
    title: "Instaction: action lines around anything",
    blocks: [
      { p: "Instaction draws hand-inked action lines around any object on the page. Click the toolbar's Instaction button (or Arrange → Instaction…), then draw around the object — the same magnetic lasso as Tuck Back, so the line snaps to the art's edges; hold Alt for freehand, or press-and-hold the Tuck Back button to switch to the pen. When the loop closes, a burst of strokes appears around the outline and the Inspector opens." },
      { ul: [
        "Burst sends tapered strokes outward from the object; Focus runs lines in from the box edges and tapers them to a point at the object (the manga focus-line look).",
        "Lines, Length, Gap, Weight and Jitter shape the burst; Spread and Direction turn the ring into a fan pointing one way; Ink sets its color; Shuffle re-rolls the hand jitter for a fresh set. With the lines selected, press and hold the toolbar's Instaction button (or right-click it) for the same controls in a popup, without opening the Inspector.",
        "Resize the box to grow or shrink the whole effect — the strokes scale with it. The lines count as page art: they may run into the bleed and export at full resolution in every format.",
      ] },
    ],
  },
  {
    id: "tuck",
    title: "Tuck Back: lettering behind the art",
    blocks: [
      { p: "Tuck Back slips a sound effect behind foreground artwork so it reads like it was painted there. Choose Arrange → Tuck Back… (or the toolbar button), then drag around the foreground shape. Nothing has to be selected first: the cutout lands in front of whatever it overlaps — live SFX lettering, an SFX picture or stamp, a balloon, a caption. If an SFX picture is selected, it is never mistaken for the art to cut. The lasso is a magnetic pen: it snaps to the art's own edges as you trace — hold Alt to draw freehand. The enclosed art becomes a cutout sitting above the lettering." },
      { ul: [
        "The dialog also offers a brightness cut and an on-device segmentation model (MobileSAM, Apache-2.0 — runs entirely in your browser, no cloud) for one-click cutouts.",
        "On the spread, a trace can sweep across the spine and cut the facing page's artwork too.",
        "Cutouts are ordinary images afterwards — move, restyle or delete them like anything else.",
      ] },
    ],
  },
  {
    id: "bleed",
    title: "The bleed line and facing pages",
    blocks: [
      { p: "The bleed line (trim) is a hard border for word balloons, text boxes, lettering and stamps: no part of them is ever visible past it, in any view or export. Only page art may live in the bleed. An item that has slid (all but) entirely past the line — off the page edge, where the editor no longer shows it — draws nothing at all rather than a hairline; Edit → Select Items Past the Bleed Line finds such strays so you can delete them or drag them back, and Edit → Gather Items at the Bleed Line (Ctrl+Shift+G) moves everything with less than 80% of itself inside the line — joined partners included — to the middle of the page, selected and ready to place; an item that merely grazes the line stays put." },
      { p: "Whatever part of those items crosses the SPINE-side bleed line continues on the facing page, starting at that page's bleed line — the studio clips the near side and renders the remainder across the spread automatically (autoclipping self-replication), keeping the exact style, warp and Tuck Back. In single-page view a warning tip appears when a drag would carry an item onto the next page, so it never happens by mistake." },
    ],
  },
  {
    id: "scripts",
    title: "Scripts, proofing and text tools",
    blocks: [
      { ul: [
        "Insert → Import Script → Balloons… breaks a whole comic script into balloons automatically, page by page. Afterwards Ctrl+\\ (Fit to Text) with nothing selected fits every balloon on the page to its words, scaling each tail down with its balloon; press it again and the tails reset to the default length in the direction they point. Open a Word (.docx) or plain-text script straight from the dialog or paste it in. It reads PAGE and PANEL headers (including “Page 1, Panel 2” on one line), CHARACTER: lines and screenplay-style names, balloon kinds written into the label (“Puppet’s Narration:” is a caption, “Puppet Thought Balloon:” a thought balloon), (out of panel) and (secondary) cues, (thought)/(whisper)/(radio) cues, CAPTION: and TEXT BOXES blocks, SFX: lines, boxed headers like [PAGE 1] with LAYOUT: notes, quoted dialogue with trailing [earpiece] or [whispering] delivery notes, thoughts written *between asterisks*, and full artist scripts where only the lines under DIALOGUE: are balloons — SHOT:, LIGHTING:, “Wide shot:” camera directions, notes to the artist, scene sluglines and character descriptions are left out, quotation marks are dropped and “None.” lines are skipped. When the script is revised after lettering, open the same dialog and press Update existing balloons instead: the whole book is updated at once (the script's PAGE n is the book's page n, whatever page is open), and each line is matched to the balloon, caption or SFX already on its page by how alike the words are, and only the words change — every balloon stays exactly where it is, locked or not, and grows only if the new line needs more room. Lines with no balloon are added below the last matched one; balloons with no line are left alone and counted.",
        "The Proof tab checks every balloon and lettering item with LanguageTool (free & open source); typos get red underlines while you type.",
        "Edit → Find & Replace… searches every balloon and lettering item in the whole book.",
        "Arrange → Balance Line Breaks evens out a balloon's rag the way letterers break dialogue by hand.",
      ] },
    ],
  },
  {
    id: "layers",
    title: "Layers, selection and arranging",
    blocks: [
      { p: "Every item you place is its own layer — the Layers tab lists them front-to-back with reorder and lock buttons. New items lock automatically when you click away (toggle Auto-lock in the Layers tab); right-click → Unlock or the 🔒 button frees one." },
      { ul: [
        "Ctrl+click adds items to a selection; Ctrl+A selects the page; dragging any member moves the whole convoy.",
        "Arrange offers forward/backward ordering, rotation (Shift snaps 15°), flips, centring, and align for multi-selections.",
        "Arrow keys micro-nudge for print-precise placement; Shift+arrows nudge farther.",
      ] },
    ],
  },
  {
    id: "collaboration",
    title: "Working together",
    blocks: [
      { p: "File → Share & Review… opens the team dialog. Share a book by email address with one of two roles: a LETTERER can edit the pages; an EDITOR gets a review view — they can read everything and leave notes, but not change the pages. Shared books appear in the collaborator's library marked 👥." },
      { h: "Comment notes" },
      { p: "The Note tool (📌 on the toolbar) drops numbered comment pins anywhere on the page — on either canvas. Click a pin to read the thread, resolve it or delete it. Everyone on the book sees the same pins." },
      { h: "Review passes" },
      { p: "When the lettering is ready, request a review pass from the team dialog. The editor approves it or requests changes with a note — the pass history stays with the book, so letterer and editor always know where things stand." },
    ],
  },
  {
    id: "export",
    title: "Saving, exporting and printing",
    blocks: [
      { p: "Export (Ctrl+E) renders print-ready pages: PNG, JPG or TIFF at full print resolution, PDF with crop and bleed marks for the printer, or CBZ for digital readers. A lettering-only export writes transparent overlays to hand back to the artist. Printing (Ctrl+P) is WYSIWYG with the editor — including the joined two-page print spread." },
      { p: "Everything you see in the editor is exactly what exports: balloon geometry, warps, gradients, Tuck Back and the bleed-line rules are shared between the live canvas and the export renderer." },
    ],
  },
  {
    id: "tablets",
    title: "Tablets, pens and the installed app",
    blocks: [
      { p: "LetterMyComic is pen-first on iPad and Android tablets. Palm rejection is automatic: while a stylus is near the screen, stray finger and palm touches can't start a drag, bend a lasso stroke or pinch the page. Handles grow to fingertip size on touch screens, and two-finger pinch zooms the workspace." },
      { p: "File → Install as App… installs the studio as a real app (Add to Home Screen on iPad). Installed, it opens .lmc project files from your file manager, works from the dock, and keeps the whole studio available like any native app." },
    ],
  },
  {
    id: "shortcuts",
    title: "Keyboard shortcuts",
    blocks: [
      { ul: [
        "Selecting — Ctrl+A select all · Ctrl+Shift+A deselect · Ctrl+click add/remove one · Tab / Shift+Tab step through · Esc deselect or finish editing",
        "Adding — B balloon · T text · L lettering · P panel",
        "Editing — Ctrl+Z / Ctrl+Y undo, redo · Ctrl+D duplicate · Ctrl+C/X/V copy, cut, paste · Del delete · Ctrl+L lock, Ctrl+Shift+L unlock",
        "Arranging — Ctrl+[ / Ctrl+] center horizontally / vertically · Ctrl+Shift+] to front, Ctrl+Shift+[ to back · Ctrl+\\ fit balloon to text",
        "While dragging — Shift keeps proportions resizing and snaps 15° rotating · Alt ignores snapping",
        "Text — double-click to edit · Ctrl+B / Ctrl+I bold or italic the selected words",
        "Pages & view — PageUp / PageDown pages · Ctrl+Shift+N duplicate page · Ctrl+= / Ctrl+- zoom · Ctrl+0 fit",
        "File — Ctrl+S save · Ctrl+Shift+S save as · Ctrl+E export · Ctrl+P print",
      ] },
    ],
  },
];
