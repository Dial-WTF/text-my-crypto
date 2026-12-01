/**
 * spawn-client: the shared SPAWN invoice library.
 *
 *   SDK version:              2.1.0
 *   Runner contract version:  spawn-partner/2
 *   Envelope profile:         dial-spore-m2/0
 *   Source:                   Dial-WTF/cardano-invoicing, runner/sdk/spawn-client.ts
 *
 * One file, no dependencies, no Node APIs. Ed25519 and HMAC use WebCrypto;
 * SHA-256, BLAKE2b-224 and bech32 are implemented here so digests stay
 * synchronous. Runs in Cloudflare Workers, Node 22+, Deno, Bun and browsers.
 *
 * The runner (dialup.cash) drafts, signs and verifies invoices with this same
 * file, so a partner that keeps its own issuer key produces byte-identical
 * envelopes.
 *
 * Vendoring: copy this file unchanged and record the Dial-WTF/cardano-invoicing
 * commit sha you copied it from next to it. To upgrade, copy it again from a
 * newer commit and update the sha.
 */

export const SPAWN_SDK_VERSION = "2.1.0";
export const SPAWN_CONTRACT_VERSION = "spawn-partner/2";
export const PROFILE = "dial-spore-m2/0";

// ---------------------------------------------------------------------------
// Bytes
// ---------------------------------------------------------------------------

const enc = new TextEncoder();
export const utf8 = (s: string): Uint8Array => enc.encode(s);

export function bytesToHex(b: Uint8Array): string {
  let s = "";
  for (const x of b) s += x.toString(16).padStart(2, "0");
  return s;
}

export function hexToBytes(hex: string): Uint8Array {
  if (!/^(?:[0-9a-f]{2})*$/.test(hex)) throw new Error("expected lowercase hex");
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export const isHex = (s: unknown, bytes?: number): s is string => typeof s === "string" && /^(?:[0-9a-f]{2})*$/.test(s) && (bytes === undefined || s.length === bytes * 2);

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** Copy into a fresh ArrayBuffer-backed view, as WebCrypto's types expect. */
const buf = (b: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(b);

// ---------------------------------------------------------------------------
// SHA-256 (FIPS 180-4)
// ---------------------------------------------------------------------------

const K256 = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256(data: Uint8Array): Uint8Array {
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const padLen = (((data.length + 9 + 63) >> 6) << 6);
  const m = new Uint8Array(padLen);
  m.set(data);
  m[data.length] = 0x80;
  const bits = data.length * 8;
  const dv = new DataView(m.buffer);
  dv.setUint32(padLen - 8, Math.floor(bits / 0x100000000));
  dv.setUint32(padLen - 4, bits >>> 0);
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < padLen; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15]!;
      const b = w[i - 2]!;
      const s0 = rotr(a, 7) ^ rotr(a, 18) ^ (a >>> 3);
      const s1 = rotr(b, 17) ^ rotr(b, 19) ^ (b >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = [h[0]!, h[1]!, h[2]!, h[3]!, h[4]!, h[5]!, h[6]!, h[7]!];
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K256[i]! + w[i]!) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0]! + a) >>> 0;
    h[1] = (h[1]! + b) >>> 0;
    h[2] = (h[2]! + c) >>> 0;
    h[3] = (h[3]! + d) >>> 0;
    h[4] = (h[4]! + e) >>> 0;
    h[5] = (h[5]! + f) >>> 0;
    h[6] = (h[6]! + g) >>> 0;
    h[7] = (h[7]! + hh) >>> 0;
  }
  const out = new Uint8Array(32);
  const odv = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) odv.setUint32(i * 4, h[i]!);
  return out;
}

export const sha256Hex = (data: Uint8Array): string => bytesToHex(sha256(data));

// ---------------------------------------------------------------------------
// BLAKE2b (RFC 7693), used for Cardano key and script hashes (28 bytes)
// ---------------------------------------------------------------------------

const B2_IV = [0x6a09e667f3bcc908n, 0xbb67ae8584caa73bn, 0x3c6ef372fe94f82bn, 0xa54ff53a5f1d36f1n, 0x510e527fade682d1n, 0x9b05688c2b3e6c1fn, 0x1f83d9abfb41bd6bn, 0x5be0cd19137e2179n];
const B2_SIGMA = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
  [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4],
  [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
  [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13],
  [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
  [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11],
  [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
  [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5],
  [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
];
const M64 = (1n << 64n) - 1n;
const rotr64 = (x: bigint, n: bigint) => ((x >> n) | (x << (64n - n))) & M64;

export function blake2b(data: Uint8Array, outLen: number): Uint8Array {
  const h = B2_IV.slice();
  h[0] = h[0]! ^ 0x01010000n ^ BigInt(outLen);
  const compress = (block: Uint8Array, t: bigint, last: boolean) => {
    const v = [...h, ...B2_IV];
    v[12] = v[12]! ^ (t & M64);
    v[13] = v[13]! ^ (t >> 64n);
    if (last) v[14] = v[14]! ^ M64;
    const m: bigint[] = [];
    const dv = new DataView(block.buffer, block.byteOffset, 128);
    for (let i = 0; i < 16; i++) m.push(dv.getBigUint64(i * 8, true));
    const G = (a: number, b: number, c: number, d: number, x: bigint, y: bigint) => {
      v[a] = (v[a]! + v[b]! + x) & M64;
      v[d] = rotr64(v[d]! ^ v[a]!, 32n);
      v[c] = (v[c]! + v[d]!) & M64;
      v[b] = rotr64(v[b]! ^ v[c]!, 24n);
      v[a] = (v[a]! + v[b]! + y) & M64;
      v[d] = rotr64(v[d]! ^ v[a]!, 16n);
      v[c] = (v[c]! + v[d]!) & M64;
      v[b] = rotr64(v[b]! ^ v[c]!, 63n);
    };
    for (let r = 0; r < 12; r++) {
      const s = B2_SIGMA[r % 10]!;
      G(0, 4, 8, 12, m[s[0]!]!, m[s[1]!]!);
      G(1, 5, 9, 13, m[s[2]!]!, m[s[3]!]!);
      G(2, 6, 10, 14, m[s[4]!]!, m[s[5]!]!);
      G(3, 7, 11, 15, m[s[6]!]!, m[s[7]!]!);
      G(0, 5, 10, 15, m[s[8]!]!, m[s[9]!]!);
      G(1, 6, 11, 12, m[s[10]!]!, m[s[11]!]!);
      G(2, 7, 8, 13, m[s[12]!]!, m[s[13]!]!);
      G(3, 4, 9, 14, m[s[14]!]!, m[s[15]!]!);
    }
    for (let i = 0; i < 8; i++) h[i] = h[i]! ^ v[i]! ^ v[i + 8]!;
  };
  let t = 0n;
  let off = 0;
  while (data.length - off > 128) {
    t += 128n;
    compress(data.slice(off, off + 128), t, false);
    off += 128;
  }
  const last = new Uint8Array(128);
  last.set(data.subarray(off));
  t += BigInt(data.length - off);
  compress(last, t, true);
  const out = new Uint8Array(64);
  const odv = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) odv.setBigUint64(i * 8, h[i]!, true);
  return out.slice(0, outLen);
}

/** Cardano key hash: blake2b-224 of a 32-byte Ed25519 public key. */
export function keyHashOf(publicHex: string): string {
  if (!isHex(publicHex, 32)) throw new Error("public key must be 32 bytes of lowercase hex");
  return bytesToHex(blake2b(hexToBytes(publicHex), 28));
}

// ---------------------------------------------------------------------------
// bech32 and Shelley key addresses
// ---------------------------------------------------------------------------

const B32 = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const B32_GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];

function b32Polymod(values: number[]): number {
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk ^= B32_GEN[i]!;
  }
  return chk >>> 0;
}

