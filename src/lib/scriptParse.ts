/* Comic-script parser: turns a pasted script into balloon/caption/SFX items
   with page + panel structure. It understands the shapes real scripts take:

     PAGE ONE / PAGE 3 - SPLASH / PAGES 19-20      page headers (digits or words)
     PANEL 2 / Panel 4 (inset) / 3.               panel headers
     JANE: We shouldn't be here.                   inline dialogue
     JANE (whispering): Too late.                  parenthetical cue
     JANE                                          screenplay style — speaker,
     (thought)                                     optional cue line,
     He's lying.                                   dialogue on the next line(s)
     1. JANE: ...  /  JANE (2): ...                numbered balloons
     CAPTION: Later…  /  CAP: / NARRATION: / TITLE: caption boxes
     SFX: KRAKKA-THOOM  /  FX:  /  KRAKOOM!        sound effects (bare caps
                                                   onomatopoeia lines too)
     JANE (CONT'D): / (LINK) / (LINKED)            joins to the previous balloon
     JANE (OFF): / (O.P.) / (OFF PANEL)            off-panel speech
     DIALOGUE:                                     "full artist script" blocks:
     JANE: "Hi."                                   only lines under DIALOGUE:
     SFX: kkkk (radio click)                       are balloons; SHOT:,
                                                   LIGHTING:, FREYA: (her
                                                   description) and the like
                                                   are art notes and skipped
     TEXT BOXES (black, white text):               caption blocks — each
     Upper left: "Year 78 of the Reich."           labelled line is a box
     [PAGE 1] / **PANEL 2** / (Page 3)             boxed/markdown headers
     Panel 1 (Top third — wide establishing):      panel header with a
                                                   layout note
     LAYOUT: … / TIME CUT: … / THE LIGHT: …        description labels
     Josh: "You're cold."  [earpiece]              quoted dialogue with a
     Mary Jo: "…"  [barely above a whisper]        trailing delivery note
                                                   (→ radio / whisper)
     Mary Jo (thought bubble): *Twelve days…*      thoughts in asterisks
     DEAD SEXY / Issue #3 / Written by …           front matter above the
                                                   first page: never copy
   In a script that quotes its dialogue, an unquoted "LABEL: prose" line
   is description and an unquoted sentence under a closed quote is a stage
   direction ("The unfinished sentence fills the room.").

   Kinds map straight onto BalloonKind (plus "sfx" for lettering). Prose
   panel descriptions are skipped; a bare line continues the previous
   balloon only when it follows it directly (no blank line between).
   Surrounding quotation marks are dropped, "None." lines are not items,
   and an SFX's trailing "(engine rumble)" note is stripped. */
import type { BalloonKind } from "./model";

export type ScriptKind = Exclude<BalloonKind, "custom" | "square" | "tv" | "extend" | "rounded"> | "sfx";

export interface ScriptItem {
  kind: ScriptKind;
  text: string;
  speaker: string;
  /* the PAGE the line was written under, and the PANEL within it. Page
     numbers are the script's own — a script that opens on PAGE 5 keeps
     that — so gaps and repeats survive to the caller. */
  page: number;
  panel: number;
  /* explicit (CONT'D)/(LINK): join onto the previous balloon in the panel */
  link?: boolean;
  /* (OFF)/(O.P.): the speaker is off-panel */
  off?: boolean;
}

const WORD_NUM: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40,
  fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const num = (s: string | undefined): number | null => {
  if (!s) return null;
  const t = s.trim().toLowerCase().replace(/-/g, " ");
  /* "1B", "2a" — a lettered sub-panel keeps its number */
  if (/^\d+[a-z]?$/.test(t)) return parseInt(t, 10);
  const parts = t.split(/\s+/);
  let v = 0;
  for (const p of parts) { if (!(p in WORD_NUM)) return null; v += WORD_NUM[p]; }
  return v || null;
};

const NUMBER_WORDS = "one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[ -](?:one|two|three|four|five|six|seven|eight|nine))?";
/* "PAGE 3", "Page 1, Panel 2" (page and panel on one line), "PAGE ONE" */
const pageRx = new RegExp(`^PA?GE?S?\\.?\\s*#?\\s*(\\d+|${NUMBER_WORDS})\\b(?:[\\s,.:;\\-–—/]*(?:PANELS?|PNL|FRAME)\\.?\\s*#?\\s*(\\d+[A-Za-z]?|${NUMBER_WORDS})\\b)?`, "i");
/* A page header, or null. The pattern alone also matched PROSE that opens
   with the word: "Page 3 of the newspaper is visible on the desk." filed
   everything after it under page 3 (and, as the first "header", threw the
   dialogue above it away as front matter); "Page one is missing." moved a
   balloon to page 1. A header is followed by nothing, punctuation, caps,
   a number, or one of a few qualifiers — never by a lowercase sentence. */
