import { and, eq, ne } from "drizzle-orm";
import type { BotDeps } from "@/lib/bot/types";
import { notify } from "@/lib/bot/text";
import { findContact } from "@/lib/contacts";
import { type CardanoInvoice, cardanoAddresses, cardanoInvoices, type User } from "@/lib/db/schema";
import { displayName, findUserByHandle, findUserByPhone, getUserById, isClaimed } from "@/lib/identity";
import { newId } from "@/lib/ids";
import { WHO } from "@/lib/operator/grammar";
import { replies } from "@/lib/operator/replies";
import { normalizePhone } from "@/lib/phone";
import { errorText } from "@/lib/settlement/redact";
import { isTestnetAddress, shortAddress } from "./address";
import type { InvoiceStateChanged, PartnerInvoiceResult, PartnerInvoiceTerms, WebhookState } from "./vendor/spawn-client";

/**
 * Cardano invoices by text. The SPAWN runner (dialup.cash) does the Cardano work: it binds each invoice to
 * an Aiken validator, lets any preprod wallet pay it, releases the money to the member's own address, and
 * indexes the chain. Dial signs the invoice terms with its own issuer key, never holds Cardano funds, and
 * keeps a copy of each invoice that the runner's webhook updates.
 */

/** What the operator needs from the runner: create one invoice. The vendored SPAWN SDK implements it. */
export type CardanoInvoicer = {
  create: (terms: PartnerInvoiceTerms) => Promise<PartnerInvoiceResult>;
};

/** Seven days, like escrow: long enough to pay, short enough that nothing waits forever. */
const EXPIRES_IN_MINUTES = 7 * 24 * 60;
/** The runner's limit on one invoice, in whole test INVOICE tokens. */
const MAX_QUANTITY = 9_999_999;

export type CardanoCommand =
  | { kind: "cardano_address"; address: string }
  | { kind: "cardano_invoice"; who: string | null; quantity: string; memo: string | null };

const ADDRESS_RE = /^\s*(?:my\s+)?cardano(?:\s+address)?(?:\s+is)?\s*:?\s+(\S+)\s*$/i;
const BARE_ADDRESS_RE = /^\s*(addr_test1\S+)\s*$/i;
const INVOICE_RE = new RegExp(
  String.raw`^\s*(?:please\s+)?(?:invoice|bill)\s+(?:(${WHO})\s+)?\$?(\d{1,7}(?:\.\d+)?)\s*(?:usdc?|dollars?|bucks|invoice|tokens?)?(?:\s+for\s+(.+?))?\s+on\s+cardano\s*[.!]?$`,
  "i",
);

/** "cardano addr_test1…", a bare addr_test1… address, or "invoice sam $20 for logo on cardano". Null for anything else. */
export function parseCardano(body: string): CardanoCommand | null {
  const addr = ADDRESS_RE.exec(body) ?? BARE_ADDRESS_RE.exec(body);
  if (addr?.[1]) return { kind: "cardano_address", address: addr[1] };
  const inv = INVOICE_RE.exec(body);
  if (!inv?.[2]) return null;
  return { kind: "cardano_invoice", who: inv[1]?.trim() || null, quantity: inv[2], memo: inv[3]?.trim() || null };
}

export async function getCardanoAddress(deps: Pick<BotDeps, "db">, userId: string): Promise<string | null> {
  const [row] = await deps.db.select().from(cardanoAddresses).where(eq(cardanoAddresses.userId, userId)).limit(1);
  return row?.address ?? null;
}

async function saveCardanoAddress(deps: BotDeps, userId: string, address: string): Promise<void> {
  await deps.db
    .insert(cardanoAddresses)
    .values({ userId, address, updatedAt: deps.now() })
    .onConflictDoUpdate({ target: cardanoAddresses.userId, set: { address, updatedAt: deps.now() } });
}

/** The Dial member an invoice is addressed to, if they are one. Never creates an account. */
async function findPayer(deps: BotDeps, owner: User, who: string): Promise<User | null> {
  if (who.startsWith("@")) return findUserByHandle(deps.db, who.slice(1).toLowerCase());
  const phone = normalizePhone(who) ?? (await findContact(deps.db, owner.id, who))?.phone ?? null;
  if (phone) return findUserByPhone(deps.db, phone);
  return findUserByHandle(deps.db, who.toLowerCase());
}

/** The reply to a Cardano command. */
export async function cardanoReply(deps: BotDeps, user: User, cmd: CardanoCommand): Promise<string> {
  if (cmd.kind === "cardano_address") {
    const address = cmd.address.trim().toLowerCase();
    if (!isTestnetAddress(address)) return replies.cardanoAddressBad();
    await saveCardanoAddress(deps, user.id, address);
    return replies.cardanoAddressSaved(shortAddress(address));
  }
  return createCardanoInvoice(deps, user, cmd);
}

