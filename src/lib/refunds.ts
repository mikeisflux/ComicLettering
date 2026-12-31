/* Money that went back. A payment refunded in full, reversed by PayPal, or
   disputed by the buyer takes away what it bought:

     pass (3 / 6 months)  the months it added come off the account's date
     lifetime             the account goes back to having no plan
     subscription         the period that payment covered ends now and the
                          subscription is cancelled at PayPal, so nobody is
                          billed again for an account that is switched off

   A partial refund changes nothing — that is a discount, not a return. A
   dispute switches access off while it is open; won, it comes back; lost,
   it is treated as a refund. Everything here is idempotent: PayPal retries
   webhooks, and one refund arrives as more than one event. */
import { prisma } from "./db";
import { PASSES, cancelSubscription, getCapture, getSale, getSubscription } from "./paypal";

type Res = Record<string, unknown> & {
  id?: string; sale_id?: string; billing_agreement_id?: string; dispute_id?: string;
  amount?: { total?: string; value?: string };
  links?: { rel?: string; href?: string }[];
  seller_payable_breakdown?: { total_refunded_amount?: { value?: string } };
  disputed_transactions?: { seller_transaction_id?: string }[];
  dispute_outcome?: { outcome_code?: string };
};
type Pass = { id: string; userId: string; tier: string; captureId: string | null; addedMs: number | null };
/* the time a pass added: the amount recorded when it was applied; for
   orders older than that record, its months counted back from `end` */
const passMs = (row: Pass, months: number, end: Date) => {
  if (row.addedMs) return row.addedMs;
  const start = new Date(end);
  start.setMonth(start.getMonth() - months);
  /* months do not subtract cleanly: the 31st plus six months is the 1st,
     and six months before that is the 1st again — a day after the pass
     began. Take the EARLIEST day that leads to `end`, so a refunded pass
     never leaves a sliver of access behind. */
  const lands = (d: Date) => new Date(d).setMonth(d.getMonth() + months);
  for (let i = 0; i < 4; i++) {
    const prev = new Date(start);
    prev.setDate(prev.getDate() - 1);
    if (lands(prev) < end.getTime()) break;
    start.setTime(prev.getTime());
  }
  return end.getTime() - start.getTime();
};
type Sale = { id: string; subId: string; amount: string };

/* a refund names the payment it belongs to in its "up" link */
const upId = (res: Res, kind: "captures" | "sale"): string | null => {
  for (const l of res.links || []) {
    const m = l.rel === "up" || l.rel === "sale" ? new RegExp(`/${kind}/([A-Za-z0-9-]+)`).exec(l.href || "") : null;
    if (m) return m[1];
  }
  return null;
};
const isRefund = (ref: string) => ref.startsWith("refund:");

/* ---- passes ---- */

async function findPass(captureId: string, cap: Awaited<ReturnType<typeof getCapture>>): Promise<Pass | null> {
  let row = await prisma.passOrder.findFirst({ where: { captureId } });
  /* orders captured before capture ids were kept: by the order the capture
     belongs to, else by what the order said it was for */
  if (!row && cap?.orderId) row = await prisma.passOrder.findUnique({ where: { id: cap.orderId } });
  if (!row && cap?.customId.includes(":")) {
    const [tier, userId] = cap.customId.split(":");
    row = await prisma.passOrder.findFirst({
      where: { userId, tier, captureId: null, revokedAt: null, capturedAt: { not: null } },
      orderBy: { capturedAt: "desc" },
    });
  }
  if (row && !row.captureId) await prisma.passOrder.update({ where: { id: row.id }, data: { captureId } });
  return row;
}

async function revokePass(row: Pass, ref: string) {
  await prisma.$transaction(async (tx) => {
    const fresh = await tx.passOrder.updateMany({
      where: { id: row.id, revokedAt: null, capturedAt: { not: null } },
      data: { revokedAt: new Date(), revokeRef: ref },
    });
    if (!fresh.count) {
      /* already taken away by a dispute, and now the money really is gone:
         a later "dispute closed" must not hand the pass back */
      if (isRefund(ref)) await tx.passOrder.updateMany({ where: { id: row.id, NOT: { revokeRef: { startsWith: "refund:" } } }, data: { revokeRef: ref } });
      return;
    }
    const pass = PASSES[row.tier];
    const u = await tx.user.findUnique({ where: { id: row.userId }, select: { subPlan: true, subUntil: true } });
    if (!pass || !u) return;
    if (pass.months === null) {
      if (u.subPlan === "lifetime") await tx.user.update({ where: { id: row.userId }, data: { subStatus: "none", subPlan: null, subUntil: null } });
      return;
    }
    /* nothing to take from an account with no end date (lifetime, a
       running subscription, access granted by an admin) */
    if (u.subPlan === "lifetime" || !u.subUntil) return;
    const until = new Date(u.subUntil.getTime() - passMs(row, pass.months, u.subUntil));
    await tx.user.update({ where: { id: row.userId }, data: { subUntil: until } });
  });
}