function pageHdr(hdr: string): RegExpMatchArray | null {
  const m = hdr.match(pageRx);
  if (!m) return null;
  const rest = hdr.slice(m[0].length);
  if (/^\s+of\s+\d+\s*$/i.test(rest)) return m;                    // "Page 3 of 22"
  if (/^\s+(?!(?:cont|continued|splash|spread|double|full|inset|and|to|thru|through)\b)[a-z]/.test(rest)) return null;
  return m;
}
/* a panel header carries a number, or stands alone / ends in a colon —
   "Frame it and hang it." mid-dialogue is not a panel break */
const panelRx = new RegExp(`^(?:(?:INSET|INSERT|SUB|MAIN|SMALL|LARGE|BIG|WIDE|TALL|SPLASH)[ -]+)?(?:PANELS?|PNL|FRAME)\\.?\\s*#?\\s*(?:(\\d+[A-Za-z]?|[A-Z]|${NUMBER_WORDS})\\b|(?=[:\\-—(]|$))`, "i");
/* "3." alone on a line is a panel number in a lot of scripts */
const barePanelRx = /^(\d{1,2})[.)]$/;
const transitionRx = /^(SCENE|INT\b|EXT\b|CUT TO|FADE (IN|OUT|TO)|SMASH CUT|MATCH CUT|SPLASH\b|DOUBLE[- ]PAGE|SPREAD\b|TITLE PAGE|THE END\b|END\b|CREDITS|TO BE CONTINUED|NO (DIALOGUE|COPY|BALLOONS?)|SILENT)\b/i;
/* ALL-CAPS panel description openers that would otherwise pass for a
   screenplay-style speaker line */
const shotRx = /^(ESTABLISHING|CLOSE|WIDE|MEDIUM|LONG|TWO|EXTREME|HIGH|LOW|OVERHEAD|BIRD'?S|WORM'?S|REVERSE|ANGLE|INSERT|SHOT|CU\b|ECU\b|POV\b|SAME\b|LATER\b|CONTINUOUS|MEANWHILE|MOMENTS LATER|INTERIOR|EXTERIOR|DAY\b|NIGHT\b|DAWN\b|DUSK\b|FLASHBACK|DREAM|BIG PANEL|FULL PAGE|INSET|BACKGROUND|FOREGROUND|BG|FG)\b/i;
/* a shot/transition line is ALL CAPS and either several words or ends in
   punctuation — so a lone name (DAWN, TWO-FACE) stays a speaker, and
   "Later that night…" dialogue is never mistaken for a header */
const isShotLine = (line: string) => {
  if (!(transitionRx.test(line) || shotRx.test(line))) return false;
  if (line !== line.toUpperCase()) return false;
  const words = line.split(/\s+/).length;
  return words >= 2 || /[.:\-—]$/.test(line);
};
/* a stage direction on its own line — "(no balloons)", "(beat)" */
const asideRx = /^\(.*\)$/;
/* CHARACTER (cue): dialogue — speaker may carry a leading balloon number */
/* a NAME word: starts with a capital, then letters, digits, apostrophes,
   periods or hyphens — Spider-Man, McCoy, O'Brien, Dr., DeShawn, Renée */
const NAME_WORD = "[\\p{Lu}][\\p{L}\\p{N}'’.\\-]*";
const lineRx = new RegExp(
  `^\\s*(?:\\d{1,3}[.)]?\\s+)?((?:[\\p{Lu}\\p{N} .,'’&\\-/#]{1,28}?|${NAME_WORD}(?: ${NAME_WORD}){0,3}(?: #?\\d{1,3})?))\\s*(?:\\((\\d{1,3})\\))?\\s*(?:\\(([^)]*)\\))?\\s*(?:\\((\\d{1,3})\\))?\\s*:\\s*(.*)$`, "u");
