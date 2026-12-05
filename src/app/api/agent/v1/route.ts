import { NextResponse } from "next/server";
import { authenticate, toolCount, AGENT_VERSION } from "@/lib/agent/registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/agent/v1 — identity + scopes for the authenticated agent key.
export async function GET(req: Request) {
  const auth = authenticate(req);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: { code: auth.status === 503 ? "unconfigured" : "unauthorized", message: auth.message } }, { status: auth.status });
  }
  return NextResponse.json({
    ok: true,
    service: "lettermycomic",
    version: AGENT_VERSION,
    key: { name: auth.keyName, scopes: auth.scopes },
    tools: toolCount(),
    catalog: "/api/agent/v1/tools",
  });
}