const hrpExpand = (hrp: string) => [...[...hrp].map((c) => c.charCodeAt(0) >> 5), 0, ...[...hrp].map((c) => c.charCodeAt(0) & 31)];

function convertBits(data: number[], from: number, to: number, pad: boolean): number[] | undefined {
  let acc = 0;
  let bits = 0;
  const out: number[] = [];
  const maxv = (1 << to) - 1;
  for (const v of data) {
    acc = (acc << from) | v;
    bits += from;
    while (bits >= to) {
      bits -= to;
      out.push((acc >> bits) & maxv);
    }
  }
  if (pad) {
    if (bits > 0) out.push((acc << (to - bits)) & maxv);
  } else if (bits >= from || ((acc << (to - bits)) & maxv) !== 0) {
    return undefined;
  }
  return out;
}

export function bech32Decode(s: string): { hrp: string; bytes: Uint8Array } | undefined {
  if (s !== s.toLowerCase()) return undefined;
  const pos = s.lastIndexOf("1");
  if (pos < 1 || pos + 7 > s.length) return undefined;
  const hrp = s.slice(0, pos);
  const data: number[] = [];
  for (const c of s.slice(pos + 1)) {
    const d = B32.indexOf(c);
    if (d < 0) return undefined;
    data.push(d);
  }
  if (b32Polymod([...hrpExpand(hrp), ...data]) !== 1) return undefined;
  const bytes = convertBits(data.slice(0, -6), 5, 8, false);
  return bytes ? { hrp, bytes: new Uint8Array(bytes) } : undefined;
}

export function bech32Encode(hrp: string, bytes: Uint8Array): string {
  const data = convertBits([...bytes], 8, 5, true)!;
  const pm = b32Polymod([...hrpExpand(hrp), ...data, 0, 0, 0, 0, 0, 0]) ^ 1;
  const chk = [0, 1, 2, 3, 4, 5].map((i) => (pm >> (5 * (5 - i))) & 31);
  return hrp + "1" + [...data, ...chk].map((d) => B32[d]).join("");
}

/**
 * Payment key hash of a Preprod/Preview key address (base address with a key
 * stake credential, or enterprise). Script, pointer and mainnet addresses are
 * rejected. Returns undefined when the address is not one of those.
 */
export function paymentKeyHashOf(address: string): string | undefined {
  const d = bech32Decode(address);
  if (!d || d.hrp !== "addr_test" || d.bytes.length < 29) return undefined;
  const header = d.bytes[0]!;
  const type = header >> 4;
  if ((header & 0x0f) !== 0) return undefined;
  if (!((type === 0 && d.bytes.length === 57) || (type === 6 && d.bytes.length === 29))) return undefined;
  return bytesToHex(d.bytes.subarray(1, 29));
}

/** Preprod/Preview enterprise address for a payment key hash. */
export function enterpriseAddressOf(keyHash: string): string {
  if (!isHex(keyHash, 28)) throw new Error("key hash must be 28 bytes of lowercase hex");
  return bech32Encode("addr_test", concatBytes(new Uint8Array([0x60]), hexToBytes(keyHash)));
}

// ---------------------------------------------------------------------------
// Canonical JSON and envelope digests
// ---------------------------------------------------------------------------

/**
 * Canonical JSON for signing and digests. A strict subset of RFC 8785 (JCS):
 * keys sorted by UTF-16 code unit, no whitespace, strings escaped by
 * JSON.stringify. Only strings, booleans, safe integers, arrays and plain
 * objects. `undefined` is rejected, never dropped.
 */