/* a dispute closed in the seller's favor: give back what it took */
async function restorePasses(ref: string) {
  const rows = await prisma.passOrder.findMany({ where: { revokeRef: ref, revokedAt: { not: null } } });
  for (const row of rows) {
    let cancelSub: string | null = null;
    await prisma.$transaction(async (tx) => {
      const claimed = await tx.passOrder.updateMany({ where: { id: row.id, revokeRef: ref, revokedAt: { not: null } }, data: { revokedAt: null, revokeRef: null } });
      const pass = PASSES[row.tier];
      const u = await tx.user.findUnique({ where: { id: row.userId }, select: { subPlan: true, subStatus: true, subUntil: true, subId: true } });
      if (!claimed.count || !pass || !u || u.subPlan === "lifetime") return;
      if (pass.months === null) {
        if (u.subId && u.subStatus === "active") cancelSub = u.subId;
        await tx.user.update({ where: { id: row.userId }, data: { subStatus: "active", subPlan: "lifetime", subUntil: null, subId: null } });
        return;
      }
      if (u.subStatus === "active" && !u.subUntil) return;      // a running subscription covers it
      let base = u.subUntil ? new Date(u.subUntil) : new Date();
      if (row.addedMs) base = new Date(base.getTime() + row.addedMs);
      else base.setMonth(base.getMonth() + pass.months);
      await tx.user.update({
        where: { id: row.userId },
        data: { subStatus: "active", subPlan: row.tier, subUntil: base, ...(u.subStatus !== "active" ? { subId: null } : {}) },
      });
    });
    if (cancelSub) await cancelSubscription(cancelSub, "Replaced by lifetime purchase").catch(() => false);
  }
}

/* ---- subscription payments ---- */

export async function recordSale(res: Res, at: Date) {
  const id = res.id, subId = res.billing_agreement_id;
  if (typeof id !== "string" || typeof subId !== "string" || !id || !subId) return;
  await prisma.subPayment.upsert({
    where: { id }, update: {},
    create: { id, subId, amount: String(res.amount?.total ?? ""), createdAt: at },
  });
}

async function findSale(saleId: string, sale: Awaited<ReturnType<typeof getSale>>): Promise<Sale | null> {
  const row = await prisma.subPayment.findUnique({ where: { id: saleId } });
  if (row || !sale?.subId) return row;
  /* a payment from before payments were recorded */
  const t = Date.parse(sale.createTime);
  return prisma.subPayment.upsert({
    where: { id: saleId }, update: {},
    create: { id: saleId, subId: sale.subId, amount: sale.amount, ...(Number.isFinite(t) ? { createdAt: new Date(t) } : {}) },
  });
}

/* only the newest payment covers the period that is running now */
async function isNewest(row: Sale) {
  const newest = await prisma.subPayment.findFirst({ where: { subId: row.subId }, orderBy: { createdAt: "desc" }, select: { id: true } });
  return newest?.id === row.id;
}

/** the payment for the running period was returned: there is no paid-through date */
export async function paidPeriodRevoked(subId: string): Promise<boolean> {
  const newest = await prisma.subPayment.findFirst({ where: { subId }, orderBy: { createdAt: "desc" }, select: { revokedAt: true, revokeRef: true } });
  return !!newest?.revokedAt && isRefund(newest.revokeRef || "");
}

/* an account whose access comes from the subscription — not one that also
   holds a pass, lifetime or admin-granted access. (Spelled as an OR: a
   plain "not in" skips accounts whose plan was never filled in.) */
const RECURRING = { OR: [{ subPlan: null }, { subPlan: { in: ["monthly", "yearly"] } }] };

async function endSubscription(subId: string, at: Date) {
  await cancelSubscription(subId, "Payment refunded").catch(() => false);
  await prisma.user.updateMany({
    where: { subId, subStatus: { in: ["active", "cancelled", "suspended"] }, ...RECURRING },
    data: { subStatus: "cancelled", subUntil: new Date(), subUpdatedAt: at },
  });
}

async function revokeSale(row: Sale, ref: string, at: Date) {
  const fresh = await prisma.subPayment.updateMany({ where: { id: row.id, revokedAt: null }, data: { revokedAt: new Date(), revokeRef: ref } });
  if (!fresh.count) {
    if (!isRefund(ref)) return;
    const up = await prisma.subPayment.updateMany({ where: { id: row.id, NOT: { revokeRef: { startsWith: "refund:" } } }, data: { revokeRef: ref } });
    if (!up.count) return;                       // this refund was already applied
  }
  if (!(await isNewest(row))) return;
  if (isRefund(ref)) { await endSubscription(row.subId, at); return; }
  /* a dispute: off while it is open, the subscription itself left alone */
  await prisma.user.updateMany({
    where: { subId: row.subId, subStatus: "active", ...RECURRING },
    data: { subStatus: "suspended", subUpdatedAt: at },
  });
}

