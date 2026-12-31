/* Shared per-render context bag for the editor modules.
   Editor.tsx assembles one plain `ed` object per render; extracted plain
   functions (NOT components — reconciliation output is identical) receive
   it as their first argument. */
import type React from "react";
import type { Assets, BalloonEl, Doc, El, FillStyle, GradStop, ImageEl, Page, PanelEl, SavedLayout, TextEl, TextStyle } from "@/lib/model";
import type { ImageFormat } from "@/lib/exportPng";
import type { BalloonPreset, ProjectMeta, ProofMatch } from "./textHelpers";
import type { TuckAsk } from "./tuck";
import type { TextAsk } from "./askText";

type SetState<T> = React.Dispatch<React.SetStateAction<T>>;

export type TabKey = "layouts" | "inspector" | "layers" | "photos" | "library" | "proof";

/* collaboration on a shared book (see /api/projects/[id]/collab) */
export interface CollabComment {
  id: string; pageIndex: number; x: number; y: number; body: string;
  resolved: boolean; createdAt: string; authorId: string;
  author: { name: string };
}
export interface CollabReview {
  id: string; requestedBy: string; status: string; note: string | null;
  closedBy: string | null; createdAt: string; closedAt: string | null;
}
export interface CollabState {
  role: "owner" | "letterer" | "editor";
  me: string;
  owner: { name: string; email: string } | null;
  shares: { id: string; role: string; name: string; email: string }[];
  /* invitations not accepted yet (the owner's view only) */
  invites?: { id: string; email: string; role: string }[];
  comments: CollabComment[];
  reviews: CollabReview[];
}
export type ExportFmt = ImageFormat | "pdf" | "cbz";
export type ExportScope = "current" | "all" | "range";
/* live export progress — drives the progress-bar overlay. total 0 means
   "busy but size unknown" (indeterminate sweep, e.g. while artwork loads). */
export interface ExportProgress { label: string; done: number; total: number }
export type StyleClip = Partial<TextStyle> & { fill?: FillStyle; stroke?: string; strokeW?: number };

export interface EditorCtx {
  demo: boolean;
  /* current document / selection (per render) */
  doc: Doc | null;
  page: Page | null;
  selId: string | null;      // the primary — what the format bar speaks to
  selIds: string[];          // everything picked, primary last
  selEl: El | null;
  selEls: El[];
  editingId: string | null;
  zoom: number;
  status: string;
  pageIndex: number;

  /* long-lived refs */
  docRef: React.RefObject<Doc | null>;
  assetsRef: React.RefObject<Assets>;
  histRef: React.RefObject<string[]>;
  hIndexRef: React.RefObject<number>;
  pageIndexRef: React.RefObject<number>;
  pendingLockRef: React.RefObject<Set<string>>;
  /* pull one page's artwork from the local store (the boot/page-change
     loader) — opening a book must call it for the page it lands on */
  loadPageArt: (pi: number) => Promise<void>;
  /* the scroll container and the on-screen page box — what is in VIEW
     (viewSpot.ts), so new elements land where the letterer is looking */
  areaRef: React.RefObject<HTMLDivElement | null>;
  pageDivRef: React.RefObject<HTMLDivElement | null>;
  panelImageTarget: React.RefObject<string | null>;
  aidRef: React.RefObject<number>;
  activeStyleRef: React.RefObject<string>;
  /* balloon / caption-box colorway names for newly created shapes */
  activeShapeRef: React.RefObject<{ balloon: string; box: string }>;
  styleClipRef: React.RefObject<StyleClip | null>;
  /* the last highlighted word-range while editing lettering, as character
     offsets — B/I/U re-find the words in the runs model through this even
     after the click that pressed the button blurred the editor (tablet taps
     and menu clicks kill the DOM selection before the handler runs) */
  selRangeRef: React.RefObject<{ id: string; start: number; end: number } | null>;
  clipboardRef: React.RefObject<El[] | null>;
  customFontIdsRef: React.RefObject<Record<string, string>>;
  fileImageRef: React.RefObject<HTMLInputElement | null>;
  filePanelImageRef: React.RefObject<HTMLInputElement | null>;
  fileOpenRef: React.RefObject<HTMLInputElement | null>;
  /* Insert → Import Art Pages… (a folder of numbered page scans) */
  fileArtPagesRef: React.RefObject<HTMLInputElement | null>;
  /* File → Import Lettering & Styles… (merge a lettering-only .lmc) */
  fileLetteringRef: React.RefObject<HTMLInputElement | null>;
  fileFontRef: React.RefObject<HTMLInputElement | null>;
  fileStampRef: React.RefObject<HTMLInputElement | null>;