export function canonicalize(value: unknown, path = "$"): string {
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) throw new Error(`${path}: only safe integers are allowed`);
    return String(value);
  }
  if (Array.isArray(value)) return `[${value.map((v, i) => canonicalize(v, `${path}[${i}]`)).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const proto: unknown = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) throw new Error(`${path}: only plain objects are allowed`);
    const entries = Object.entries(value as Record<string, unknown>);
    for (const [k, v] of entries) if (v === undefined) throw new Error(`${path}.${k}: undefined is not allowed`);
    entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalize(v, `${path}.${k}`)}`).join(",")}}`;
  }
  throw new Error(`${path}: unsupported value ${value === null ? "null" : typeof value}`);
}

export type ProgramId = "dial.cardano.invoice/v1" | "dial.cardano.invoice-milestone/v1" | "dial.cardano.invoice-open/v1";
export type ConditionType = "none" | "milestone_approval";

export interface InvoicePayload {
  profile: typeof PROFILE;
  kind: "invoice";
  network: string;
  issuer: { publicKey: string };
  invoice: { id: string; revision: string; nonce: string };
  /** Absent only for the open program, where anyone may pay. */
  payer?: string;
  beneficiary: string;
  /** ADA: policyId "" and assetNameHex "", quantity in lovelace, depositLovelace "0". Token: quantity of the token plus depositLovelace beside it. */
  amount: { policyId: string; assetNameHex: string; quantity: string; depositLovelace: string };
  expiresAtMs: string;
  program: { id: ProgramId; artifactDigest: string; admin: string };
  condition: { type: "none" } | { type: "milestone_approval"; approver: string };
  destination?: string;
  memo?: string;
}

export interface SignedEnvelope {
  payload: InvoicePayload;
  signatures: [{ alg: "ed25519"; publicKey: string; signature: string }];
}

/** utf8("dial-spore-m2/0\n") || canonical(payload): the bytes the issuer signs. */
export const signingBytes = (p: InvoicePayload): Uint8Array => concatBytes(utf8(`${p.profile}\n`), utf8(canonicalize(p)));
/** sha256(signingBytes): the on-chain invoice_id. */
export const payloadDigest = (p: InvoicePayload): string => sha256Hex(signingBytes(p));
export const envelopeDigest = (e: unknown): string => sha256Hex(utf8(canonicalize(e)));

/** Runner instance id: sha256("dial-spawn-instance/0|issuer|invoiceId|revision")[0..16]. */
export function instanceIdFor(issuerId: string, invoiceId: string, revision: string): string {
  return sha256Hex(utf8(`dial-spawn-instance/0|${issuerId}|${invoiceId}|${revision}`)).slice(0, 32);
}

/**
 * Digest of the terms a partner retry must repeat: the payload without the
 * nonce and the absolute expiry (both change on every draft). Same issuer,
 * externalRef and termsDigest is the same invoice.
 */
export function termsDigest(p: InvoicePayload): string {
  const { expiresAtMs: _e, invoice, ...rest } = p;
  return sha256Hex(utf8(canonicalize({ ...rest, invoice: { id: invoice.id, revision: invoice.revision } })));
}

// ---------------------------------------------------------------------------
// Programs and test assets (pinned; the runner's tests check these against its artifacts)
// ---------------------------------------------------------------------------

export interface ProgramPin {
  id: ProgramId;
  artifactDigest: string;
  condition: ConditionType;
  /** "parameter": only the named payer can pay. "datum": anyone can pay (open invoice). */
  payerBinding: "parameter" | "datum";
}

export const PROGRAMS: readonly ProgramPin[] = [
  { id: "dial.cardano.invoice/v1", artifactDigest: "a9b19f36440ebfe07a259a538a7303133dff03863cf81e21ee54a7dbfa9e7e91", condition: "none", payerBinding: "parameter" },
  { id: "dial.cardano.invoice-milestone/v1", artifactDigest: "af1ee829143125b898c324574dfb7037e1c7ca13355d5fd37c1ee03196b1cb3d", condition: "milestone_approval", payerBinding: "parameter" },
  { id: "dial.cardano.invoice-open/v1", artifactDigest: "858ff5bb1c7c474dac3aaed91afbead6b529a44e2c355a67ed5b1cdf7bb255ed", condition: "none", payerBinding: "datum" },
];

export const programPin = (id: string): ProgramPin | undefined => PROGRAMS.find((p) => p.id === id);

const INVOICE_ASSET_NAME_HEX = bytesToHex(utf8("INVOICE"));
/** Native script hash: blake2b-224(0x00 || script CBOR). */
const nativeScriptHash = (cborHex: string) => bytesToHex(blake2b(hexToBytes("00" + cborHex), 28));

/** Open-invoice test token: "INVOICE" under the empty all-of native script (anyone can mint). Preprod fixture. */
export const OPEN_FIXTURE_UNIT = nativeScriptHash("820180") + INVOICE_ASSET_NAME_HEX;

/** The payer's one-signature test token (policy = sig script of the payer key) + "INVOICE". Preprod fixture. */
export function fixtureUnitForPayer(payer: string): string | undefined {
  const vkh = paymentKeyHashOf(payer);
  return vkh ? nativeScriptHash("8200581c" + vkh) + INVOICE_ASSET_NAME_HEX : undefined;
}

// ---------------------------------------------------------------------------
// Payment asset
// ---------------------------------------------------------------------------

/** `asset` for ADA (quantity in lovelace). */
export const LOVELACE = "lovelace";
/** `asset` for this invoice's Preprod INVOICE test token (the payer's, or the open fixture). */
export const FIXTURE_ASSET = "fixture";
/** Smallest ADA invoice, in lovelace (min-UTxO for the funding and payment outputs). */
export const MIN_ADA_INVOICE_LOVELACE = 2_000_000n;
/** Largest ADA invoice drafts accept, in lovelace (1 billion ADA). */
export const MAX_ADA_INVOICE_LOVELACE = 1_000_000_000_000_000n;
/** Lovelace locked beside a token payment. */
export const TOKEN_DEPOSIT_LOVELACE = "2000000";
const TOKEN_UNIT_RE = /^[0-9a-f]{56}(?:[0-9a-f]{2}){0,32}$/;

/** The signed `amount` for a payment, with the same rules as the runner. */
export function paymentAmount(asset: string, quantity: string, payer: string | undefined): InvoicePayload["amount"] {
  if (asset === LOVELACE) {
    if (!/^[1-9][0-9]*$/.test(quantity)) bad("bad_request", "an ADA amount is a whole number of lovelace");
    const q = BigInt(quantity);
    if (q < MIN_ADA_INVOICE_LOVELACE) bad("bad_request", `an ADA invoice must be at least ${MIN_ADA_INVOICE_LOVELACE} lovelace (2 ADA)`);
    if (q > MAX_ADA_INVOICE_LOVELACE) bad("bad_request", "an ADA invoice must be at most 1 billion ADA");
    return { policyId: "", assetNameHex: "", quantity, depositLovelace: "0" };
  }
  if (!/^[1-9][0-9]{0,18}$/.test(quantity) || BigInt(quantity) > 2n ** 63n - 1n) bad("bad_request", "a token amount must be a whole number of at least 1");
  let unit: string;
  if (asset === FIXTURE_ASSET) {
    unit = payer === undefined ? OPEN_FIXTURE_UNIT : (fixtureUnitForPayer(payer) ?? bad("bad_request", "payer must be a Preprod key address (addr_test1…)"));
  } else {
    if (!TOKEN_UNIT_RE.test(asset)) bad("bad_request", 'asset must be "lovelace", "fixture" or a token unit (policy id + asset name hex)');
    unit = asset;
  }
  return { policyId: unit.slice(0, 56), assetNameHex: unit.slice(56), quantity, depositLovelace: TOKEN_DEPOSIT_LOVELACE };
}

// ---------------------------------------------------------------------------
// Drafting
// ---------------------------------------------------------------------------

/** Thrown for invalid invoice terms or envelopes. `code` matches the runner's error codes. */
export class SpawnEnvelopeError extends Error {
  readonly code: "bad_request" | "invalid_envelope" | "invalid_signature" | "unsupported" | "network_mismatch" | "condition_not_met";
  constructor(code: SpawnEnvelopeError["code"], message: string) {
    super(message);
    this.name = "SpawnEnvelopeError";
    this.code = code;
  }
}

const bad = (code: SpawnEnvelopeError["code"], message: string): never => {
  throw new SpawnEnvelopeError(code, message);
};

export const INVOICE_ID_RE = /^[A-Za-z0-9._:-]{1,64}$/;
const PRINTABLE_MEMO = (m: string) => m.length <= 140 && !/[\u0000-\u001f\u007f]/.test(m);

export interface DraftInvoiceInput {
  /** The signer's public key (hex). It need not control the beneficiary address. */
  issuerPublicHex: string;
  /** bech32 key address that gets paid. */
  beneficiary: string;
  /** bech32 key address that must pay. Omit or "" for an open invoice. */
  payer?: string;
  /** 1-64 of [A-Za-z0-9._:-]. Partners use their externalRef. */
  invoiceId: string;
  /** "lovelace" (ADA), "fixture" (default: the Preprod INVOICE test token) or a token unit (policy id + asset name hex). */
  asset?: string;
  /** Lovelace for ADA (at least 2000000), otherwise whole tokens. */
  quantity: string;
  /** Absolute expiry (unix ms). */
  expiresAtMs: number;
  memo?: string;
  /** Default none. Milestone invoices need a payer and the approver's key hash. */
  condition?: { type: "none" } | { type: "milestone_approval"; approver: string };
  /** 16 random bytes hex; generated when omitted. */
  nonceHex?: string;
  /** Default "cardano:preprod". */
  network?: string;
}

/**
 * Draft an m2 invoice payload with the same pinned program, test asset,
 * deposit and rescue admin (the issuer's own key) the runner uses.
 */
export function draftInvoicePayload(t: DraftInvoiceInput): InvoicePayload {
  if (!isHex(t.issuerPublicHex, 32)) bad("bad_request", "issuer public key must be 32 bytes of lowercase hex");
  if (!INVOICE_ID_RE.test(t.invoiceId)) bad("bad_request", "invoiceId (externalRef) must be 1-64 letters, digits or . _ : -");
  if (!Number.isSafeInteger(t.expiresAtMs) || t.expiresAtMs <= 0) bad("bad_request", "expiresAtMs must be a unix time in ms");
  const memo = t.memo?.trim() || undefined;
  if (memo !== undefined && !PRINTABLE_MEMO(memo)) bad("bad_request", "memo must be at most 140 printable characters");
  const beneficiaryVkh = paymentKeyHashOf(t.beneficiary.trim()) ?? bad("bad_request", "beneficiary must be a Preprod key address (addr_test1…)");
  const payer = t.payer?.trim() || undefined;
  const condition = t.condition ?? { type: "none" };
  const open = payer === undefined;
  if (open && condition.type === "milestone_approval") bad("bad_request", "milestone invoices need a named payer");
  if (condition.type === "milestone_approval" && !isHex(condition.approver, 28)) bad("bad_request", "milestone approver must be a 28-byte key hash (hex)");
  if (!open) {
    const payerVkh = paymentKeyHashOf(payer) ?? bad("bad_request", "payer must be a Preprod key address (addr_test1…)");
    if (payerVkh === beneficiaryVkh) bad("bad_request", "the payer must be a different wallet from the one receiving the payment");
  }
  const amount = paymentAmount(t.asset ?? FIXTURE_ASSET, t.quantity, payer);
  const programId: ProgramId = open ? "dial.cardano.invoice-open/v1" : condition.type === "milestone_approval" ? "dial.cardano.invoice-milestone/v1" : "dial.cardano.invoice/v1";
  const program = programPin(programId)!;
  const nonce = t.nonceHex ?? bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
  if (!isHex(nonce, 16)) bad("bad_request", "nonceHex must be 16 bytes of lowercase hex");
  return {
    profile: PROFILE,
    kind: "invoice",
    network: t.network ?? "cardano:preprod",
    issuer: { publicKey: t.issuerPublicHex },
    invoice: { id: t.invoiceId, revision: "1", nonce },
    ...(open ? {} : { payer }),
    beneficiary: t.beneficiary.trim(),
    amount,
    expiresAtMs: String(t.expiresAtMs),
    program: { id: program.id, artifactDigest: program.artifactDigest, admin: keyHashOf(t.issuerPublicHex) },
    condition: condition.type === "milestone_approval" ? { type: "milestone_approval", approver: condition.approver } : { type: "none" },
    ...(memo ? { memo } : {}),
  };
}

// ---------------------------------------------------------------------------
// Ed25519 signers (WebCrypto)
// ---------------------------------------------------------------------------

export interface Signer {
  publicHex: string;
  /** blake2b-224 of the public key: the issuer's Cardano key hash. */
  keyHash: string;
  /** Ed25519 signature (hex) over the message. */
  sign(message: Uint8Array): Promise<string>;
}

const ED25519 = { name: "Ed25519" } as const;
const PKCS8_ED25519_PREFIX = "302e020100300506032b657004220420";

function b64urlToBytes(s: string): Uint8Array {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  const bin = atob(b64);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** A signer from a 32-byte Ed25519 seed (hex): the same key type as a cardano-cli payment.skey. */
export async function signerFromSeed(seedHex: string): Promise<Signer> {
  if (!isHex(seedHex, 32)) throw new Error("seed must be 32 bytes of lowercase hex");
  const key = await crypto.subtle.importKey("pkcs8", buf(hexToBytes(PKCS8_ED25519_PREFIX + seedHex)), ED25519, true, ["sign"]);
  const jwk: unknown = await crypto.subtle.exportKey("jwk", key);
  const x = typeof jwk === "object" && jwk !== null && "x" in jwk ? (jwk as { x: unknown }).x : undefined;
  if (typeof x !== "string") throw new Error("this runtime did not return the Ed25519 public key");
  const publicHex = bytesToHex(b64urlToBytes(x));
  return {
    publicHex,
    keyHash: keyHashOf(publicHex),
    sign: async (message) => bytesToHex(new Uint8Array(await crypto.subtle.sign(ED25519, key, buf(message)))),
  };
}

/** A new random signer. Store `seedHex` as a secret; publish `publicHex` to the runner's partner allowlist. */
export async function generateSigner(): Promise<Signer & { seedHex: string }> {
  const seedHex = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
  return { ...(await signerFromSeed(seedHex)), seedHex };
}

export async function verifyEd25519(publicHex: string, message: Uint8Array, signatureHex: string): Promise<boolean> {
  if (!isHex(publicHex, 32) || !isHex(signatureHex, 64)) return false;
  try {
    const key = await crypto.subtle.importKey("raw", buf(hexToBytes(publicHex)), ED25519, false, ["verify"]);
    return await crypto.subtle.verify(ED25519, key, buf(hexToBytes(signatureHex)), buf(message));
  } catch {
    return false;
  }
}

export async function signEnvelope(payload: InvoicePayload, signer: Signer): Promise<SignedEnvelope> {
  if (payload.issuer.publicKey !== signer.publicHex) throw new Error("payload issuer does not match the signer");
  return { payload, signatures: [{ alg: "ed25519", publicKey: signer.publicHex, signature: await signer.sign(signingBytes(payload)) }] };
}

// ---------------------------------------------------------------------------
// Verification
// ---------------------------------------------------------------------------

export interface VerifyOptions {
  /** Default "cardano:preprod". */
  network?: string;
  /** Default Date.now(). */
  nowMs?: number;
  /** Default 5 minutes. */
  minLifetimeMs?: number;
  /** Default 30 days. */
  maxLifetimeMs?: number;
  /** Extra allowed assets (policyId + assetNameHex). */
  allowedAssets?: readonly string[];
  /** Accept the Preprod test tokens. Default true. */
  fixtureAssets?: boolean;
}

export interface VerifiedInvoice {
  envelope: SignedEnvelope;
  payload: InvoicePayload;
  payloadDigest: string;
  envelopeDigest: string;
  issuerPublicHex: string;
  issuerKeyHash: string;
  instanceId: string;
  termsDigest: string;
}

const PAYLOAD_KEYS = ["amount", "beneficiary", "condition", "destination", "memo", "expiresAtMs", "invoice", "issuer", "kind", "network", "payer", "profile", "program"];
const INT_RE = /^(0|[1-9][0-9]*)$/;

function obj(v: unknown, allowed: string[], required: string[], field: string): Record<string, unknown> {
  if (v === null || typeof v !== "object" || Array.isArray(v)) return bad("invalid_envelope", `${field} must be an object`);
  const r = v as Record<string, unknown>;
  for (const k of Object.keys(r)) if (!allowed.includes(k)) bad("invalid_envelope", `${field}.${k} is not a known field`);
  for (const k of required) if (r[k] === undefined) bad("invalid_envelope", `${field}.${k} is required`);
  return r;
}

function intStr(v: unknown, field: string, min: bigint, max: bigint): bigint {
  if (typeof v !== "string" || !INT_RE.test(v)) return bad("invalid_envelope", `${field} must be a non-negative decimal integer string`);
  const n = BigInt(v);
  if (n < min || n > max) bad("invalid_envelope", `${field} is out of range`);
  return n;
}

function hexF(v: unknown, field: string, bytes: number): string {
  return isHex(v, bytes) ? v : bad("invalid_envelope", `${field} must be ${bytes} bytes of lowercase hex`);
}

function keyAddr(v: unknown, field: string): string {
  if (typeof v !== "string") return bad("invalid_envelope", `${field} must be a string`);
  return paymentKeyHashOf(v) ?? bad("unsupported", `${field} must be a Preprod key address (no script, pointer or script-stake address)`);
}

/**
 * Verify an m2 envelope: structure, network, pinned program, asset, parties,
 * expiry window and the Ed25519 signature over the canonical payload. Throws
 * SpawnEnvelopeError. The runner runs this on partner envelopes.
 */
export async function verifyEnvelope(input: unknown, opts: VerifyOptions = {}): Promise<VerifiedInvoice> {
  const network = opts.network ?? "cardano:preprod";
  const now = opts.nowMs ?? Date.now();
  const env = obj(input, ["payload", "signatures"], ["payload", "signatures"], "envelope");
  const p = obj(env.payload, PAYLOAD_KEYS, PAYLOAD_KEYS.filter((k) => k !== "destination" && k !== "memo" && k !== "payer"), "payload");
  if (p.profile !== PROFILE) bad("unsupported", `profile must be ${PROFILE}`);
  if (p.kind !== "invoice") bad("unsupported", "kind must be invoice");
  if (p.network !== network) bad("network_mismatch", `envelope is for ${String(p.network)}, expected ${network}`);
  const issuer = obj(p.issuer, ["publicKey"], ["publicKey"], "payload.issuer");
  const issuerPublicHex = hexF(issuer.publicKey, "payload.issuer.publicKey", 32);
  const inv = obj(p.invoice, ["id", "revision", "nonce"], ["id", "revision", "nonce"], "payload.invoice");
  if (typeof inv.id !== "string" || !INVOICE_ID_RE.test(inv.id)) bad("invalid_envelope", "payload.invoice.id has an invalid format");
  intStr(inv.revision, "payload.invoice.revision", 1n, 1_000_000n);
  hexF(inv.nonce, "payload.invoice.nonce", 16);

  const prog = obj(p.program, ["id", "artifactDigest", "admin"], ["id", "artifactDigest", "admin"], "payload.program");
  const pin = programPin(String(prog.id)) ?? bad("unsupported", `program ${String(prog.id)} is not supported`);
  if (prog.artifactDigest !== pin.artifactDigest) bad("unsupported", "payload.program.artifactDigest does not match the pinned artifact");
  hexF(prog.admin, "payload.program.admin", 28);
  const open = pin.payerBinding === "datum";
  if (open && p.payer !== undefined) bad("invalid_envelope", "payload.payer must be absent for the open invoice program");
  if (!open && p.payer === undefined) bad("invalid_envelope", "payload.payer is required");
  const payerVkh = open ? undefined : keyAddr(p.payer, "payload.payer");
  const beneficiaryVkh = keyAddr(p.beneficiary, "payload.beneficiary");
  if (payerVkh !== undefined && payerVkh === beneficiaryVkh) bad("invalid_envelope", "payer and beneficiary must be different parties");

  const amt = obj(p.amount, ["policyId", "assetNameHex", "quantity", "depositLovelace"], ["policyId", "assetNameHex", "quantity", "depositLovelace"], "payload.amount");
  // ADA is the empty policy id with the empty asset name; then quantity is lovelace and no deposit is locked.
  const ada = amt.policyId === "" && amt.assetNameHex === "";
  const policyId = ada ? "" : hexF(amt.policyId, "payload.amount.policyId", 28);
  const assetNameHex = amt.assetNameHex;
  if (!isHex(assetNameHex) || assetNameHex.length > 64) bad("invalid_envelope", "payload.amount.assetNameHex must be 0..32 bytes hex");
  intStr(amt.quantity, "payload.amount.quantity", ada ? MIN_ADA_INVOICE_LOVELACE : 1n, 2n ** 63n - 1n);
  if (ada) intStr(amt.depositLovelace, "payload.amount.depositLovelace", 0n, 0n);
  else intStr(amt.depositLovelace, "payload.amount.depositLovelace", 1_000_000n, 100_000_000n);
  const exp = Number(intStr(p.expiresAtMs, "payload.expiresAtMs", 0n, 2n ** 53n - 1n));
  if (!ada) {
    const unit = policyId + String(assetNameHex);
    const fixture = (opts.fixtureAssets ?? true) && unit === (open ? OPEN_FIXTURE_UNIT : fixtureUnitForPayer(String(p.payer)));
    if (!fixture && !(opts.allowedAssets ?? []).includes(unit)) bad("unsupported", `asset ${policyId}.${String(assetNameHex)} is not allowed`);
  }

  const cond = obj(p.condition, ["type", "approver"], ["type"], "payload.condition");
  if (cond.type !== pin.condition) bad("unsupported", `program ${pin.id} enforces condition "${pin.condition}"`);
  if (cond.type === "milestone_approval") hexF(cond.approver, "payload.condition.approver", 28);
  else if (cond.approver !== undefined) bad("invalid_envelope", "payload.condition.approver only applies to milestone_approval");
  if (p.destination !== undefined && (typeof p.destination !== "string" || !/^addr_test1[0-9a-z]+$/.test(p.destination))) bad("invalid_envelope", "payload.destination has an invalid format");
  if (p.memo !== undefined && (typeof p.memo !== "string" || !PRINTABLE_MEMO(p.memo))) bad("invalid_envelope", "payload.memo must be at most 140 printable characters");

  const payload = p as unknown as InvoicePayload;
  let bytes: Uint8Array;
  try {
    bytes = signingBytes(payload);
  } catch (e) {
    return bad("invalid_envelope", `payload is not canonicalizable: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!Array.isArray(env.signatures) || env.signatures.length !== 1) bad("invalid_signature", "exactly one issuer signature is required");
  const sig = obj((env.signatures as unknown[])[0], ["alg", "publicKey", "signature"], ["alg", "publicKey", "signature"], "signatures[0]");
  if (sig.alg !== "ed25519") bad("invalid_signature", "signature alg must be ed25519");
  if (sig.publicKey !== issuerPublicHex) bad("invalid_signature", "signature key is not the declared issuer");
  if (!(await verifyEd25519(issuerPublicHex, bytes, String(sig.signature)))) bad("invalid_signature", "issuer signature does not verify over the canonical payload");

  if (exp - now < (opts.minLifetimeMs ?? 5 * 60_000)) bad("condition_not_met", "invoice expires too soon or has expired");
  if (exp - now > (opts.maxLifetimeMs ?? 30 * 86_400_000)) bad("invalid_envelope", "invoice expiry is too far in the future");

  const envelope = input as SignedEnvelope;
  return {
    envelope,
    payload,
    payloadDigest: sha256Hex(bytes),
    envelopeDigest: envelopeDigest(envelope),
    issuerPublicHex,
    issuerKeyHash: keyHashOf(issuerPublicHex),
    instanceId: instanceIdFor(issuerPublicHex, payload.invoice.id, payload.invoice.revision),
    termsDigest: termsDigest(payload),
  };
}

