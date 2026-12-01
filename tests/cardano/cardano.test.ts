import { beforeEach, describe, expect, it } from "vitest";
import { handleInbound } from "@/lib/bot/handle-inbound";
import type { BotDeps } from "@/lib/bot/types";
import { isTestnetAddress } from "@/lib/cardano/address";
import { applyCardanoEvent, type CardanoInvoicer, getCardanoAddress, parseCardano } from "@/lib/cardano/invoices";
import {
  createPartnerInvoice,
  generateSigner,
  type InvoiceStateChanged,
  type PartnerInvoiceTerms,
  signWebhook,
  verifyEnvelope,
  verifyWebhook,
} from "@/lib/cardano/vendor/spawn-client";
import type { Db } from "@/lib/db/client";
import { cardanoInvoices } from "@/lib/db/schema";
import { findUserByPhone } from "@/lib/identity";
import type { InboundSms } from "@/lib/sms/inbound";
import { createTestDb } from "../helpers/db";
import { smsSink, testDeps } from "../helpers/fakes";

const ALEX = "+15550000010";
const SAM = "+15550000011";
const ADDR = "addr_test1vqqqwrs4rs3j5vfc8ary64zmvf5hqam7skxf8x4p4zhmd0ge2tkmq";
const OTHER = "addr_test1vqz3y8ev89r9xcrd02refgdwh0ydtch0lsy3vges8499weqt74f5e";
const PAY_URL = "https://dialup.cash/pay/0123456789abcdef0123456789abcdef";

let db: Db;
let deps: BotDeps;
let sms: ReturnType<typeof smsSink>;
let created: PartnerInvoiceTerms[];
let k = 0;

const fakeInvoicer = (fail = false): CardanoInvoicer => ({
  create: async (terms) => {
    if (fail) throw new Error("runner down");
    created.push(terms);
    return {
      instanceId: "0123456789abcdef0123456789abcdef",
      invoiceId: `inv-${terms.externalRef}`,
      state: "verified",
      created: true,
      links: { url: PAY_URL, json: `${PAY_URL}.json`, qr: `${PAY_URL}/qr.svg`, og: `${PAY_URL}/og.png` },
    };
  },
});

const msg = (from: string, body: string): InboundSms => ({ to: "+18066071387", from, body, dedupeKey: `c${++k}` });
const say = async (from: string, body: string) => {
  await handleInbound(deps, msg(from, body));
  return sms.last(from);
};

beforeEach(async () => {
  db = await createTestDb();
  sms = smsSink();
  created = [];
  deps = testDeps(db, { sendSms: sms.sendSms, cardano: fakeInvoicer() });
  await say(ALEX, "hi");
  await say(ALEX, "call me Alex");
  await say(SAM, "hi");
  await say(SAM, "call me Sam");
});

describe("Cardano addresses", () => {
  it("accepts a preprod address with a valid checksum and refuses typos and mainnet", () => {
    expect(isTestnetAddress(ADDR)).toBe(true);
    expect(isTestnetAddress(`${ADDR.slice(0, -1)}x`)).toBe(false);
    expect(isTestnetAddress(ADDR.toUpperCase())).toBe(false);
    expect(isTestnetAddress("addr1vqqqwrs4rs3j5vfc8ary64zmvf5hqam7skxf8x4p4zhmd0ge2tkmq")).toBe(false);
  });
});

describe("parseCardano", () => {
  it("reads addresses and invoices on cardano, and nothing else", () => {
    expect(parseCardano(`cardano ${ADDR}`)).toEqual({ kind: "cardano_address", address: ADDR });
    expect(parseCardano(`my cardano address is ${ADDR}`)).toEqual({ kind: "cardano_address", address: ADDR });
    expect(parseCardano(ADDR)).toEqual({ kind: "cardano_address", address: ADDR });
    expect(parseCardano("invoice @sam $20 for logo design on cardano")).toEqual({
      kind: "cardano_invoice",
      who: "@sam",
      quantity: "20",
      memo: "logo design",
    });
    expect(parseCardano("bill 5 on Cardano")).toEqual({ kind: "cardano_invoice", who: null, quantity: "5", memo: null });
    expect(parseCardano("invoice @sam $20 for logo")).toBeNull();
    expect(parseCardano("send @sam $5 on solana")).toBeNull();
  });
});