  /* core callbacks living in Editor.tsx */
  force: () => void;
  commit: () => void;
  autosave: () => void;
  autosaveSoon: () => void;
  showGradMaker: boolean;
  setShowGradMaker: SetState<boolean>;
  /* the reader's saved gradients — read in the component, since the render
     helpers below are plain functions and cannot hold hooks */
  myGrads: { name: string; stops: GradStop[] }[];
  bumpGrads: () => void;
  /* id of the lettering whose envelope handles are showing */
  warping: string | null;
  setWarping: SetState<string | null>;
  /* id of the joined balloon whose connector tilt axis is showing
     (revealed by double-clicking the connector handle) */
  tiltConn: string | null;
  setTiltConn: SetState<string | null>;
  stampQuery: string;
  setStampQuery: SetState<string>;
  undo: () => void;
  redo: () => void;
  setStatus: (msg: string) => void;
  /* STYLES sidebar */
  styleTab: "letter" | "balloon" | "box";
  setStyleTab: (t: "letter" | "balloon" | "box") => void;
  activeStyle: string;
  setActiveStyle: (name: string) => void;
  activeShape: { balloon: string; box: string };
  setActiveShape: (tab: "balloon" | "box", name: string) => void;
  select: (id: string | null, additive?: boolean) => void;
  selectAllOnPage: () => void;
  /* prompt the browser's PWA install (or explain how, per platform) */
  installApp: () => void;
  /* already installed on this machine → the install button hides */
  appInstalled: boolean;
  /* browser-specific install instructions (no native prompt available) */
  showInstallHelp: boolean;
  setShowInstallHelp: SetState<boolean>;
  /* first run installed: "make .lmc files open here" walkthrough */
  showAssocHelp: boolean;
  setShowAssocHelp: SetState<boolean>;
  /* Help → Keyboard Shortcuts (a styled dialog, not a browser alert) */
  /* Help → Report a bug… (Sentinel) */
  showBugReport: boolean;
  setShowBugReport: SetState<boolean>;
  showShortcuts: boolean;
  setShowShortcuts: SetState<boolean>;
  /* the live selection / editing ids — the per-half ctx copies on the
     spread canvas blank out `selIds`/`editingId`, so handlers that must
     see the REAL state (carried copies, cross-page presses) read these */
  selIdsRef: React.RefObject<string[]>;
  editingIdRef: React.RefObject<string | null>;
  /* Window menu: per-panel visibility (persisted per browser) */
  winHide: { left: boolean; right: boolean; tray: boolean; format: boolean };
  toggleWindow: (k: "left" | "right" | "tray" | "format" | "all") => void;
  /* open the "+ Page" chooser (before/after the current page) — every
     add-page affordance (sidebar button, toolbar, Insert menu) uses it */
  setAskAddPage: (v: boolean) => void;
  setSelId: SetState<string | null>;
  setEditingId: SetState<string | null>;
  finishEditing: () => void;
  mutateSel: <T extends El>(mut: (el: T) => void, final?: boolean) => void;
  /* type-filtered variants: a mixed selection skips the elements the
     control does not apply to instead of throwing on a missing field */
  mutateText: (mut: (el: BalloonEl | TextEl) => void, final?: boolean) => void;
  mutateBalloon: (mut: (el: BalloonEl) => void, final?: boolean) => void;
  mutateLettering: (mut: (el: TextEl) => void, final?: boolean) => void;
  mutateArt: (mut: (el: PanelEl | ImageEl) => void, final?: boolean) => void;
  mutatePanel: (mut: (el: PanelEl) => void, final?: boolean) => void;
  setSelIds: SetState<string[]>;
  startDrag: (
    e: React.PointerEvent, el: El,
    mode: "move" | "resize" | "rotate" | "tail" | "bow" | "tilt" | "envelope" | "panArt", handle?: string,
  ) => void;
  pagePoint: (e: { clientX: number; clientY: number }) => { x: number; y: number };
  fitZoom: (forceFit: boolean) => void;
  /* enter Tuck Back trace mode (requires lettering, balloon or text box selected) */
  startTuck: (tool?: "lasso" | "pen") => void;
  /* discard live, uncommitted changes (back to the current history entry) */
  revertLive: () => void;
  /* spread canvas: the page a current-page-local x falls on, and the x
     shift into that page's own coordinates */
  resolveSpreadTarget: (cx: number) => { idx: number; shift: number };
  /* Instaction: arm the same trace tool to draw action lines around an object */
  startInstaction: () => void;
  /* Trim Up: lasso strokes of the selected Instaction burst to remove them */
  startTrimUp: () => void;
  tracePurpose: "tuck" | "action" | "trim";
  /* which Tuck Back trace tool is armed: magnetic lasso or pen path
     (picked by press-and-holding the toolbar's Tuck Back button) */
  tuckTool: "lasso" | "pen";
  setTuckTool: (t: "lasso" | "pen") => void;
  /* the adjustment layer whose slider dialog is open (double-click it in
     Layers, or it opens as soon as a tool adds one) */
  adjustEdit: string | null;
  setAdjustEdit: SetState<string | null>;
  /* the toolbar's white selection arrow: drop every modal tool (pen,
     shapes, Tuck Back, sketch, note pinning) back to the normal mouse */
  resetTools: () => void;
  /* the traced cutout awaiting confirmation, and its controls */
  tuckAsk: TuckAsk | null;
  setTuckAsk: SetState<TuckAsk | null>;
  retuneTuck: (patch: Partial<TuckAsk>) => void;
  runTuckAuto: () => void;
  applyTuck: (t: TuckAsk) => void;
  rebuildThumbs: () => void;
  /* one page's rail thumbnail, with its art pulled from the store as needed */
  thumbOf: (pi: number) => Promise<string>;
  /* set by the Cancel button on the export progress bar; checked between pages */
  exportCancelRef: React.RefObject<boolean>;
  /* fetch a custom font's bytes on demand (see useFontsStamps) */
  ensureCustomFont: (key: string) => Promise<boolean>;
  reseedAids: () => void;
  setThumbs: SetState<Record<number, string>>;
  setPageIndex: SetState<number>;
  setUserZoomed: SetState<boolean>;
  setZoom: SetState<number>;
  bumpFonts: () => void;
  registerRuntimeFont: (rec: { key: string; label: string; family: string; data: string }) => Promise<void>;
  savePresets: (next: BalloonPreset[]) => void;