// ---------------------------------------------------------------------------
// HTTP client
// ---------------------------------------------------------------------------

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

/** What a partner asks for. The SDK drafts and signs the full payload from it. */
export interface PartnerInvoiceTerms {
  /** Your own id, 1-64 of [A-Za-z0-9._:-]. Signed as invoice.id; a retry with the same terms returns the same invoice. */
  externalRef: string;
  beneficiary: string;
  /** "lovelace" (ADA), "fixture" (default: the Preprod INVOICE test token) or a token unit. */
  asset?: string;
  /** Lovelace for ADA (at least 2000000), otherwise whole tokens. */
  quantity: string;
  memo?: string;
  /** 10..43200, default 10080 (7 days). */
  expiresInMinutes?: number;
  /** Omit for an open invoice anyone can pay. */
  payer?: string;
}

/** POST /v1/partner/invoices reply (201 created, 200 same externalRef and terms). */
export interface PartnerInvoiceResponse {
  instanceId: string;
  invoiceId: string;
  state: InvoiceState;
  links: { url: string; json: string; qr: string; og: string };
}

export interface PartnerInvoiceResult extends PartnerInvoiceResponse {
  /** true on 201, false on 200 (an earlier call with this externalRef made it). */
  created: boolean;
}

/** GET /pay/{instanceId}.json (fields partners usually need). */
export interface PublicInvoice {
  instanceId: string;
  state: InvoiceState;
  paid: boolean;
  invoice: { id: string; revision: string; memo?: string };
  amount: { quantity: string; assetName: string; unit: string; depositLovelace: string };
  network: string;
  networkLabel: string;
  beneficiary: string;
  payer: string;
  openPayer: boolean;
  fundedBy?: string;
  scriptAddress: string;
  expiresAt: string;
  funding: { txHash?: string; explorer?: string; ref?: string; confirmations?: number };
  settlement?: { kind: "complete" | "cancel"; txHash: string; explorer: string; receipt: string };
  links: Record<string, string>;
  createdAt: string;
  updatedAt: string;
}

