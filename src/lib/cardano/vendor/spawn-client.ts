/**
 * SPAWN runner client (Cardano invoices, https://dialup.cash).
 *
 * VENDORED. Do not edit here: copy the file from Dial-WTF/cardano-invoicing and update the sha below.
 * Source: stand-in written to the partner contract while the runner's own SDK (sdk/spawn-client.ts) is
 * being built. Replace with the upstream file once it merges.
 * Upstream commit: (pending)
 * Contract: partner API v1. The partner keeps its own Ed25519 issuer key and signs each invoice's terms;
 * the runner accepts a signed envelope from an allowlisted issuer key (POST /v1/partner/invoices) and
 * reports state changes by an invoice.state_changed webhook with a v1 HMAC signature.
 * In this stand-in only the webhook half is real: drafting and signing the envelope is the upstream SDK's,
 * so createPartnerInvoice throws until the upstream file replaces this one.
 *
 * Zero dependencies, fetch and WebCrypto only, so it runs in Workers.
 */

export type InvoiceState =
  | "verified"
  | "prepared"
  | "funding_submitted"
  | "funded_confirmed"
  | "execution_pending"
  | "execution_submitted"
  | "completed_confirmed"
  | "cancelled_confirmed"
  | "expired_unfunded"
  | "conflicted";

/** The partner's issuer key: a 32-byte Ed25519 seed, hex. */
export type Signer = { seedHex: string };

export type CreatePartnerInvoice = {
  /** bech32 address that gets paid (addr_test1… on preprod). */
  beneficiary: string;
  /** Whole units of the invoice asset, "1".."9999999". */
  quantity: string;
  memo?: string;
  /** 10..43200; the runner defaults to 10080 (7 days). */
  expiresInMinutes?: number;
  /** bech32 payer. Omit for an open invoice any wallet can pay. */
  payer?: string;
  /** The partner's own id (≤64 chars). The same ref and terms return the same invoice. */
  externalRef: string;
};

export type PartnerInvoice = {
  instanceId: string;
  invoiceId: string;
  state: InvoiceState;
  links: { url: string; json: string; qr: string; og: string };
};

export type InvoiceStateChanged = {
  event: "invoice.state_changed";
  instanceId: string;
  externalRef: string;
  state: InvoiceState;
  quantity: string;
  assetName: string;
  txHash?: string;
  explorer?: string;
  url: string;
  occurredAt: string;
};

/** Sent once per window when a partner passes 80% of its per-minute or per-hour limit. */
export type PartnerUsageWarning = {
  event: "partner.usage_warning";
  partner: string;
  limit: "minute" | "hour";
  used: number;
  max: number;
  windowStart: string;
  occurredAt: string;
};

export type WebhookEvent = InvoiceStateChanged | PartnerUsageWarning;

export class SpawnError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = "SpawnError";
  }
}

type ClientOptions = { baseUrl: string; signer: Signer; fetch?: typeof fetch };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

async function errorFrom(res: Response): Promise<SpawnError> {
  const body: unknown = await res.json().catch(() => null);
  const err = isRecord(body) && isRecord(body.error) ? body.error : {};
  return new SpawnError(
    res.status,
    typeof err.code === "string" ? err.code : "http_error",
    typeof err.message === "string" ? err.message : `SPAWN runner answered ${res.status}`,
    typeof err.retryable === "boolean" ? err.retryable : res.status >= 500 || res.status === 429,
  );
}

/** Drafts, signs and submits a partner invoice; the same externalRef and terms return the same invoice. */
export async function createPartnerInvoice(_opts: ClientOptions, _body: CreatePartnerInvoice): Promise<PartnerInvoice> {
  throw new SpawnError(501, "not_vendored", "the SPAWN SDK is not vendored yet; this is the stand-in", false);
}

/** The public invoice JSON (/pay/{id}.json). Stored state only; the runner never calls the chain for it. */
export async function getInvoice(baseUrl: string, instanceId: string, f: typeof fetch = fetch): Promise<unknown> {
  const res = await f(new URL(`/pay/${encodeURIComponent(instanceId)}.json`, baseUrl));
  if (!res.ok) throw await errorFrom(res);
  return res.json();
}

const enc = new TextEncoder();

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** The `x-spawn-signature` value for a body: `v1=<hex HMAC-SHA256(secret, timestamp + "." + rawBody)>`. */
export async function signWebhook(secret: string, timestamp: string, rawBody: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return `v1=${toHex(await crypto.subtle.sign("HMAC", key, enc.encode(`${timestamp}.${rawBody}`)))}`;
}

/**
 * Checks a webhook's signature and age and returns the event. Throws SpawnError("bad_signature" or
 * "stale_webhook") otherwise. `now` is in milliseconds.
 */
export async function verifyWebhook(args: {
  secret: string;
  rawBody: string;
  timestamp: string | null;
  signature: string | null;
  toleranceSeconds?: number;
  now?: number;
}): Promise<WebhookEvent> {
  const { secret, rawBody, timestamp, signature } = args;
  if (!timestamp || !signature || !/^\d{1,12}$/.test(timestamp)) throw new SpawnError(401, "bad_signature", "missing signature", false);
  const age = Math.abs((args.now ?? Date.now()) / 1000 - Number(timestamp));
  if (age > (args.toleranceSeconds ?? 300)) throw new SpawnError(401, "stale_webhook", "webhook timestamp outside the window", false);
  const want = await signWebhook(secret, timestamp, rawBody);
  if (!signature.split(",").some((s) => sameText(s.trim(), want))) throw new SpawnError(401, "bad_signature", "signature does not match", false);
  const event: unknown = JSON.parse(rawBody);
  if (!isRecord(event)) throw new SpawnError(400, "bad_event", "not an event", false);
  if (event.event === "partner.usage_warning" && typeof event.partner === "string") return event as PartnerUsageWarning;
  if (event.event === "invoice.state_changed" && typeof event.externalRef === "string" && typeof event.state === "string") {
    return event as InvoiceStateChanged;
  }
  throw new SpawnError(400, "bad_event", "unknown event", false);
}
