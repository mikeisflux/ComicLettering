import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { PASSES, cancelSubscription, capturePassOrder } from "@/lib/paypal";

/* Capture an approved pass order and unlock the account. Passes extend an
   existing unexpired pass rather than overwriting it; lifetime replaces
   everything and cancels any recurring PayPal subscription (best effort)
   so nobody keeps getting billed on top of a lifetime purchase.

   An order unlocks an account exactly ONCE. This endpoint used to be
   replayable: a captured order reads back as COMPLETED forever, and each
   repeat of the same orderId stacked the pass's months again. Every order
   is now a row (PassOrder), written when the server creates it and stamped
   when it is applied; a repeat finds the stamp and changes nothing. */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const { orderId } = await req.json().catch(() => ({}));
  if (!orderId || typeof orderId !== "string") return NextResponse.json({ error: "orderId required" }, { status: 400 });

  const row = await prisma.passOrder.findUnique({ where: { id: orderId } });
  if (row && row.userId !== user.id) {
    return NextResponse.json({ error: "That order belongs to a different account." }, { status: 403 });
  }
  /* already applied: the same answer as the first time, and nothing added */
  if (row?.capturedAt) return NextResponse.json({ ok: true });

  const cap = await capturePassOrder(orderId);
  if (!cap.ok) return NextResponse.json({ error: cap.error }, { status: 402 });
  /* an order this server has no record of is honored only when THIS call
     is the one that captured it (money moved just now) — never from an
     order someone captured earlier and is presenting again */
  if (!row && !cap.fresh) {
    return NextResponse.json({ error: "That order has already been used." }, { status: 409 });
  }
  /* the order must be ours in every particular: made for this account,
     for a known pass, at its price, in US dollars, and actually captured */
  if (cap.userId !== user.id) {
    return NextResponse.json({ error: "That order belongs to a different account." }, { status: 403 });
  }
  const tier = row ? row.tier : cap.tier;
  const pass = PASSES[tier];
  if (!pass || cap.tier !== tier || cap.amount !== pass.price || cap.currency !== "USD" || cap.captureStatus !== "COMPLETED") {
    return NextResponse.json({ error: "Captured order does not match a known pass." }, { status: 400 });
  }

  if (pass.months === null && user.subId && user.subStatus === "active") {
    await cancelSubscription(user.subId, "Replaced by lifetime purchase").catch(() => false);
  }
  /* claim the order and apply it in ONE transaction: two requests racing
     on the same order cannot both pass the claim, and a failed account
     update leaves the order unclaimed for a retry */
  await prisma.$transaction(async (tx) => {
    if (row) {
      const claimed = await tx.passOrder.updateMany({ where: { id: orderId, capturedAt: null }, data: { capturedAt: new Date(), captureId: cap.captureId || null } });
      if (claimed.count === 0) return;          // a concurrent request applied it
    } else {
      await tx.passOrder.create({ data: { id: orderId, userId: user.id, tier, capturedAt: new Date(), captureId: cap.captureId || null } });
    }
    if (pass.months === null) {
      /* lifetime */
      await tx.user.update({
        where: { id: user.id },
        data: { subStatus: "active", subPlan: "lifetime", subUntil: null, subId: null },
      });
      return;
    }
    /* stack passes: extend from the current expiry when one is still
       running — a CANCELLED subscription's paid-through date counts too.
       Read inside the transaction, so two different orders applied at
       once both count. */
    const cur = await tx.user.findUnique({ where: { id: user.id }, select: { subUntil: true, subStatus: true } });
    const base = cur?.subUntil && cur.subUntil.getTime() > Date.now()
      && (cur.subStatus === "active" || cur.subStatus === "cancelled")
      ? new Date(cur.subUntil) : new Date();
    const from = base.getTime();
    base.setMonth(base.getMonth() + pass.months);
    /* what a refund takes back — months do not subtract cleanly (the 31st
       plus six months is the 1st, and six months before that is not the 31st) */
    await tx.passOrder.update({ where: { id: orderId }, data: { addedMs: base.getTime() - from } });
    await tx.user.update({
      where: { id: user.id },
      /* a lapsed PayPal subscription id is dropped: left in place, the
         account page's self-heal rewrote the pass back to "yearly /
         cancelled" on the next visit */
      data: { subStatus: "active", subPlan: tier, subUntil: base, ...(cur?.subStatus !== "active" ? { subId: null } : {}) },
    });
  });
  return NextResponse.json({ ok: true });
}