/** A non-2xx reply from the runner, or a network failure (status 0, retryable). */
export class SpawnError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryable: boolean;
  readonly correlationId: string | undefined;
  /** Set on 429: seconds until the partner's limit window resets. */
  readonly retryAfterSeconds: number | undefined;
  readonly details: Record<string, string> | undefined;

  constructor(status: number, e: { code: string; message: string; retryable: boolean; correlationId?: string; retryAfterSeconds?: number; details?: Record<string, string> }) {
    super(e.message);
    this.name = "SpawnError";
    this.status = status;
    this.code = e.code;
    this.retryable = e.retryable;
    this.correlationId = e.correlationId;
    this.retryAfterSeconds = e.retryAfterSeconds;
    this.details = e.details;
  }
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface PartnerClientOptions {
  /** Runner origin, e.g. https://dialup.cash. */
  baseUrl: string;
  /** Your issuer signer; its public key must be in the runner's partner allowlist. */
  signer: Signer;
  fetch?: FetchLike;
  /** Clock override (unix ms), for tests. */
  nowMs?: number;
  /** Default "cardano:preprod". */
  network?: string;
}

const trimBase = (u: string) => u.replace(/\/+$/, "");
const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const defaultFetch: FetchLike = (input, init) => fetch(input, init);

async function readJson(res: Response): Promise<unknown> {
  const text = await res.text();
  try {
    return text ? (JSON.parse(text) as unknown) : undefined;
  } catch {
    return undefined;
  }
}

