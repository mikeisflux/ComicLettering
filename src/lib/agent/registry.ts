import { timingSafeEqual } from "node:crypto";
import { prisma } from "@/lib/db";

/**
 * Agent API registry for LetterMyComic.
 *
 * Exposes the app's own data to an authenticated agent (the NAS MCP server /
 * Claude) as read tools, a read-only run_sql escape hatch, and a few guarded
 * writes. Shape mirrors the IndieCrowdfund / ImpositionPDF Agent API so one
 * generic MCP connector registers every site the same way:
 *   GET  /api/agent/v1             identity + scopes
 *   GET  /api/agent/v1/tools       catalog (JSON Schema per tool)
 *   POST /api/agent/v1/tools/{n}   run a tool (body = args)
 *
 * Auth is a single key/secret pair from the app env (AGENT_API_KEY /
 * AGENT_API_SECRET) via X-API-Key + X-API-Secret headers (or
 * Authorization: Bearer key:secret), compared timing-safely.
 */

export const AGENT_VERSION = "1.0";
const DAY = 86_400_000;

// ── Auth ─────────────────────────────────────────────────────────────────────

export interface AgentAuth { ok: boolean; scopes: string[]; keyName: string; status: number; message?: string }

function safeEq(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

export function authenticate(req: Request): AgentAuth {
  const envKey = process.env.AGENT_API_KEY || "";
  const envSecret = process.env.AGENT_API_SECRET || "";
  if (!envKey || !envSecret) return { ok: false, scopes: [], keyName: "", status: 503, message: "Agent API is not configured (AGENT_API_KEY / AGENT_API_SECRET unset)." };
  let key = (req.headers.get("x-api-key") || "").trim();
  let secret = (req.headers.get("x-api-secret") || "").trim();
  if (!key || !secret) {
    const m = /^Bearer\s+([^:]+):(.+)$/i.exec(req.headers.get("authorization") || "");
    if (m) { key = m[1]; secret = m[2]; }
  }
  if (!key || !secret || !safeEq(key, envKey) || !safeEq(secret, envSecret)) {
    return { ok: false, scopes: [], keyName: "", status: 401, message: "Provide X-API-Key and X-API-Secret headers, or Authorization: Bearer <key>:<secret>." };
  }
  const writeOn = (process.env.AGENT_API_WRITE ?? "true").toLowerCase() !== "false";
  return { ok: true, scopes: writeOn ? ["agent:read", "agent:write"] : ["agent:read"], keyName: process.env.AGENT_API_KEY_NAME || "agent key", status: 200 };
}

// ── Tool framework ───────────────────────────────────────────────────────────

export class AgentError extends Error {
  constructor(public code: string, message: string, public details?: Array<{ path: string; message: string }>) { super(message); }
}

type Args = Record<string, unknown>;
interface Tool {
  name: string;
  description: string;
  scope: "agent:read" | "agent:write";
  mutating: boolean;
  inputSchema: Record<string, unknown>;
  run: (args: Args) => Promise<unknown>;
}

const str = (a: Args, k: string): string | undefined => (typeof a[k] === "string" ? (a[k] as string) : undefined);
const int = (a: Args, k: string, d: number): number => (Number.isFinite(Number(a[k])) ? Math.trunc(Number(a[k])) : d);
function requireConfirm(a: Args): void {
  if (a.confirm !== true) throw new AgentError("confirmation_required", "This action changes data. Re-call with confirm: true after the user approves the exact change.");
}
function userWhere(a: Args): { id: string } | { email: string } {
  const email = str(a, "email");
  if (email) return { email: email.toLowerCase() };
  const id = str(a, "id");
  if (id) return { id };
  throw new AgentError("invalid_arguments", "Provide email or id.", [{ path: "email", message: "email or id is required" }]);
}

const READONLY_SQL = /^\s*(select|with|explain)\b/i;
const FORBIDDEN_SQL = /\b(insert|update|delete|drop|alter|create|replace|truncate|grant|revoke|copy|vacuum|comment|call|do)\b/i;
const jsonSafe = (rows: unknown) => JSON.parse(JSON.stringify(rows, (_k, v) => (typeof v === "bigint" ? Number(v) : v)));

// ── Tools ────────────────────────────────────────────────────────────────────

const TOOLS: Tool[] = [
  {
    name: "overview",
    description: "Platform snapshot: users, active subscriptions, projects, open bug reports, unread messages, and new users in the last 30 days.",
    scope: "agent:read", mutating: false,
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    run: async () => {
      const since = new Date(Date.now() - 30 * DAY);
      const [users, activeSubs, admins, projects, openBugs, unreadMessages, newUsers] = await Promise.all([
        prisma.user.count(),
        prisma.user.count({ where: { subStatus: "active" } }),
        prisma.user.count({ where: { isAdmin: true } }),
        prisma.project.count(),
        prisma.bugReport.count({ where: { status: { in: ["open", "triaged", "in_progress"] } } }),
        prisma.message.count({ where: { direction: "in", read: false } }),
        prisma.user.count({ where: { createdAt: { gte: since } } }),
      ]);
      return { users, activeSubscriptions: activeSubs, admins, projects, openBugReports: openBugs, unreadMessages, newUsers30d: newUsers };
    },
  },
  {
    name: "list_users",
    description: "List accounts, newest first. Filter by subscription status, admin flag, or an email/name search.",
    scope: "agent:read", mutating: false,
    inputSchema: {
      type: "object",
      properties: {
        search: { type: "string", description: "Match on email or name." },
        subStatus: { type: "string", enum: ["none", "active", "cancelled", "suspended"] },
        isAdmin: { type: "boolean" },
        limit: { type: "integer", minimum: 1, maximum: 200, default: 50 },
        offset: { type: "integer", minimum: 0, default: 0 },
      },
      additionalProperties: false,
    },
    run: async (a) => {
      const where: Record<string, unknown> = {};
      const s = str(a, "search");
      if (s) where.OR = [{ email: { contains: s, mode: "insensitive" } }, { name: { contains: s, mode: "insensitive" } }];
      const sub = str(a, "subStatus"); if (sub) where.subStatus = sub;
      if (typeof a.isAdmin === "boolean") where.isAdmin = a.isAdmin;
      const take = Math.min(200, int(a, "limit", 50));
      const skip = Math.max(0, int(a, "offset", 0));
      const [total, users] = await Promise.all([
        prisma.user.count({ where }),
        prisma.user.findMany({ where, orderBy: { createdAt: "desc" }, take, skip,
          select: { id: true, email: true, name: true, isAdmin: true, subStatus: true, subPlan: true, subUntil: true, createdAt: true } }),
      ]);
      return { total, users };
    },
  },
  {
    name: "get_user",
    description: "Full detail for one account by email or id, with its project count and recent projects.",
    scope: "agent:read", mutating: false,
    inputSchema: { type: "object", properties: { email: { type: "string" }, id: { type: "string" } }, additionalProperties: false },
    run: async (a) => {
      const user = await prisma.user.findUnique({
        where: userWhere(a) as never,
        select: { id: true, email: true, name: true, isAdmin: true, subStatus: true, subPlan: true, subId: true, subUntil: true, createdAt: true, updatedAt: true, _count: { select: { projects: true, assets: true } } },
      });
      if (!user) throw new AgentError("not_found", "No user matches that email/id.");
      const projects = await prisma.project.findMany({ where: { userId: user.id }, orderBy: { updatedAt: "desc" }, take: 20,
        select: { id: true, name: true, createdAt: true, updatedAt: true } });
      return { user, projects };
    },
  },
  {
    name: "list_projects",
    description: "List lettering projects (books), newest-updated first. Filter by owner or a name search. The large document JSON is never included.",
    scope: "agent:read", mutating: false,
    inputSchema: {
      type: "object",
      properties: {
        search: { type: "string", description: "Match on project name." },
        userId: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 200, default: 50 },
        offset: { type: "integer", minimum: 0, default: 0 },
      },
      additionalProperties: false,
    },
    run: async (a) => {
      const where: Record<string, unknown> = {};
      const s = str(a, "search"); if (s) where.name = { contains: s, mode: "insensitive" };
      const uid = str(a, "userId"); if (uid) where.userId = uid;
      const take = Math.min(200, int(a, "limit", 50));
      const skip = Math.max(0, int(a, "offset", 0));
      const [total, projects] = await Promise.all([
        prisma.project.count({ where }),
        prisma.project.findMany({ where, orderBy: { updatedAt: "desc" }, take, skip,
          select: { id: true, name: true, userId: true, createdAt: true, updatedAt: true, _count: { select: { comments: true, shares: true, reviews: true } } } }),
      ]);
      return { total, projects };
    },
  },
  {
    name: "list_bug_reports",
    description: "Sentinel bug reports, newest first. Filter by status, severity, or a title/description search.",
    scope: "agent:read", mutating: false,
    inputSchema: {
      type: "object",
      properties: {
        status: { type: "string", enum: ["open", "triaged", "in_progress", "fixed", "closed", "wontfix"] },
        severity: { type: "string", enum: ["low", "normal", "high", "critical"] },
        search: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 200, default: 50 },
      },
      additionalProperties: false,
    },
    run: async (a) => {
      const where: Record<string, unknown> = {};
      const status = str(a, "status"); if (status) where.status = status;
      const sev = str(a, "severity"); if (sev) where.severity = sev;
      const s = str(a, "search"); if (s) where.OR = [{ title: { contains: s, mode: "insensitive" } }, { description: { contains: s, mode: "insensitive" } }];
      const take = Math.min(200, int(a, "limit", 50));
      const bugs = await prisma.bugReport.findMany({ where, orderBy: { createdAt: "desc" }, take,
        select: { id: true, status: true, severity: true, title: true, email: true, build: true, form: true, url: true, createdAt: true, updatedAt: true } });
      return { total: bugs.length, bugReports: bugs };
    },
  },
  {
    name: "get_bug_report",
    description: "Full detail for one bug report by id, including its timeline of notes, status changes and replies.",
    scope: "agent:read", mutating: false,
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false },
    run: async (a) => {
      const id = str(a, "id"); if (!id) throw new AgentError("invalid_arguments", "id is required.");
      const bug = await prisma.bugReport.findUnique({ where: { id }, include: { events: { orderBy: { createdAt: "asc" } } } });
      if (!bug) throw new AgentError("not_found", "No bug report with that id.");
      // Drop the potentially huge screenshot data URL from the response.
      const { screenshot, ...rest } = bug as Record<string, unknown>;
      return { bugReport: { ...rest, hasScreenshot: !!screenshot } };
    },
  },
  {
    name: "list_messages",
    description: "Contact-form and email messages, newest first. Filter by direction, channel, read flag, or a sender/subject search.",
    scope: "agent:read", mutating: false,
    inputSchema: {
      type: "object",
      properties: {
        direction: { type: "string", enum: ["in", "out"] },
        channel: { type: "string", enum: ["contact", "email", "reply"] },
        read: { type: "boolean" },
        search: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 200, default: 50 },
      },
      additionalProperties: false,
    },
    run: async (a) => {
      const where: Record<string, unknown> = {};
      const dir = str(a, "direction"); if (dir) where.direction = dir;
      const ch = str(a, "channel"); if (ch) where.channel = ch;
      if (typeof a.read === "boolean") where.read = a.read;
      const s = str(a, "search"); if (s) where.OR = [{ fromEmail: { contains: s, mode: "insensitive" } }, { subject: { contains: s, mode: "insensitive" } }];
      const take = Math.min(200, int(a, "limit", 50));
      const messages = await prisma.message.findMany({ where, orderBy: { createdAt: "desc" }, take,
        select: { id: true, direction: true, channel: true, fromEmail: true, fromName: true, toEmail: true, subject: true, read: true, threadId: true, createdAt: true } });
      return { total: messages.length, messages };
    },
  },
  {
    name: "get_settings",
    description: "List admin setting KEYS and their last-updated time. Values are redacted because they hold API keys and secrets.",
    scope: "agent:read", mutating: false,
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    run: async () => {
      const rows = await prisma.setting.findMany({ orderBy: { key: "asc" }, select: { key: true, updatedAt: true } });
      return { settings: rows.map((r) => ({ key: r.key, value: "[hidden]", updatedAt: r.updatedAt })), note: "Setting values hold secrets and are not exposed through the agent API." };
    },
  },
  {
    name: "run_sql",
    description: "Run one read-only SQL query (SELECT / WITH / EXPLAIN) against the PostgreSQL database and get rows back. One statement, up to 500 rows; write keywords are refused. Prisma model tables are quoted PascalCase, e.g. SELECT * FROM \"User\" LIMIT 5. Avoid selecting the Project.data / UserAsset.data / BugReport.screenshot columns — they are huge.",
    scope: "agent:read", mutating: false,
    inputSchema: { type: "object", properties: { sql: { type: "string", minLength: 6, maxLength: 4000 }, maxRows: { type: "integer", minimum: 1, maximum: 500, default: 200 } }, required: ["sql"], additionalProperties: false },
    run: async (a) => {
      const sql = (str(a, "sql") || "").trim();
      const maxRows = Math.min(500, int(a, "maxRows", 200));
      if (!READONLY_SQL.test(sql)) throw new AgentError("invalid_arguments", "Only SELECT / WITH / EXPLAIN queries are allowed.");
      if (/;/.test(sql.replace(/;\s*$/, ""))) throw new AgentError("invalid_arguments", "Only a single statement is allowed.");
      if (FORBIDDEN_SQL.test(sql)) throw new AgentError("invalid_arguments", "Write keywords are not allowed.");
      let rows: unknown[];
      try { rows = (await prisma.$queryRawUnsafe(sql)) as unknown[]; }
      catch (e) { throw new AgentError("query_error", e instanceof Error ? e.message : String(e)); }
      return { rowCount: rows.length, rows: jsonSafe(rows.slice(0, maxRows)), truncated: rows.length > maxRows };
    },
  },

  // ── Guarded writes (agent:write + confirm:true) ──────────────────────────────
  {
    name: "set_user_subscription",
    description: "Manually set an account's subscription status (and optional plan). Does not touch PayPal billing.",
    scope: "agent:write", mutating: true,
    inputSchema: {
      type: "object",
      properties: {
        email: { type: "string" }, id: { type: "string" },
        subStatus: { type: "string", enum: ["none", "active", "cancelled", "suspended"] },
        subPlan: { type: "string", description: "Optional: monthly | yearly | pass3 | pass6 | lifetime | comp" },
        confirm: { type: "boolean", description: "Must be true." },
      },
      required: ["subStatus", "confirm"], additionalProperties: false,
    },
    run: async (a) => {
      requireConfirm(a);
      const subStatus = str(a, "subStatus"); if (!subStatus) throw new AgentError("invalid_arguments", "subStatus is required.");
      const data: Record<string, unknown> = { subStatus, subUpdatedAt: new Date() };
      const plan = str(a, "subPlan"); if (plan) data.subPlan = plan;
      const user = await prisma.user.update({ where: userWhere(a) as never, data, select: { id: true, email: true, subStatus: true, subPlan: true } }).catch(() => null);
      if (!user) throw new AgentError("not_found", "No user matched.");
      return { user };
    },
  },
  {
    name: "set_user_admin",
    description: "Grant or revoke the admin flag on an account.",
    scope: "agent:write", mutating: true,
    inputSchema: { type: "object", properties: { email: { type: "string" }, id: { type: "string" }, isAdmin: { type: "boolean" }, confirm: { type: "boolean" } }, required: ["isAdmin", "confirm"], additionalProperties: false },
    run: async (a) => {
      requireConfirm(a);
      if (typeof a.isAdmin !== "boolean") throw new AgentError("invalid_arguments", "isAdmin must be a boolean.");
      const user = await prisma.user.update({ where: userWhere(a) as never, data: { isAdmin: a.isAdmin }, select: { id: true, email: true, isAdmin: true } }).catch(() => null);
      if (!user) throw new AgentError("not_found", "No user matched.");
      return { user };
    },
  },
  {
    name: "update_bug_status",
    description: "Set a bug report's status (open | triaged | in_progress | fixed | closed | wontfix) by id.",
    scope: "agent:write", mutating: true,
    inputSchema: { type: "object", properties: { id: { type: "string" }, status: { type: "string", enum: ["open", "triaged", "in_progress", "fixed", "closed", "wontfix"] }, confirm: { type: "boolean" } }, required: ["id", "status", "confirm"], additionalProperties: false },
    run: async (a) => {
      requireConfirm(a);
      const id = str(a, "id"); const status = str(a, "status");
      if (!id || !status) throw new AgentError("invalid_arguments", "id and status are required.");
      const data: Record<string, unknown> = { status };
      if (status === "fixed" || status === "closed" || status === "wontfix") data.resolvedAt = new Date();
      const bug = await prisma.bugReport.update({ where: { id }, data, select: { id: true, status: true, title: true } }).catch(() => null);
      if (!bug) throw new AgentError("not_found", "No bug report with that id.");
      return { bugReport: bug };
    },
  },
  {
    name: "set_message_read",
    description: "Mark an inbound message read or unread by id.",
    scope: "agent:write", mutating: true,
    inputSchema: { type: "object", properties: { id: { type: "string" }, read: { type: "boolean" }, confirm: { type: "boolean" } }, required: ["id", "read", "confirm"], additionalProperties: false },
    run: async (a) => {
      requireConfirm(a);
      const id = str(a, "id");
      if (!id || typeof a.read !== "boolean") throw new AgentError("invalid_arguments", "id and read are required.");
      const msg = await prisma.message.update({ where: { id }, data: { read: a.read }, select: { id: true, read: true, subject: true } }).catch(() => null);
      if (!msg) throw new AgentError("not_found", "No message with that id.");
      return { message: msg };
    },
  },
];

// ── Public API ───────────────────────────────────────────────────────────────

export function toolCatalog() {
  return TOOLS.map((t) => ({ name: t.name, description: t.description, scope: t.scope, mutating: t.mutating, inputSchema: t.inputSchema }));
}
export function toolCount(): number { return TOOLS.length; }

export async function runTool(name: string, args: Args, scopes: string[]): Promise<{ ok: true; tool: string; result: unknown }> {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) throw new AgentError("unknown_tool", `No tool named "${name}".`);
  if (tool.scope === "agent:write" && !scopes.includes("agent:write")) throw new AgentError("insufficient_scope", "This tool needs agent:write; this key is read-only.");
  return { ok: true, tool: name, result: await tool.run(args ?? {}) };
}
