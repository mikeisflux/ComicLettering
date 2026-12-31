import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getSubscription } from "@/lib/paypal";
import { getSetting } from "@/lib/settings";

/* Called after PayPal onApprove: verify the subscription server-side
   and unlock the account. */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  try {
    const { subscriptionId } = await req.json();
    if (!subscriptionId) return NextResponse.json({ error: "subscriptionId required" }, { status: 400 });
    const sub = await getSubscription(String(subscriptionId));
    if (!sub) return NextResponse.json({ error: "Subscription not found at PayPal." }, { status: 404 });
    if (sub.status !== "ACTIVE" && sub.status !== "APPROVED") {
      return NextResponse.json({ error: `Subscription is ${sub.status}, not active.` }, { status: 402 });
    }
    /* one PayPal subscription unlocks exactly ONE account — otherwise a
       single paying customer could activate unlimited accounts by replaying
       the same subscriptionId */
    const taken = await prisma.user.findFirst({
      where: { subId: String(subscriptionId), NOT: { id: user.id } },
      select: { id: true },
    });
    if (taken) {
      return NextResponse.json(
        { error: "This subscription is already linked to another account." },
        { status: 409 });
    }
    /* it must be one of OUR two plans at its own price, bought for THIS
       account: the id alone proved only that some active subscription
       exists on the merchant account — any plan (or a price overridden in
       the browser) unlocked the studio and was labeled "yearly" */
    const monthly = await getSetting("PAYPAL_PLAN_MONTHLY");
    const yearly = await getSetting("PAYPAL_PLAN_YEARLY");
    if (!sub.plan_id || (sub.plan_id !== monthly && sub.plan_id !== yearly) || sub.plan_overridden) {
      return NextResponse.json({ error: "That subscription is not a LetterMyComic plan." }, { status: 400 });
    }
    if (sub.custom_id && sub.custom_id !== user.id) {
      return NextResponse.json({ error: "That subscription belongs to a different account." }, { status: 403 });
    }
    const plan = sub.plan_id === monthly ? "monthly" : "yearly";
    await prisma.user.update({
      where: { id: user.id },
      /* a running pass's expiry must not outlive the upgrade: with subUntil
         left set, the yearly subscriber was locked out on the pass's date */
      data: { subStatus: "active", subPlan: plan, subId: String(subscriptionId), subUntil: null },
    });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Could not verify the subscription." }, { status: 500 });
  }
}