function apiError(res: Response, body: unknown): SpawnError {
  const e = isRec(body) && isRec(body.error) ? body.error : undefined;
  const header = Number(res.headers.get("retry-after"));
  const retryAfter = typeof e?.retryAfterSeconds === "number" ? e.retryAfterSeconds : Number.isFinite(header) && header > 0 ? header : undefined;
  if (e && typeof e.code === "string" && typeof e.message === "string") {
    return new SpawnError(res.status, {
      code: e.code,
      message: e.message,
      retryable: e.retryable === true,
      ...(typeof e.correlationId === "string" ? { correlationId: e.correlationId } : {}),
      ...(retryAfter !== undefined ? { retryAfterSeconds: retryAfter } : {}),
      ...(isRec(e.details) ? { details: e.details as Record<string, string> } : {}),
    });
  }
  return new SpawnError(res.status, { code: "http_error", message: `runner replied ${res.status}`, retryable: res.status >= 500 || res.status === 429, ...(retryAfter !== undefined ? { retryAfterSeconds: retryAfter } : {}) });
}

async function send(f: FetchLike, url: string, init: RequestInit): Promise<Response> {
  try {
    return await f(url, init);
  } catch (e) {
    throw new SpawnError(0, { code: "network_error", message: e instanceof Error ? e.message : String(e), retryable: true });
  }
}

