import { NextResponse } from "next/server";
import { authenticate, runTool, AgentError } from "@/lib/agent/registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// POST /api/agent/v1/tools/{name} — run a tool; body is the args object.
export async function POST(req: Request, { params }: { params: Promise<{ name: string }> }) {
  const auth = authenticate(req);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: { code: auth.status === 503 ? "unconfigured" : "unauthorized", message: auth.message } }, { status: auth.status });
  }
  const { name } = await params;

  let args: Record<string, unknown> = {};
  try {
    const body = await req.json();
    if (body && typeof body === "object" && !Array.isArray(body)) args = body as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, tool: name, error: { code: "invalid_json", message: "Request body must be a JSON object." } }, { status: 400 });
  }

  try {
    return NextResponse.json(await runTool(name, args, auth.scopes));
  } catch (e) {
    if (e instanceof AgentError) {
      const status =
        e.code === "unknown_tool" || e.code === "not_found" ? 404 :
        e.code === "insufficient_scope" ? 403 :
        e.code === "confirmation_required" ? 409 : 400;
      return NextResponse.json({ ok: false, tool: name, error: { code: e.code, message: e.message, details: e.details } }, { status });
    }
    return NextResponse.json({ ok: false, tool: name, error: { code: "tool_error", message: e instanceof Error ? e.message : String(e) } }, { status: 500 });
  }
}
