/* Invitations to other people's books, for the signed-in account. A book
   is shared by email address and only joins a library when its owner of
   that address accepts — nothing is added to anyone's library unasked. */
import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { crossSite, readJson } from "@/lib/requestGuard";

export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const rows = await prisma.projectInvite.findMany({
    where: { email: user.email.toLowerCase() },
    select: { id: true, role: true, project: { select: { name: true, userId: true, user: { select: { name: true } } } } },
    orderBy: { createdAt: "asc" },
  });
  return NextResponse.json(rows
    .filter((r) => r.project.userId !== user.id)
    .map((r) => ({ id: r.id, role: r.role, book: r.project.name, from: r.project.user?.name ?? "another letterer" })));
}

export async function POST(req: Request) {
  if (crossSite(req)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  let body: { id?: unknown; accept?: unknown };
  try { body = await readJson(req, 2_000); } catch { return NextResponse.json({ error: "bad request" }, { status: 400 }); }
  const inv = await prisma.projectInvite.findFirst({
    where: { id: String(body.id || ""), email: user.email.toLowerCase() },
    select: { id: true, role: true, projectId: true, project: { select: { userId: true } } },
  });
  if (!inv) return NextResponse.json({ error: "That invitation is no longer open." }, { status: 404 });
  const role = inv.role === "editor" ? "editor" : "letterer";
  await prisma.$transaction([
    ...(body.accept === true && inv.project.userId !== user.id
      ? [prisma.projectShare.upsert({
          where: { projectId_userId: { projectId: inv.projectId, userId: user.id } },
          create: { projectId: inv.projectId, userId: user.id, role },
          update: { role },
        })]
      : []),
    prisma.projectInvite.deleteMany({ where: { id: inv.id } }),
  ]);
  return NextResponse.json({ ok: true });
}