/** Draft and sign the envelope for partner terms (no network). */
export async function signPartnerInvoice(signer: Signer, terms: PartnerInvoiceTerms, opts: { nowMs?: number; network?: string } = {}): Promise<SignedEnvelope> {
  const minutes = terms.expiresInMinutes ?? 10_080;
  if (!Number.isInteger(minutes) || minutes < 10 || minutes > 43_200) bad("bad_request", "expiresInMinutes must be 10..43200");
  const payload = draftInvoicePayload({
    issuerPublicHex: signer.publicHex,
    beneficiary: terms.beneficiary,
    ...(terms.payer ? { payer: terms.payer } : {}),
    invoiceId: terms.externalRef,
    ...(terms.asset ? { asset: terms.asset } : {}),
    quantity: terms.quantity,
    expiresAtMs: (opts.nowMs ?? Date.now()) + minutes * 60_000,
    ...(terms.memo ? { memo: terms.memo } : {}),
    ...(opts.network ? { network: opts.network } : {}),
  });
  return signEnvelope(payload, signer);
}

/** POST an already signed envelope to /v1/partner/invoices. */
export async function submitPartnerInvoice(opts: { baseUrl: string; fetch?: FetchLike }, signedEnvelope: SignedEnvelope): Promise<PartnerInvoiceResult> {
  const res = await send(opts.fetch ?? defaultFetch, `${trimBase(opts.baseUrl)}/v1/partner/invoices`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-spawn-sdk": SPAWN_SDK_VERSION },
    body: JSON.stringify({ signedEnvelope }),
  });
  const body = await readJson(res);
  if (res.status !== 200 && res.status !== 201) throw apiError(res, body);
  if (!isRec(body) || typeof body.instanceId !== "string" || !isRec(body.links)) {
    throw new SpawnError(res.status, { code: "bad_response", message: "runner reply is missing instanceId or links", retryable: false });
  }
  return { ...(body as unknown as PartnerInvoiceResponse), created: res.status === 201 };
}