  /* UI state + setters */
  tab: TabKey;
  setTab: SetState<TabKey>;
  /* switch to a right-panel tab AND make sure the panel is showing — every
     "go to X" entry point uses this, so none of them can no-op on a phone
     or after Window → Hide Inspector Panel */
  showTab: (k: TabKey) => void;
  layoutCat: number;
  setLayoutCat: SetState<number>;
  /* user-saved custom page layouts — the "My Layouts" category (persisted
     per browser; the setter writes through to localStorage) */
  myLayouts: SavedLayout[];
  setMyLayouts: (next: SavedLayout[]) => void;
  autoLock: boolean;
  setAutoLock: (v: boolean) => void;
  projects: ProjectMeta[] | null;
  setProjects: SetState<ProjectMeta[] | null>;
  current: { id: string; name: string } | null;
  setCurrent: SetState<{ id: string; name: string } | null>;
  dbError: string | null;
  setDbError: SetState<string | null>;
  presets: BalloonPreset[];
  proof: { busy: boolean; error: string | null; matches: ProofMatch[] } | null;
  setProof: SetState<{ busy: boolean; error: string | null; matches: ProofMatch[] } | null>;
  drawMode: boolean;
  setDrawMode: SetState<boolean>;
  /* "Draw Your Own Panel" tools (Layouts tab): the pen, and the one-drag
     rectangle/oval/circle marquees */
  penMode: boolean;
  setPenMode: SetState<boolean>;
  shapeMode: "rect" | "oval" | "circle" | null;
  setShapeMode: SetState<"rect" | "oval" | "circle" | null>;
  tailAsk: string | null;
  setTailAsk: SetState<string | null>;
  textAsk: TextAsk | null;
  setTextAsk: SetState<TextAsk | null>;
  ctxMenu: { x: number; y: number; id: string } | null;
  setCtxMenu: SetState<{ x: number; y: number; id: string } | null>;
  setShowSetup: SetState<boolean>;
  showExport: boolean;
  setShowExport: SetState<boolean>;
  /* real-time progress for EVERY export path (image loop, PDF, CBZ,
     export-all, .lmc packing) — non-null while an export runs */
  exportProgress: ExportProgress | null;
  setExportProgress: SetState<ExportProgress | null>;
  exportFmt: ExportFmt;
  setExportFmt: SetState<ExportFmt>;
  exportScope: ExportScope;
  setExportScope: SetState<ExportScope>;
  exportDpi: number;
  setExportDpi: SetState<number>;
  letteringOnly: boolean;
  setLetteringOnly: SetState<boolean>;
  exportCropMarks: boolean;
  setExportCropMarks: SetState<boolean>;
  exportFrom: number;
  setExportFrom: SetState<number>;
  exportTo: number;
  setExportTo: SetState<number>;
  showFind: boolean;
  setShowFind: SetState<boolean>;
  findText: string;
  setFindText: SetState<string>;
  replaceText: string;
  setReplaceText: SetState<string>;
  findCase: boolean;
  setFindCase: SetState<boolean>;
  showSafe: boolean;
  setShowSafe: SetState<boolean>;
  spread: boolean;
  setSpread: SetState<boolean>;
  /* print view: facing pages join at the spine, inner bleeds dropped */
  spreadPrint: boolean;
  setSpreadPrint: SetState<boolean>;
  /* the page's trim rect — the bleed line is a hard border for word
     balloons, text boxes, lettering and stamps in EVERY view (each item
     kind runs its own crossing test in renderEls); art is exempt */
  bleedClip: { x0: number; y0: number; x1: number; y1: number } | null;
  /* Two-up: BOTH pages are live on ONE shared canvas — everything on
     either page is directly editable, no switching. Each entry is a page
     index with its x-offset in the shared canvas (page units); a single
     entry at offset 0 in single-page view. */
  spreadLayout: { idx: number; off: number }[];
  spreadOffX: (i: number) => number;
  /* collaboration: the cloud book's team, comments and review passes
     (null until the open project lives in the Library) */
  collab: CollabState | null;
  reloadCollab: () => void;
  commentMode: boolean;
  setCommentMode: SetState<boolean>;
  showTeam: boolean;
  setShowTeam: SetState<boolean>;
  openCommentId: string | null;
  setOpenCommentId: SetState<string | null>;
  composer: { pageIdx: number; x: number; y: number } | null;
  setComposer: SetState<{ pageIdx: number; x: number; y: number } | null>;
  showScript: boolean;
  setShowScript: SetState<boolean>;
  scriptText: string;
  setScriptText: SetState<string>;
  stampOpen: boolean;
  setStampOpen: SetState<boolean>;
  showFill: boolean;
  setShowFill: SetState<boolean>;
  showStroke: boolean;
  setShowStroke: SetState<boolean>;
  showTextColor: boolean;
  setShowTextColor: SetState<boolean>;
  openMenu: string | null;
  setOpenMenu: SetState<string | null>;
  customStamps: { id: string; url: string; serverId?: string }[];
  setCustomStamps: SetState<{ id: string; url: string; serverId?: string }[]>;
}