async function restoreSales(ref: string) {
  const rows = await prisma.subPayment.findMany({ where: { revokeRef: ref, revokedAt: { not: null } } });
  for (const row of rows) {
    const claimed = await prisma.subPayment.updateMany({ where: { id: row.id, revokeRef: ref, revokedAt: { not: null } }, data: { revokedAt: null, revokeRef: null } });
    if (!claimed.count || !(await isNewest(row))) continue;
    const sub = await getSubscription(row.subId).catch(() => null);
    if (sub?.status !== "ACTIVE") continue;
    await prisma.user.updateMany({ where: { subId: row.subId, subStatus: "suspended" }, data: { subStatus: "active", subUntil: null } });
  }
}

/* ---- the webhook's entry point ---- */

const SELLER_WON = new Set(["RESOLVED_SELLER_FAVOUR", "CANCELED_BY_BUYER", "DENIED"]);

export async function handleMoneyBack(type: string, res: Res, at: Date): Promise<void> {
  if (type === "PAYMENT.SALE.COMPLETED") { await recordSale(res, at); return; }

  if (type === "PAYMENT.CAPTURE.REFUNDED" || type === "PAYMENT.CAPTURE.REVERSED") {
    const capId = upId(res, "captures");
    if (!capId) { console.warn("paypal webhook:", type, "names no capture", res.id); return; }
    const cap = await getCapture(capId);
    const row = await findPass(capId, cap);
    if (!row) { console.warn("paypal webhook:", type, "for a payment this site has no order for", capId); return; }
    const price = Number(PASSES[row.tier]?.price);
    const full = type.endsWith("REVERSED") || (cap && cap.status
      ? cap.status === "REFUNDED"
      : Number(res.seller_payable_breakdown?.total_refunded_amount?.value) >= price);
    if (full) await revokePass(row, `refund:${res.id ?? capId}`);
    return;
  }

  if (type === "PAYMENT.SALE.REFUNDED" || type === "PAYMENT.SALE.REVERSED") {
    const saleId = typeof res.sale_id === "string" && res.sale_id ? res.sale_id : upId(res, "sale");
    if (!saleId) { console.warn("paypal webhook:", type, "names no payment", res.id); return; }
    const sale = await getSale(saleId);
    const row = await findSale(saleId, sale);
    if (!row) { console.warn("paypal webhook:", type, "for a payment this site has no subscription for", saleId); return; }
    const full = type.endsWith("REVERSED") || (sale && sale.state
      ? sale.state === "refunded"
      : !!row.amount && Math.abs(Number(res.amount?.total)) >= Number(row.amount));
    if (full) await revokeSale(row, `refund:${res.id ?? saleId}`, at);
    return;
  }

  if (type === "CUSTOMER.DISPUTE.CREATED") {
    const ref = res.dispute_id;
    if (typeof ref !== "string" || !ref || isRefund(ref)) return;
    for (const t of res.disputed_transactions || []) {
      const id = t.seller_transaction_id;
      if (typeof id !== "string" || !id) continue;
      /* a pass payment or a subscription payment — the stored records
         first, PayPal's own only for payments older than those records */
      let pass = await findPass(id, null);
      let sale = pass ? null : await findSale(id, null);
      if (!pass && !sale) pass = await findPass(id, await getCapture(id));
      if (!pass && !sale) sale = await findSale(id, await getSale(id));
      if (pass) await revokePass(pass, ref);
      else if (sale) await revokeSale(sale, ref, at);
      else console.warn("paypal webhook: dispute", ref, "for a payment this site has no record of", id);
    }
    return;
  }

  if (type === "CUSTOMER.DISPUTE.RESOLVED") {
    const ref = res.dispute_id;
    if (typeof ref !== "string" || !ref || isRefund(ref)) return;
    if (SELLER_WON.has(String(res.dispute_outcome?.outcome_code ?? ""))) {
      await restorePasses(ref);
      await restoreSales(ref);
      return;
    }
    /* lost (or settled by paying the buyer): the same as a refund */
    const lost = `refund:${ref}`;
    await prisma.passOrder.updateMany({ where: { revokeRef: ref, revokedAt: { not: null } }, data: { revokeRef: lost } });
    for (const row of await prisma.subPayment.findMany({ where: { revokeRef: ref, revokedAt: { not: null } } })) {
      await revokeSale(row, lost, at);
    }
  }
}
