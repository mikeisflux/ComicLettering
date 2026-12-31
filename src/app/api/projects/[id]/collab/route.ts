/* Collaboration for one book: team, pinned page comments, review passes.
   GET returns the whole picture for the signed-in member; POST performs an
   action, dispatched on `op`. Every op re-checks the caller's role — the
   client UI only decides what to SHOW. */
import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { canEdit, projectRole } from "@/lib/collab";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Params) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;
  const role = await projectRole(id, user.id);
  if (!role) return NextResponse.json({ error: "not found" }, { status: 404 });
  const [project, shares, invites, comments, reviews] = await Promise.all([
    prisma.project.findUnique({ where: { id }, select: { name: true, user: { select: { name: true, email: true } } } }),
    prisma.projectShare.findMany({
      where: { projectId: id },
      select: { id: true, role: true, user: { select: { name: true, email: true } } },
      orderBy: { createdAt: "asc" },
    }),
    /* invitations nobody has accepted yet — the owner's own list */
    role === "owner"
      ? prisma.projectInvite.findMany({ where: { projectId: id }, select: { id: true, email: true, role: true }, orderBy: { createdAt: "asc" } })
      : Promise.resolve([]),
    prisma.pageComment.findMany({
      where: { projectId: id },
      select: {
        id: true, pageIndex: true, x: true, y: true, body: true, resolved: true,
        createdAt: true, authorId: true, author: { select: { name: true } },
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.reviewPass.findMany({
      where: { projectId: id },
      orderBy: { createdAt: "desc" },
      take: 20,
    }),
  ]);
  return NextResponse.json({
    role,
    me: user.id,
    owner: project?.user ? { name: project.user.name, email: project.user.email } : null,
    shares: shares.map((s) => ({ id: s.id, role: s.role, name: s.user.name, email: s.user.email })),
    invites,
    comments,
    reviews,
  });
}

export async function POST(req: Request, { params }: Params) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;
  const role = await projectRole(id, user.id);
  if (!role) return NextResponse.json({ error: "not found" }, { status: 404 });
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return NextResponse.json({ error: "bad request" }, { status: 400 }); }
  const op = String(body.op || "");

  try {
    /* ---- sharing (owner only) ---- */
    if (op === "share") {
      if (role !== "owner") return NextResponse.json({ error: "Only the owner can share the book." }, { status: 403 });
      const email = String(body.email || "").trim().toLowerCase();
      const shareRole = body.role === "editor" ? "editor" : "letterer";
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
        return NextResponse.json({ error: "That does not look like an email address." }, { status: 400 });
      }
      if (email === user.email.toLowerCase()) return NextResponse.json({ error: "That is your own account." }, { status: 400 });
      /* someone already ON the team: the owner knows them, change the role */
      const member = await prisma.projectShare.findFirst({ where: { projectId: id, user: { email } }, select: { id: true } });
      if (member) {
        await prisma.projectShare.update({ where: { id: member.id }, data: { role: shareRole } });
        return NextResponse.json({ ok: true, member: true });
      }
      /* anyone else gets an INVITATION, whether or not the address has an
         account: it waits for whoever signs in with that address, and
         becomes a share only when they accept. This used to answer "ask
         them to sign up first" for an unknown address and share on the
         spot for a known one — which made it a way to test any address
         for an account, and put books in people's libraries unasked. */
      const pending = await prisma.projectInvite.count({ where: { projectId: id } });
      const again = await prisma.projectInvite.findUnique({ where: { projectId_email: { projectId: id, email } }, select: { id: true } });
      if (!again && pending >= 25) return NextResponse.json({ error: "This book already has 25 open invitations — cancel one first." }, { status: 400 });
      await prisma.projectInvite.upsert({
        where: { projectId_email: { projectId: id, email } },
        create: { projectId: id, email, role: shareRole },
        update: { role: shareRole },
      });
      return NextResponse.json({ ok: true, invited: true });
    }
    if (op === "uninvite") {
      if (role !== "owner") return NextResponse.json({ error: "Only the owner can manage the team." }, { status: 403 });
      await prisma.projectInvite.deleteMany({ where: { id: String(body.inviteId || ""), projectId: id } });
      return NextResponse.json({ ok: true });
    }
    if (op === "unshare") {
      if (role !== "owner") return NextResponse.json({ error: "Only the owner can manage the team." }, { status: 403 });
      await prisma.projectShare.deleteMany({ where: { id: String(body.shareId || ""), projectId: id } });
      return NextResponse.json({ ok: true });
    }

    /* ---- comments (any member) ---- */
    if (op === "comment") {
      const text = String(body.body || "").trim().slice(0, 2000);
      const pageIndex = Number(body.pageIndex);
      const x = Number(body.x), y = Number(body.y);
      if (!text || !Number.isFinite(pageIndex) || !Number.isFinite(x) || !Number.isFinite(y)) {
        return NextResponse.json({ error: "bad comment" }, { status: 400 });
      }
      const c = await prisma.pageComment.create({
        data: { projectId: id, authorId: user.id, pageIndex: Math.max(0, Math.round(pageIndex)), x, y, body: text },
      });
      return NextResponse.json({ ok: true, id: c.id });
    }
    /* page insert/move/delete on the client: shift the pinned notes with
       their pages. `map` is { oldIndex: newIndex } for the ones that moved. */
    if (op === "remapPages") {
      if (!canEdit(role)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
      const map = (body.map && typeof body.map === "object" ? body.map : {}) as Record<string, unknown>;
      const moves = Object.entries(map)
        .map(([a, b]) => [Number(a), Number(b)] as [number, number])
        .filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && a >= 0 && b >= 0)
        .slice(0, 500);
      if (moves.length) {
        /* two passes through a temporary offset so a swap cannot collide */
        const OFF = 1_000_000;
        await prisma.$transaction([
          ...moves.map(([a, b]) => prisma.pageComment.updateMany({ where: { projectId: id, pageIndex: a }, data: { pageIndex: b + OFF } })),
          prisma.pageComment.updateMany({ where: { projectId: id, pageIndex: { gte: OFF } }, data: { pageIndex: { decrement: OFF } } }),
        ]);
      }
      return NextResponse.json({ ok: true });
    }
    if (op === "resolve") {
      await prisma.pageComment.updateMany({
        where: { id: String(body.commentId || ""), projectId: id },
        data: { resolved: body.resolved !== false },
      });
      return NextResponse.json({ ok: true });
    }
    if (op === "uncomment") {
      const c = await prisma.pageComment.findFirst({ where: { id: String(body.commentId || ""), projectId: id } });
      if (!c) return NextResponse.json({ error: "not found" }, { status: 404 });
      if (c.authorId !== user.id && role !== "owner") {
        return NextResponse.json({ error: "Only the author or the owner can delete a comment." }, { status: 403 });
      }
      await prisma.pageComment.delete({ where: { id: c.id } });
      return NextResponse.json({ ok: true });
    }

    /* ---- review passes ---- */
    if (op === "review") {
      /* letterer or owner asks for a pass */
      if (!canEdit(role)) return NextResponse.json({ error: "Only the letterer or owner can request review." }, { status: 403 });
      const open = await prisma.reviewPass.findFirst({ where: { projectId: id, status: "open" } });
      if (open) return NextResponse.json({ error: "A review pass is already open." }, { status: 409 });
      await prisma.reviewPass.create({
        data: { projectId: id, requestedBy: user.id, note: String(body.note || "").slice(0, 1000) || null },
      });
      return NextResponse.json({ ok: true });
    }
    if (op === "close") {
      /* editor or owner closes the open pass */
      if (role === "letterer") return NextResponse.json({ error: "Review passes are closed by the editor or owner." }, { status: 403 });
      const status = body.status === "approved" ? "approved" : "changes";
      const open = await prisma.reviewPass.findFirst({ where: { projectId: id, status: "open" } });
      if (!open) return NextResponse.json({ error: "No open review pass." }, { status: 404 });
      await prisma.reviewPass.update({
        where: { id: open.id },
        data: { status, closedBy: user.id, closedAt: new Date(), note: String(body.note || "").slice(0, 1000) || open.note },
      });
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: "unknown op" }, { status: 400 });
  } catch (err) {
    return NextResponse.json({ error: String(err).slice(0, 200) }, { status: 500 });
  }
}
