/* Guards shared by the public POST endpoints (login, sign-up, password
   reset, contact, bug reports, the PayPal webhook). */

export class BodyTooLarge extends Error {
  constructor() { super("Request body too large."); }
}

/* The request body as text, refused past `maxBytes`. `req.json()` buffers
   whatever is sent: an anonymous client streaming a few hundred megabytes
   at /api/contact took a worker past its memory limit. The Content-Length
   header is only a first check — a chunked body has none, so the stream is
   counted as it arrives. */
export async function readText(req: Request, maxBytes: number): Promise<string> {
  const declared = Number(req.headers.get("content-length") || "0");
  if (declared > maxBytes) throw new BodyTooLarge();
  const reader = req.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      try { await reader.cancel(); } catch { /* already closed */ }
      throw new BodyTooLarge();
    }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.byteLength; }
  return new TextDecoder().decode(all);
}

export async function readJson<T = Record<string, unknown>>(req: Request, maxBytes = 64_000): Promise<T> {
  const v = JSON.parse(await readText(req, maxBytes));
  return (v && typeof v === "object" ? v : {}) as T;
}

/* A request a browser sent from ANOTHER site. These endpoints are only
   ever posted to by our own pages, and each of them can get the caller's
   IP address blocked (a filled honeypot, repeated bad logins) — so a page
   on any other site could make its visitors' browsers trip the block and
   lock them (and everyone behind their NAT) out for a day. Refused before
   anything is counted. A client that sends no Fetch-Metadata or Origin
   header at all is not a browser and is judged by the usual rules. */
export function crossSite(req: Request): boolean {
  const sfs = req.headers.get("sec-fetch-site");
  if (sfs) return sfs === "cross-site";
  const origin = req.headers.get("origin");
  if (!origin || origin === "null") return false;
  try {
    const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || "";
    return new URL(origin).host !== host;
  } catch { return true; }
}
