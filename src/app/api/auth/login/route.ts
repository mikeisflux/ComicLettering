import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { createSession, hasAccess, verifyPassword } from "@/lib/auth";
import { verifyCaptcha } from "@/lib/captcha";
import { clientIp, isBlocked, noteSuspicious } from "@/lib/botblock";
import { crossSite, readJson } from "@/lib/requestGuard";

export async function POST(req: Request) {
  try {
    const ip = clientIp(req);
    const ua = req.headers.get("user-agent");
    if (await isBlocked(ip)) return NextResponse.json({ error: "Too many attempts. Try again later." }, { status: 429 });
    if (crossSite(req)) return NextResponse.json({ error: "Sign in from the LetterMyComic site." }, { status: 403 });
    const { email, password, captcha } = await readJson<{ email?: string; password?: string; captcha?: string }>(req, 16_000);
    const cap = await verifyCaptcha(captcha, "login");
    if (!cap.ok) {
      await noteSuspicious(ip, "Failed captcha on login", { userAgent: ua, path: "/api/auth/login", strict: true });
      return NextResponse.json({ error: cap.reason }, { status: 400 });
    }
    const user = await prisma.user.findUnique({ where: { email: String(email || "").trim().toLowerCase() } });
    if (!user || !(await verifyPassword(String(password || ""), user.passwordHash))) {
      // brute-force protection: repeated failures escalate to a firewall block
      await noteSuspicious(ip, "Failed login", { userAgent: ua, path: "/api/auth/login", strict: true }, 10, 10);
      return NextResponse.json({ error: "Invalid email or password." }, { status: 401 });
    }
    await createSession(user.id, user.passwordHash);
    return NextResponse.json({ ok: true, isAdmin: user.isAdmin, subStatus: user.subStatus, access: hasAccess(user) });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "Something went wrong — please try again." }, { status: 500 });
  }
}