/* screenplay style: the speaker alone on a line, dialogue below */
const speakerLineRx = /^\s*(?:\d{1,3}[.)]?\s+)?([\p{Lu}][\p{Lu}\p{N} .'’&\-/#]{0,27}?)\s*(?:\((\d{1,3})\))?\s*(?:\(([^)]*)\))?\s*:?\s*$/u;
const SFX_SPEAKER = /^(SFX|S\.?F\.?X\.?|SOUND(?: ?FX| EFFECTS?)?|FX|EFX|SND|ONOMATOPOEIA)$/;
/* "LABEL: prose" lines that describe the ART, never a balloon — a full
   artist script is mostly these */
const DESCRIPTION_SPEAKER = /^(TIME CUT|SMASH CUT|MATCH CUT|JUMP CUT|CUT|INTERCUT|SHOT|SHOTS|LIGHTING|LIGHT|SKY|LANDSCAPE|ENVIRONMENT|ENV|VIEW|HANDS|LAYOUT|LAYOUTS|ACTION|DESCRIPTION|DESC|SETTING|CAMERA|ANGLE|BACKGROUND|FOREGROUND|BG|FG|NOTE|NOTES|ART|ART NOTE|ART NOTES|ARTIST NOTE|ARTIST NOTES|ARTIST|COLOR|COLORS|COLOR|COLORS|COLOR NOTE|COLOR NOTES|COLOR TRANSITION|MOOD|TONE|EXPRESSION|EXPRESSIONS|COSTUME|COSTUMES|WARDROBE|PROPS|PROP|DETAILS|DETAIL|CHARACTERS|CHARACTER|COMPOSITION|KEY ELEMENT|KEY ELEMENTS|VISUAL MOTIF|VISUAL|VISUALS|FOCUS|BEAT|EMOTION|EFFECT|EFFECTS|VFX|REFERENCE|REFERENCES|REF|STAGING|BLOCKING|POSE|POSES|WEATHER|PLACE|TRANSITION|PANEL DESCRIPTION|PANEL DESC|SCENE|MUSIC|SOUND DESIGN|CONTINUITY|INSET|PAGE NOTE|PAGE NOTES|DIALOGUE NOTE|LETTERING NOTE|LETTERING NOTES|LETTERER NOTE|LETTERER|EDITOR|EDITOR NOTE|WRITER NOTE)$/;
/* in-art writing — a poster, a sign, a chyron — is drawn, not lettered */
/* a "label:" that is really a camera direction or a note — "Wide shot:",
   "Over the shoulder shot from the Cloaked Figure's POV:", "Full width
   explosion panel:", "Note to Artist:" */
const DESCRIPTION_WORDS = /\b(SHOT|SHOTS|POV|PULL ?BACK|ANGLE|CLOSE[- ]?UP|CLOSEUP|OVERHEAD|ESTABLISHING|SPLASH|INSET|NOTE|NOTES|ARTIST|COLORIST|COLORIST|LETTERER|EDITOR|PANEL|PANELS|CAMERA|TRANSITION|FLASHBACK|CUT TO)\b/;
const IN_ART_SPEAKER = /\b(POSTER|SIGN|SIGNAGE|SCREEN|CHYRON|MONITOR|BANNER|GRAFFITI|LABEL|PLAQUE|HEADLINE|NEWSPAPER|TATTOO|LOGO)\b.*\bTEXT$|^(CHYRON|POSTER|SIGN|BANNER|GRAFFITI|PLAQUE|HEADLINE)$/;
/* a caption BLOCK header: the boxes follow, one labelled line each */
const CAPTION_BLOCK = /^(TEXT ?BOXES?|CAPTION ?BOXES?|CAPTIONS|BOXES|NARRATION ?BOXES?|NARRATIVE ?BOXES?)\b(?:\s*\([^)]*\))?[^:“”"]*(?::\s*(.*))?$/i;
/* "Large stylized text:" / "Title lettering:" — the next line is lettering */
const LETTERING_CUE = /^[^:“”"]{0,40}\b(text|lettering|title|logo|type)\s*:\s*$/i;
/* "DIALOGUE:" — the gate in a full artist script */
const DIALOGUE_HEADER = /^(DIALOGUE|DIALOG|BALLOONS|LETTERING|COPY|TEXT)\s*:\s*(.*)$/i;
/* the writer saying there is nothing here */
const NOTHING = /^(none|nothing|n\/a|nil|silent|silence|no (dialogue|dialog|sfx|copy|balloons?|text|lettering)|-+|—)\b[.!]*\s*(silent\.?)?$/i;

/* "THE PARKING AREA:", "THE LIGHT:" — a labelled paragraph of description.
   Only labels that END in a scene noun: "THE JOKER:" with a long speech is
   a character talking, and was being thrown away with them. */
const SCENE_LABEL = /^THE\s+(?:[\p{Lu}'’-]+\s+)*(LIGHT|LIGHTS|LIGHTING|FOREGROUND|BACKGROUND|MIDGROUND|BUILDING|ROOM|SCENE|SETTING|SKY|STREET|ROAD|AREA|LOT|CAMERA|SHOT|PANEL|PAGE|VIEW|FRAME|EXTERIOR|INTERIOR|WINDOW|WALL|FLOOR|CEILING|DOOR|HALLWAY|CORRIDOR|TABLE|DESK|HOUSE|CITY|TOWN|FOREST|WEATHER|MOOD|ATMOSPHERE|COMPOSITION|ACTION|MOMENT|REST|DETAILS?)$/u;

/* drop the quotation marks a writer wraps dialogue in — only an outer
   pair, so "Yes." "No." (two quoted sentences) keeps its inner marks.
   Thoughts written *between asterisks* (or _underscores_) lose those too. */
function unquote(t: string): string {
  let s = t.trim();
  const em = s.match(/^(\*{1,2}|_{1,2})(.+)\1$/s);
  if (em) s = em[2].trim();
  const open = /^["“”„«]/.test(s), close = /["“”»]$/.test(s);
  if (!open || !close || s.length < 2) return s;
  const inner = s.slice(1, -1);
  if (/["“”„«»]/.test(inner.replace(/[“”"]/g, (q) => q))) {
    /* inner quotes: only strip when they pair up as nested speech, which
       they never do in comics — keep the line as written */
    const n = (inner.match(/[“”"]/g) || []).length;
    if (n % 2 === 1) return s;
  }
  return inner.trim();
}
const CAPTION_SPEAKER = /^(CAPTION|CAPTIONS|CAP|CAPT|NARRATION|NARR|NARRATOR|BOX|TITLE|TITLES|LOCATION|LOC|TIME|CREDIT|CREDITS|VOICE ?OVER|V\.?O\.?|TEXT BOX)(?:\s*#?\s*\d{1,3}[A-Z]?)?(?:\s*[-/].*)?$/;

/* onomatopoeia on its own line: all caps, short, shouty or stuttery */
function looksLikeSfx(line: string): boolean {
  if (line !== line.toUpperCase()) return false;
  if (!/[A-Z]/.test(line)) return false;
  const words = line.split(/\s+/);
  if (words.length > 5) return false;
  if (/!/.test(line)) return true;
  if (/([A-Z])\1{2,}/.test(line)) return true;            // KRAAAK, BOOOM
  if (/[A-Z]{2,}-[A-Z]{2,}/.test(line)) return true;        // KRAKKA-THOOM
  if (/^[A-Z]{2,}[*#@%$]+$/.test(line)) return true;         // #$@%!
  return false;
}

/* the parenthetical / speaker cue → balloon kind (+ flags) */
function resolveKind(speaker: string, cue: string, text: string): { kind: ScriptKind; link: boolean; off: boolean; text: string } {
  /* "[earpiece]", "[whispering into earpiece]", "[barely audible]" after
     the line — a delivery note, read as a cue; "[would this hit harder as
     a question?]" is an editor's note and matches no cue, so it is only
     dropped from the copy */
  const notes = [...text.matchAll(/\[([^\]]*)\]/g)].map((m) => m[1]).join(" ");
  const c = (cue + (notes ? " " + notes : "")).toLowerCase();
  let kind: ScriptKind = "speech";
  let link = /\b(link(ed)?|cont'?d|continued|continuing|cont|secondary|second(ary)? balloon|tail(ed)? balloon|same balloon)\b/.test(c);
  /* a bare "off" only when it IS the cue — "cutting Josh off" is not */
  let off = /^(off|o\.?p\.?|o\.?s\.?)$|\b(o\.?p\.?|o\.?s\.?|o\/p|off[- ]?panel|off[- ]?screen|out of (panel|frame|shot|view)|from off)\b/.test(c.trim());
  let body = text.replace(/\s*\[[^\]]*(\]|$)/g, "").trim();

  /* an inline cue at the START of the dialogue — "(thinking) He's lying." */
  const inline = body.match(/^\(([^)]{1,40})\)\s*(.*)$/);
  if (inline) {
    const ic = inline[1].toLowerCase();
    if (/thought|think|internal|inner|whisper|quiet|soft|small|mutter|shout|yell|scream|loud|burst|radio|phone|electronic|tv\b|weak|sick|link|cont|off|o\.p\./.test(ic)) {
      body = inline[2];
      return resolveKind(speaker, (cue ? cue + " " : "") + inline[1], body);
    }
  }

  if (SFX_SPEAKER.test(speaker) || /\b(sfx|sound ?fx|sound effect)\b/.test(c)) {
    kind = "sfx";
    /* "kkkk (radio click, near headset)" — the notes are for the letterer */
    body = body.replace(/\s*\([^)]*\)/g, "").replace(/^(multiple|several|various)\s*:\s*/i, "").trim();
  }
  else if (CAPTION_SPEAKER.test(speaker) || /\b(caption|cap|narration|narrat|v\.?o\.?|voice ?over|box|title)\b/.test(c)) kind = "caption";
  else if (/\b(thought|thinks?|thinking|internal|inner|to (him|her|them)self)\b/.test(c)) kind = "thought";
  else if (/\b(whisper(s|ing|ed)?|quiet(ly)?|soft(ly)?|small|mutter(s|ing|ed)?|hush(ed)?|under (his|her|their) breath|barely audible|low|sotto)\b/.test(c)) kind = "whisper";
  else if (/\b(electronic|radio|phone|telephone|television|tv|speaker|intercom|comms?|commlink|earpiece|earbuds?|headset|walkie|static|broadcast|transmission|robot(ic)?|computer|filtered|p\.a\.|pa)\b/.test(c)) kind = "double";
  else if (/\b(burst|roar(s|ing)?|bellow(s|ing)?|shriek(s|ing)?|scream(s|ing)?|yell(s|ing)?|shout(s|ing)?|loud(ly)?|angry|furious|big|huge|explosive)\b/.test(c)) kind = "shout";
  else if (/\b(weak(ly)?|sick|dying|shaky|scared|nervous(ly)?|trembling|frightened|terrified|strained|pained)\b/.test(c)) kind = "rough";
  else if (/\b(buzz(ing)?|electric|vibrat(e|es|ing)|jagged|distort(ed)?)\b/.test(c)) kind = "buzz";

  /* text cues when the writer didn't use a parenthetical */
  if (kind === "speech") {
    if (/!{2,}/.test(body)) kind = "shout";
  }
  return { kind, link, off, text: unquote(body) };
}

function cleanSpeaker(raw: string): string {
  return raw.replace(/^\d{1,3}[.)]?\s+/, "").replace(/\s+/g, " ").trim().toUpperCase();
}

/* "Puppet's Narration:", "Puppet Thought Balloon:", "Frank Whisper:" — the
   balloon kind written into the speaker label; split it off as a cue so
   the name stays the name (and joins still work) */
const SPEAKER_SUFFIX = /^(.+?)(?:[’'`]S|S)?\s+(THOUGHT BALLOONS?|THOUGHT BUBBLES?|THOUGHTS?|THINKING|WORD BALLOONS?|SPEECH BALLOONS?|BALLOONS?|BUBBLES?|WHISPER(?:S|ING)?|SHOUT(?:S|ING)?|YELL(?:S|ING)?|NARRATION|NARRATES|NARRATOR|NARRATING|CAPTIONS?|V\.?O\.?|VOICE ?OVER|VOICEOVER|OFF[- ]?PANEL|OFF|RADIO|PHONE|ELECTRONIC)$/;
function splitSpeaker(speaker: string): { speaker: string; cue: string } {
  const m = speaker.match(SPEAKER_SUFFIX);
  if (!m || !m[1].trim()) return { speaker, cue: "" };
  return { speaker: m[1].trim(), cue: m[2].toLowerCase() };
}

/* "[PAGE 1]", "**PANEL 2**", "(Page 3)", "## PAGE 4" — headers a writer
   boxed in brackets or markdown; the decoration comes off for the header
   tests only */
const hdrText = (line: string) => line.replace(/^[\[(*#_>\s]+/, "").replace(/[\])*_\s]+$/, "");

export function parseScript(src: string): ScriptItem[] {
  const items: ScriptItem[] = [];
  const lines = src.split(/\r?\n/).map((l) => l.replace(/\t/g, " ").trim());
  let page = 1, panel = 1, seenPage = false;
  /* front matter — title, issue, credits — above the first page header is
     never copy ("DEAD SEXY" over "Issue #3" read as a speaker and a line) */
  let firstPage = lines.findIndex((l) => !!pageHdr(hdrText(l)));
  /* …unless a PANEL header comes before it: then page 1 simply has no
     header of its own, and what is above the first PAGE line is the
     book's first page, not a title block */
  if (firstPage > 0) {
    /* …or a line from a character who speaks again later. The scan then
       starts AT that first real line, so a title block above it is still
       skipped ("Issue #3: The Network" has no later lines; JANE does). */
    const later = new Set<string>();
    for (let j = firstPage; j < lines.length; j++) {
      const m = lines[j].match(lineRx);
      if (m && (m[5] || "").trim()) later.add(cleanSpeaker(m[1]));
    }
    const start = lines.slice(0, firstPage).findIndex((l) => {
      if (panelRx.test(hdrText(l)) || barePanelRx.test(l)) return true;
      const m = l.match(lineRx);
      return !!m && !!(m[5] || "").trim() && later.has(cleanSpeaker(m[1]));
    });
    if (start >= 0) firstPage = start;
  }
  /* a script that wraps its dialogue in quotes ("Josh: "You're cold.")
     tells us what is NOT a line: a label with unquoted prose after it
     ("THE PARKING AREA: cracked asphalt…") is description, and a bare
     unquoted sentence under a closed quote ("The unfinished sentence fills
     the room.") is a stage direction, not more of the speech */
  let quotedN = 0, lineN = 0;
  for (const l of lines) {
    const m = l.match(lineRx);
    if (!m || !(m[5] || "").trim()) continue;
    const sp = cleanSpeaker(m[1]);
    if (SFX_SPEAKER.test(sp) || DESCRIPTION_SPEAKER.test(sp) || DESCRIPTION_WORDS.test(sp)) continue;
    lineN++;
    if (/^["“„«*_]/.test(m[5].trim())) quotedN++;
  }
  const quotedMode = quotedN >= 5 && quotedN / lineN >= 0.7;
  /* the raw text last pushed ended with a closing quote */
  let lastClosed = false;
  /* a full artist script marks its balloons with DIALOGUE: — then ONLY the
     lines under that marker (until the next header/SFX) are dialogue, and
     "FREYA: tall, blonde…" above it is her description, not her line */
  const gated = lines.some((l) => DIALOGUE_HEADER.test(l) && !/:\s*\S/.test(l) || /^DIALOGUE\s*:/i.test(l));
  let inDialogue = false;
  /* the line after a SCENE/INT/EXT header may be its slugline */
  let afterScene = false;
  /* inside a TEXT BOXES block every labelled line is a caption */
  let inCaptions = false;
  /* screenplay-style state: a speaker line waiting for its dialogue */
  let pending: { speaker: string; cue: string } | null = null;
  /* the last line produced or extended an item and no blank line has
     passed since — only then does a bare line continue the balloon */
  let continuing = false;

  const nextNonBlank = (i: number) => { for (let j = i + 1; j < lines.length; j++) if (lines[j]) return lines[j]; return ""; };
  const isHeader = (line: string) => !!pageHdr(hdrText(line)) || panelRx.test(hdrText(line)) || barePanelRx.test(line) || barePanelRx.test(hdrText(line)) || isShotLine(line);

  /* every character that has spoken with a "NAME:" so far — a later line
     that starts with that name but forgot its colon is still their line */
  const known = new Set<string>();
  const push = (speaker0: string, cue0: string, rawText: string) => {
    if (NOTHING.test(rawText.trim())) { continuing = false; return; }
    const split = splitSpeaker(speaker0);
    const speaker = split.speaker, cue = split.cue ? (cue0 ? cue0 + " " + split.cue : split.cue) : cue0;
    if (!SFX_SPEAKER.test(speaker) && !CAPTION_SPEAKER.test(speaker)) known.add(speaker);
    const r = resolveKind(speaker, cue, rawText.trim());
    if (!r.text || NOTHING.test(r.text)) { continuing = false; return; }
    /* "SFX: - THOOM - TAKTAKTAK - PING PING" — one effect each */
    const texts = r.kind === "sfx" && /(^|\s)-\s+\S/.test(r.text)
      ? r.text.split(/(?:^|\s)-\s+/).map((t) => t.trim()).filter((t) => t && !NOTHING.test(t))
      : [r.text];
    for (const text of texts) {
      items.push({ kind: r.kind, text, speaker, page: seenPage ? page : 1, panel,
        ...(r.link ? { link: true } : {}), ...(r.off ? { off: true } : {}) });
    }
    continuing = true;
    lastClosed = /["”»*_]\s*(\[[^\]]*\])?\s*$/.test(rawText.trim());
  };

  for (let i = Math.max(0, firstPage); i < lines.length; i++) {
    const line = lines[i];
    if (!line) { continuing = false; inCaptions = false; if (pending && !pending.speaker) pending = null; continue; }
    /* "Large stylized text:" then “TO BE CONTINUED…” — lettering, even
       though the words would otherwise read as a transition */
    if (pending?.speaker === "SFX" && /^[“"]/.test(line)) { push("SFX", "", line); pending = null; continue; }

    /* headers come first — "PANEL 2: Jane walks in." has a colon too */
    const hdr = hdrText(line);
    const pm = pageHdr(hdr);
    if (pm) {
      const n = num(pm[1]); if (n != null) { page = n; panel = 1; seenPage = true; }
      /* "Page 1, Panel 3" carries the panel too */
      const pn = num(pm[2]); if (pn != null) panel = pn;
      pending = null; continuing = false; inDialogue = false; inCaptions = false; afterScene = false; continue;
    }
    const nm = hdr.match(panelRx);
    if (nm) {
      const n = num(nm[1]); panel = n != null ? n : panel + 1;
      pending = null; continuing = false; inDialogue = false; inCaptions = false; continue;
    }
    /* "2)" — tested on the raw line too: hdrText strips the bracket */
    const bp = line.match(barePanelRx) || hdr.match(barePanelRx);
    if (bp) { panel = parseInt(bp[1], 10); pending = null; continuing = false; inDialogue = false; continue; }
    if (isShotLine(line)) { pending = null; continuing = false; inDialogue = false; afterScene = true; continue; }
    /* the slugline under a SCENE header — "REBECCA'S APARTMENT" — is a
       place, not a character about to speak */
    if (afterScene && line === line.toUpperCase() && !/[:“”"]/.test(line) && !looksLikeSfx(line)) { afterScene = false; pending = null; continuing = false; continue; }
    afterScene = false;
    if (asideRx.test(line) && !pending) { continuing = false; continue; }

    /* DIALOGUE: — opens the balloon block ("DIALOGUE: None." closes it) */
    const dh = line.match(DIALOGUE_HEADER);
    if (dh && gated) {
      const rest = (dh[2] || "").trim();
      inDialogue = !rest || !NOTHING.test(rest);
      inCaptions = false;
      pending = null; continuing = false;
      /* "DIALOGUE: JANE: Hi." all on one line — fall through with the rest */
      if (!rest || NOTHING.test(rest) || !lineRx.test(rest)) continue;
      lines[i] = rest; i--; continue;
    }
    /* TEXT BOXES (…): — a block of captions, one labelled line each */
    const cb = line.match(CAPTION_BLOCK);
    if (cb) {
      inCaptions = true; pending = null; continuing = false;
      const rest = (cb[2] || "").trim();
      if (rest && !NOTHING.test(rest)) push("CAPTION", "", rest);
      continue;
    }
    /* "Large stylized text:" — whatever follows is display lettering */
    if (LETTERING_CUE.test(line)) { pending = { speaker: "SFX", cue: "" }; inCaptions = false; continuing = false; continue; }
    if (inCaptions) {
      /* "Upper left: “…”" or a bare quoted line — the label is placement */
      const lab = line.match(/^([^:“”"]{1,40}):\s*(.+)$/);
      const body = lab ? lab[2] : line;
      if (!NOTHING.test(body)) push("CAPTION", "", body);
      continue;
    }
    /* art notes: "SHOT: …", "LIGHTING: …", "POSTER TEXT: …" */
    const lm = line.match(lineRx);
    if (lm) {
      const sp = cleanSpeaker(lm[1]);
      if (DESCRIPTION_SPEAKER.test(sp) || IN_ART_SPEAKER.test(sp)
        || (DESCRIPTION_WORDS.test(sp) && !SPEAKER_SUFFIX.test(sp))) { pending = null; continuing = false; continue; }
      /* in a gated script the SFX: line closes the panel's balloon block —
         the character sheet that follows "SFX: None." is not dialogue */
      if (gated && SFX_SPEAKER.test(sp)) inDialogue = false;
      /* in a gated script a NAME: line OUTSIDE the DIALOGUE block is that
         character's description — unless it is an SFX or a caption, which
         writers put anywhere */
      if (gated && !inDialogue && !SFX_SPEAKER.test(sp) && !CAPTION_SPEAKER.test(sp)
        && !/\b(sfx|sound|caption|cap|narration|box|title)\b/i.test(lm[3] || "")) {
        pending = null; continuing = false; continue;
      }
    } else if (gated && !inDialogue && !looksLikeSfx(line)) {
      /* prose, or a screenplay-style name, outside the block: art notes */
      continuing = false; continue;
    }

    /* dialogue waiting for a screenplay-style speaker */
    if (pending) {
      const cueLine = line.match(/^\(([^)]*)\)$/);
      if (cueLine) { pending.cue = (pending.cue ? pending.cue + " " : "") + cueLine[1]; continue; }
      /* a header or a fresh "NAME:" line means the pending speaker never
         got any words — drop it rather than eat the next character's line */
      if (isHeader(line) || lineRx.test(line)) { pending = null; i--; continue; }
      push(pending.speaker, pending.cue, line);
      pending = null;
      continue;
    }

    const m = line.match(lineRx);
    if (m) {
      const speaker = cleanSpeaker(m[1]);
      /* "PANEL 2: description" never reaches here (headers above); a
         lone number speaker is a numbering artifact, not a character */
      if (!speaker || /^\d+$/.test(speaker)) { continuing = false; continue; }
      const words = (m[5] || "").trim();
      if (!words) {
        /* "JANE:" alone — the words are on the next line(s) */
        if (!isShotLine(line)) pending = { speaker, cue: m[3] || "" };
        continue;
      }
      const isCopy = SFX_SPEAKER.test(speaker) || CAPTION_SPEAKER.test(speaker) || /^["“„«*_]/.test(words);
      /* "THE PARKING AREA: Cracked asphalt and chain-link…" — a labelled
         paragraph of description, not a character */
      if (!isCopy && SCENE_LABEL.test(speaker) && words.length > 100) { continuing = false; continue; }
      /* quoted script: an unquoted paragraph after a name nobody has used
         yet, or a long one, is description ("THE LIGHT: A single sodium
         lamp…"); a known speaker's short unquoted line still counts */
      if (quotedMode && !isCopy && (!known.has(splitSpeaker(speaker).speaker) || words.length > 160)) { continuing = false; continue; }
      push(speaker, m[3] || "", words);
      continue;
    }

    /* "Frank (Out of panel) AHHHH!" — a character who has spoken before,
       with the colon forgotten */
    const nc = line.match(/^([\p{L}][\p{L}\p{N}’'` .\-#]{0,30}?)\s*(?:\(([^)]*)\))?\s+(\S.*)$/u);
    if (nc && known.has(splitSpeaker(cleanSpeaker(nc[1])).speaker) && (nc[2] || /^[A-Z“"…]/.test(nc[3]))) {
      push(cleanSpeaker(nc[1]), nc[2] || "", nc[3]);
      continue;
    }

    /* bare SFX line — KRAKOOM! */
    /* SPIDER-MAN / TWO-FACE alone on a line with their words right under
       it: a hyphenated NAME, not an effect (KRAKKA-THOOM has no speech
       below it, and real effects shout or stutter) */
    const hyphenName = /^[\p{Lu}]{2,}(?:-[\p{Lu}]{2,})+$/u.test(line) && !/([A-Z])\1{2,}/.test(line)
      && /\p{Ll}/u.test(lines[i + 1] || "") && !isHeader(lines[i + 1]) && !lineRx.test(lines[i + 1]);
    if (looksLikeSfx(line) && !hyphenName) { push("SFX", "", line); continue; }

    /* screenplay-style speaker on its own line, dialogue underneath */
    const sm = line.match(speakerLineRx);
    if (sm) {
      const nxt = nextNonBlank(i);
      /* the words under a bare name are a LINE, not a paragraph of panel
         description — a long passage, or one that opens like a camera
         direction, means the caps line was a heading */
      const looksLikeLine = nxt.length <= 320
        && !/^(wide|close|medium|tight|two[- ]shot|over[- ]the[- ]shoulder|overhead|full|establishing|extreme|low angle|high angle|interior|exterior|we see|we are|we're|the (camera|panel|shot|scene)|int\.|ext\.)\b/i.test(nxt);
      if (nxt && looksLikeLine && !isHeader(nxt) && !lineRx.test(nxt)) {
        pending = { speaker: cleanSpeaker(sm[1]), cue: sm[3] || "" };
        continue;
      }
    }

    /* a bare line directly under a balloon continues it (multi-line
       dialogue); anything else is panel description — skipped */
    if (continuing && items.length) {
      const last = items[items.length - 1];
      /* in a quoted script the closing quote ended the speech — a bare
         sentence after it is a stage direction */
      if (quotedMode && lastClosed && !/^["“„«*_]/.test(line)) { continuing = false; continue; }
      /* a wrapped line of the same speech, not the next paragraph of
         panel description: short, and not opening like a camera direction */
      const wrapped = line.length <= 200
        && !/^(wide|close|medium|tight|two[- ]shot|over[- ]the[- ]shoulder|overhead|full|establishing|extreme|low angle|high angle|interior|exterior|we see|we are|we're|the (camera|panel|shot|scene)|cut to|int\.|ext\.|side view|reverse)\b/i.test(line);
      if (wrapped && last.page === (seenPage ? page : 1) && last.panel === panel) { last.text += " " + line; continue; }
    }
    continuing = false;
  }
  return items;
}

/* one-line recap for the import dialog: "3 pages · 8 panels · 12 speech…" */
export function describeScript(items: ScriptItem[]): string {
  if (!items.length) return "";
  const pages = new Set(items.map((i) => i.page)).size;
  const panels = new Set(items.map((i) => `${i.page}/${i.panel}`)).size;
  const counts = new Map<string, number>();
  for (const it of items) counts.set(it.kind, (counts.get(it.kind) || 0) + 1);
  const label: Record<string, string> = {
    speech: "speech", thought: "thought", whisper: "whisper", shout: "shout", double: "radio",
    rough: "rough", buzz: "buzz", caption: "caption", sfx: "SFX", burst2: "burst",
  };
  const kinds = [...counts.entries()].sort((a, b) => b[1] - a[1])
    .map(([k, n]) => `${n} ${label[k] ?? k}`).join(" · ");
  return `${pages} page${pages > 1 ? "s" : ""} · ${panels} panel${panels > 1 ? "s" : ""} · ${kinds}`;
}
