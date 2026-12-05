import { NextResponse } from "next/server";
import { authenticate, toolCatalog, AGENT_VERSION } from "@/lib/agent/registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/agent/v1/tools — tool catalog (JSON Schema per tool).
export async function GET(req: Request) {
  const auth = authenticate(req);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: { code: auth.status === 503 ? "unconfigured" : "unauthorized", message: auth.message } }, { status: auth.status });
  }
  return NextResponse.json({ version: AGENT_VERSION, scopes: auth.scopes, tools: toolCatalog() });
}