async function createCardanoInvoice(
  deps: BotDeps,
  user: User,
  cmd: Extract<CardanoCommand, { kind: "cardano_invoice" }>,
): Promise<string> {
  if (!deps.cardano) return replies.cardanoOff();
  const quantity = Number(cmd.quantity);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) return replies.cardanoBadAmount();
  const beneficiary = await getCardanoAddress(deps, user.id);
  if (!beneficiary) return replies.cardanoNeedAddress();

  const payer = cmd.who ? await findPayer(deps, user, cmd.who) : null;
  if (payer?.id === user.id) return replies.cardanoSelf();
  const id = newId("ci");
  const memo = cmd.memo?.slice(0, 140) ?? null;
  await deps.db.insert(cardanoInvoices).values({
    id,
    userId: user.id,
    payerId: payer?.id ?? null,
    beneficiary,
    quantity,
    memo,
    createdAt: deps.now(),
    updatedAt: deps.now(),
  });

  let created: PartnerInvoiceResult;
  try {
    created = await deps.cardano.create({
      beneficiary,
      quantity: String(quantity),
      ...(memo ? { memo } : {}),
      expiresInMinutes: EXPIRES_IN_MINUTES,
      externalRef: id,
    });
  } catch (e) {
    console.error("cardano invoice create failed", id, errorText(e));
    await deps.db
      .update(cardanoInvoices)
      .set({ state: "failed", error: errorText(e).slice(0, 500), updatedAt: deps.now() })
      .where(eq(cardanoInvoices.id, id));
    return replies.cardanoFailed();
  }

  await deps.db
    .update(cardanoInvoices)
    .set({ instanceId: created.instanceId, url: created.links.url, state: created.state, updatedAt: deps.now() })
    .where(eq(cardanoInvoices.id, id));

  // Only a member who texts the operator gets the link from us; anyone else gets it from the sender.
  const texted = payer !== null && isClaimed(payer) && (await notify(deps, payer.phone, replies.cardanoInvoiceToPayer(displayName(user), quantity, memo, created.links.url)));
  const who = payer ? displayName(payer) : cmd.who;
  return replies.cardanoInvoiceReady(quantity, memo, who, created.links.url, texted);
}

/** States after which nothing more happens to an invoice. */
const FINAL: ReadonlySet<string> = new Set<WebhookState>(["completed_confirmed", "cancelled_confirmed", "expired_unfunded", "conflicted"]);

/**
 * One state change from the runner's webhook. Moves our copy at most once per state (the runner may
 * deliver an event twice) and texts the member when their invoice is paid, refunded or expired.
 * Returns false when the event names no invoice of ours.
 */
export async function applyCardanoEvent(
  deps: Pick<BotDeps, "db" | "sendSms" | "now">,
  event: InvoiceStateChanged,
): Promise<boolean> {
  const [row] = await deps.db.select().from(cardanoInvoices).where(eq(cardanoInvoices.id, event.externalRef)).limit(1);
  if (!row) return false;
  if (row.instanceId && row.instanceId !== event.instanceId) return false;
  if (row.state === event.state || FINAL.has(row.state)) return true;

  const moved = await deps.db
    .update(cardanoInvoices)
    .set({
      state: event.state,
      instanceId: event.instanceId,
      url: row.url ?? event.url,
      txHash: event.txHash ?? row.txHash,
      explorerUrl: event.explorer ?? row.explorerUrl,
      updatedAt: deps.now(),
    })
    .where(and(eq(cardanoInvoices.id, row.id), ne(cardanoInvoices.state, event.state)))
    .returning({ id: cardanoInvoices.id });
  if (moved.length === 0) return true;

  const note = await noticeFor(deps, row, event);
  if (note) {
    const owner = await getUserById(deps.db, row.userId);
    if (owner) await notify(deps, owner.phone, note);
  }
  return true;
}

async function noticeFor(
  deps: Pick<BotDeps, "db">,
  row: CardanoInvoice,
  event: InvoiceStateChanged,
): Promise<string | null> {
  switch (event.state) {
    case "completed_confirmed": {
      const payer = row.payerId ? await getUserById(deps.db, row.payerId) : null;
      return replies.cardanoPaid(row.quantity, row.memo, payer ? displayName(payer) : null, event.explorer ?? event.url);
    }
    case "cancelled_confirmed":
      return replies.cardanoRefunded(row.quantity, row.memo);
    case "expired_unfunded":
      return replies.cardanoExpired(row.quantity, row.memo);
    default:
      return null;
  }
}