/**
 * Draft, sign and submit a partner invoice. Safe to retry with the same terms:
 * the same externalRef and terms return the same invoice (created: false).
 * The same externalRef with different terms throws SpawnError 409.
 */
export async function createPartnerInvoice(opts: PartnerClientOptions, terms: PartnerInvoiceTerms): Promise<PartnerInvoiceResult> {
  const envelope = await signPartnerInvoice(opts.signer, terms, { ...(opts.nowMs !== undefined ? { nowMs: opts.nowMs } : {}), ...(opts.network ? { network: opts.network } : {}) });
  return submitPartnerInvoice({ baseUrl: opts.baseUrl, ...(opts.fetch ? { fetch: opts.fetch } : {}) }, envelope);
}

/** Read the public invoice view (GET /pay/{instanceId}.json). Stored state only; no auth. */
export async function getInvoice(baseUrl: string, instanceId: string, opts: { fetch?: FetchLike } = {}): Promise<PublicInvoice> {
  if (!/^[0-9a-f]{32}$/.test(instanceId)) throw new SpawnError(0, { code: "bad_request", message: "instanceId must be 32 lowercase hex characters", retryable: false });
  const res = await send(opts.fetch ?? defaultFetch, `${trimBase(baseUrl)}/pay/${instanceId}.json`, { method: "GET", headers: { accept: "application/json" } });
  const body = await readJson(res);
  if (res.status !== 200) throw apiError(res, body);
  if (!isRec(body) || body.instanceId !== instanceId) throw new SpawnError(res.status, { code: "bad_response", message: "runner reply is not the requested invoice", retryable: false });
  return body as unknown as PublicInvoice;
}

// ---------------------------------------------------------------------------
// Webhooks
// ---------------------------------------------------------------------------

export type WebhookState = "funded_confirmed" | "completed_confirmed" | "cancelled_confirmed" | "expired_unfunded" | "conflicted";
export const WEBHOOK_STATES: readonly WebhookState[] = ["funded_confirmed", "completed_confirmed", "cancelled_confirmed", "expired_unfunded", "conflicted"];

export interface InvoiceStateChanged {
  event: "invoice.state_changed";
  instanceId: string;
  /** Your externalRef (the signed invoice.id). */
  externalRef: string;
  state: WebhookState;
  quantity: string;
  assetName: string;
  txHash?: string;
  explorer?: string;
  url: string;
  occurredAt: string;
}

/** Sent once per window per limit when a partner reaches 80% of it. */
export interface PartnerUsageWarning {
  event: "partner.usage_warning";
  partner: string;
  limit: "minute" | "hour";
  used: number;
  max: number;
  /** ISO start of the UTC minute or hour window. */
  windowStart: string;
  occurredAt: string;
}

export type WebhookEvent = InvoiceStateChanged | PartnerUsageWarning;

export class WebhookVerificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WebhookVerificationError";
  }
}

function timingSafeEqual(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

/** `v1=<hex HMAC-SHA256(secret, timestamp + "." + rawBody)>`: the x-spawn-signature value. */
export async function signWebhook(secret: string, timestamp: string | number, rawBody: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", buf(utf8(secret)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, buf(utf8(`${timestamp}.${rawBody}`)));
  return `v1=${bytesToHex(new Uint8Array(mac))}`;
}

export interface VerifyWebhookInput {
  secret: string;
  /** The body exactly as received (await request.text()), before JSON parsing. */
  rawBody: string;
  /** x-spawn-timestamp header (unix seconds). */
  timestamp: string | null | undefined;
  /** x-spawn-signature header; may hold several comma-separated v1= values during rotation. */
  signature: string | null | undefined;
  /** Default 300. */
  toleranceSeconds?: number;
  /** Clock override (unix seconds), for tests. */
  nowSeconds?: number;
}

function isEvent(v: unknown): v is WebhookEvent {
  if (!isRec(v)) return false;
  if (v.event === "invoice.state_changed") {
    return typeof v.instanceId === "string" && typeof v.externalRef === "string" && typeof v.state === "string" && (WEBHOOK_STATES as readonly string[]).includes(v.state);
  }
  if (v.event === "partner.usage_warning") {
    return typeof v.partner === "string" && (v.limit === "minute" || v.limit === "hour") && typeof v.used === "number" && typeof v.max === "number";
  }
  return false;
}

/**
 * Check a webhook's signature and freshness and return the parsed event
 * (switch on `event`). Throws WebhookVerificationError; reply 401 then.
 * Events can repeat after a lost 2xx: dedupe invoice events on (instanceId, state).
 */
export async function verifyWebhook(input: VerifyWebhookInput): Promise<WebhookEvent> {
  if (!input.secret) throw new WebhookVerificationError("webhook secret is empty");
  const ts = (input.timestamp ?? "").trim();
  if (!/^[0-9]{1,12}$/.test(ts)) throw new WebhookVerificationError("x-spawn-timestamp is missing or not unix seconds");
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - Number(ts)) > (input.toleranceSeconds ?? 300)) throw new WebhookVerificationError("webhook timestamp is outside the replay window");
  const given = (input.signature ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.startsWith("v1="));
  if (given.length === 0) throw new WebhookVerificationError("x-spawn-signature has no v1= signature");
  const expected = await signWebhook(input.secret, ts, input.rawBody);
  let ok = false;
  for (const g of given) ok = timingSafeEqual(g, expected) || ok;
  if (!ok) throw new WebhookVerificationError("webhook signature does not match");
  let parsed: unknown;
  try {
    parsed = JSON.parse(input.rawBody) as unknown;
  } catch {
    throw new WebhookVerificationError("webhook body is not JSON");
  }
  if (!isEvent(parsed)) throw new WebhookVerificationError("webhook body is not a known SPAWN event");
  return parsed;
}