describe("Cardano invoices by text", () => {
  it("asks for an address first, then creates an open invoice paying it and texts a member payer", async () => {
    expect(await say(ALEX, "invoice @sam $20 for logo on cardano")).toContain("text CARDANO and your preprod wallet address");
    expect(created).toHaveLength(0);

    expect(await say(ALEX, `cardano ${ADDR}`)).toContain("Saved: Cardano invoices pay addr_test1vqqq…tkmq");
    const alex = await findUserByPhone(db, ALEX);
    expect(await getCardanoAddress(deps, alex?.id ?? "")).toBe(ADDR);

    const reply = await say(ALEX, "invoice @sam $20 for logo on cardano");
    expect(created).toEqual([
      { beneficiary: ADDR, quantity: "20", memo: "logo", expiresInMinutes: 10_080, externalRef: expect.stringMatching(/^ci_/) },
    ]);
    expect(created[0]).not.toHaveProperty("payer");
    expect(reply).toBe(
      `Cardano invoice for 20 test INVOICE (logo) is ready. I texted Sam the link. ${PAY_URL} Any Cardano wallet on preprod can pay it, and I'll text you when it settles.`,
    );
    expect(sms.last(SAM)).toBe(`Alex sent you a Cardano invoice for 20 test INVOICE (logo). Pay with Lace or Eternl on preprod: ${PAY_URL}`);

    const [row] = await db.select().from(cardanoInvoices);
    expect(row).toMatchObject({ state: "verified", url: PAY_URL, quantity: 20, memo: "logo", beneficiary: ADDR });
  });

  it("gives the link to share when the payer isn't on Dial, and texts no stranger", async () => {
    await say(ALEX, `cardano ${OTHER}`);
    const reply = await say(ALEX, "invoice +1 555 000 0099 25 on cardano");
    expect(reply).toContain(`Send +1 555 000 0099 this link: ${PAY_URL}`);
    expect(sms.to("+15550000099")).toEqual([]);
  });

  it("refuses bad addresses and amounts, and says so when Cardano is off or the runner fails", async () => {
    expect(await say(ALEX, "cardano addr_test1nope")).toContain("isn't a Cardano preprod address");
    await say(ALEX, `cardano ${ADDR}`);
    expect(await say(ALEX, "invoice @sam 2.5 on cardano")).toContain("whole test tokens");
    expect(await say(ALEX, "invoice @alex 5 on cardano")).toContain("can't invoice yourself");

    deps = { ...deps, cardano: fakeInvoicer(true) };
    expect(await say(ALEX, "invoice @sam 5 on cardano")).toContain("couldn't create that Cardano invoice");
    const [row] = await db.select().from(cardanoInvoices);
    expect(row?.state).toBe("failed");

    deps = { ...deps, cardano: undefined };
    expect(await say(ALEX, "invoice @sam 6 on cardano")).toContain("aren't switched on yet");
  });
});

describe("runner webhook events", () => {
  const event = (externalRef: string, state: InvoiceStateChanged["state"]): InvoiceStateChanged => ({
    event: "invoice.state_changed",
    instanceId: "0123456789abcdef0123456789abcdef",
    externalRef,
    state,
    quantity: "20",
    assetName: "INVOICE",
    txHash: "ab".repeat(32),
    explorer: `https://preprod.cardanoscan.io/transaction/${"ab".repeat(32)}`,
    url: PAY_URL,
    occurredAt: "2026-10-09T12:05:00Z",
  });

  it("texts the member once when their invoice settles, and ignores repeats and unknown invoices", async () => {
    await say(ALEX, `cardano ${ADDR}`);
    await say(ALEX, "invoice @sam $20 for logo on cardano");
    const ref = created[0]?.externalRef ?? "";
    const before = sms.to(ALEX).length;

    expect(await applyCardanoEvent(deps, event(ref, "funded_confirmed"))).toBe(true);
    expect(sms.to(ALEX).length).toBe(before);
    expect(await applyCardanoEvent(deps, event(ref, "completed_confirmed"))).toBe(true);
    expect(await applyCardanoEvent(deps, event(ref, "completed_confirmed"))).toBe(true);
    expect(sms.to(ALEX).slice(before)).toEqual([
      `Sam paid your Cardano invoice for 20 test INVOICE (logo). It's in your wallet. Receipt: https://preprod.cardanoscan.io/transaction/${"ab".repeat(32)}`,
    ]);
    const [row] = await db.select().from(cardanoInvoices);
    expect(row).toMatchObject({ state: "completed_confirmed", txHash: "ab".repeat(32) });

    expect(await applyCardanoEvent(deps, event("ci_unknown", "completed_confirmed"))).toBe(false);
  });

  it("verifies the runner's signature and refuses tampered or stale bodies", async () => {
    const secret = "s".repeat(40);
    const body = JSON.stringify(event("ci_x", "completed_confirmed"));
    const ts = "1791633900";
    const sig = await signWebhook(secret, ts, body);
    const nowSeconds = 1791633900;
    await expect(verifyWebhook({ secret, rawBody: body, timestamp: ts, signature: sig, nowSeconds })).resolves.toMatchObject({ externalRef: "ci_x" });
    await expect(verifyWebhook({ secret, rawBody: `${body} `, timestamp: ts, signature: sig, nowSeconds })).rejects.toThrow("does not match");
    await expect(verifyWebhook({ secret, rawBody: body, timestamp: ts, signature: sig, nowSeconds: nowSeconds + 600 })).rejects.toThrow("replay window");
    await expect(verifyWebhook({ secret, rawBody: body, timestamp: null, signature: sig, nowSeconds })).rejects.toThrow("x-spawn-timestamp");
  });
});

describe("the vendored SPAWN SDK", () => {
  it("signs an invoice from our terms that the runner's own envelope check accepts", async () => {
    const signer = await generateSigner();
    let sent: unknown;
    const fakeRunner = async (_url: string, init?: RequestInit) => {
      sent = JSON.parse(init?.body as string);
      return Response.json({ instanceId: "0".repeat(32), invoiceId: "x", state: "verified", links: { url: PAY_URL, json: "", qr: "", og: "" } }, { status: 201 });
    };
    const result = await createPartnerInvoice(
      { baseUrl: "https://dialup.cash", signer, fetch: fakeRunner },
      { beneficiary: ADDR, quantity: "20", memo: "logo", expiresInMinutes: 10_080, externalRef: "ci_AbC-123_x" },
    );
    expect(result.created).toBe(true);
    const envelope = (sent as { signedEnvelope: unknown }).signedEnvelope;
    const verified = await verifyEnvelope(envelope, { fixtureAssets: true });
    expect(verified.issuerPublicHex).toBe(signer.publicHex);
    expect(verified.payload).toMatchObject({
      beneficiary: ADDR,
      amount: { quantity: "20" },
      invoice: { id: "ci_AbC-123_x" },
      memo: "logo",
      program: { id: "dial.cardano.invoice-open/v1" },
    });
    expect(verified.payload.payer).toBeUndefined();
  });
});
