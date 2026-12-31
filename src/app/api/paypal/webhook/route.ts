import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { verifyWebhook } from "@/lib/paypal";
import { readText } from "@/lib/requestGuard";
import { handleMoneyBack, paidPeriodRevoked } from "@/lib/refunds";

/* PayPal webhook: keeps subscription status in sync (cancellations,
   suspensions, payment failures) and takes back what a refunded, reversed
   or disputed payment bought (see lib/refunds). Configure the webhook in
   the PayPal dashboard pointing at /api/paypal/webhook and store its ID in
   Admin → Settings for signature verification. Events it acts on:
     BILLING.SUBSCRIPTION.ACTIVATED / RE-ACTIVATED / CANCELLED / SUSPENDED / EXPIRED
     PAYMENT.SALE.COMPLETED / DENIED / REFUNDED / REVERSED
     PAYMENT.CAPTURE.REFUNDED / REVERSED
     CUSTOMER.DISPUTE.CREATED / RESOLVED */
export async function POST(req: Request) {
  let raw: string;
  try { raw = await readText(req, 1_000_000); } catch { return NextResponse.json({ error: "body too large" }, { status: 413 }); }
  const verified = await verifyWebhook(req.headers, raw);
  if (!verified) return NextResponse.json({ error: "signature verification failed" }, { status: 400 });
  try {
    const event = JSON.parse(raw);
    const type: string = event.event_type || "";
    const subId: string | undefined = event.resource?.id;

    /* Idempotency/ordering guard: only apply an event if it is newer than the
       last applied one, so retried or out-of-order deliveries (e.g. a delayed
       ACTIVATED arriving after CANCELLED) can never regress the stored status.
       Without a usable create_time we apply unconditionally (old behavior) but
       still stamp subUpdatedAt. */
    const parsed = Date.parse(event.create_time || "");
    const eventTime = Number.isFinite(parsed) ? new Date(parsed) : new Date();
    const timeGuard = Number.isFinite(parsed)
      ? { OR: [{ subUpdatedAt: null }, { subUpdatedAt: { lt: eventTime } }] }
      : {};

    if (subId && type.startsWith("BILLING.SUBSCRIPTION.")) {
      const map: Record<string, string> = {
        "BILLING.SUBSCRIPTION.CANCELLED": "cancelled",
        "BILLING.SUBSCRIPTION.SUSPENDED": "suspended",
        "BILLING.SUBSCRIPTION.EXPIRED": "cancelled",
        "BILLING.SUBSCRIPTION.ACTIVATED": "active",
        "BILLING.SUBSCRIPTION.RE-ACTIVATED": "active",
      };
      const status = map[type];
      if (status) {
        /* a cancellation keeps access to the end of the paid period; a
           (re)activation clears any stale pass/period date */
        const nb = Date.parse(event.resource?.billing_info?.next_billing_time || "");
        let paidThrough = Number.isFinite(nb) && nb > Date.now() ? nb : NaN;
        if (status === "cancelled" && !Number.isFinite(paidThrough)) {
          /* PayPal drops next_billing_time once a subscription is cancelled
             — a cancellation made on PayPal's side arrived with no date and
             cut the subscriber off on the spot. Work the paid-through date
             out from the last payment and the plan's period. */
          const lp = Date.parse(event.resource?.billing_info?.last_payment?.time || "");
          const u = await prisma.user.findFirst({ where: { subId }, select: { subPlan: true } });
          if (Number.isFinite(lp) && u) {
            const end = new Date(lp);
            if (u.subPlan === "monthly") end.setMonth(end.getMonth() + 1); else end.setFullYear(end.getFullYear() + 1);
            if (end.getTime() > Date.now()) paidThrough = end.getTime();
          }
        }
        /* …unless that last payment went back to the buyer: the refund
           ended the period, and this cancellation (which the refund itself
           triggers) must not re-open it */
        const refunded = status === "cancelled" && await paidPeriodRevoked(subId);
        const until = refunded ? { subUntil: new Date() }
          : status === "cancelled" && Number.isFinite(paidThrough) ? { subUntil: new Date(paidThrough) }
          : status === "active" ? { subUntil: null } : {};
        await prisma.user.updateMany({
          where: { subId, ...timeGuard },
          data: { subStatus: status, subUpdatedAt: eventTime, ...until },
        });
        /* activation for an account whose /activate call failed after
           approval: the subscription was created with the user id as
           custom_id, so link it here rather than billing a ghost */
        if (status === "active" && typeof event.resource?.custom_id === "string"
          /* one subscription, one account — as in /activate */
          && !(await prisma.user.findFirst({ where: { subId }, select: { id: true } }))) {
          await prisma.user.updateMany({
            where: { id: event.resource.custom_id, subId: null },
            data: { subId, subStatus: "active", subUpdatedAt: eventTime, subUntil: null },
          });
        }
      }
    }
    if (type === "PAYMENT.SALE.DENIED" && event.resource?.billing_agreement_id) {
      await prisma.user.updateMany({
        where: { subId: event.resource.billing_agreement_id, ...timeGuard },
        data: { subStatus: "suspended", subUpdatedAt: eventTime },
      });
    }
    if (/^(PAYMENT\.(SALE|CAPTURE)\.(COMPLETED|REFUNDED|REVERSED)|CUSTOMER\.DISPUTE\.(CREATED|RESOLVED))$/.test(type) && event.resource) {
      await handleMoneyBack(type, event.resource, eventTime);
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("paypal webhook", err);
    return NextResponse.json({ error: "webhook failed" }, { status: 500 });
  }
}
