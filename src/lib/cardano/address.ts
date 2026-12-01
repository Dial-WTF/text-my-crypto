/**
 * Cardano addresses the invoices can pay: Shelley bech32 on a test network ("addr_test1…"), with a key or
 * script payment part and an optional stake part. Checks the bech32 checksum so a typo is caught here and
 * not by the runner. Mainnet ("addr1…") is refused: the invoices run on preprod only.
 */

const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];

function polymod(values: number[]): number {
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk ^= GEN[i] ?? 0;
  }
  return chk;
}

function hrpExpand(hrp: string): number[] {
  const out: number[] = [];
  for (const c of hrp) out.push(c.charCodeAt(0) >> 5);
  out.push(0);
  for (const c of hrp) out.push(c.charCodeAt(0) & 31);
  return out;
}

/** True for a well-formed preprod/preview address with a valid checksum. */
export function isTestnetAddress(raw: string): boolean {
  const s = raw.trim();
  if (s !== s.toLowerCase()) return false;
  if (!s.startsWith("addr_test1")) return false;
  const data = s.slice("addr_test1".length);
  // 29-byte enterprise (53 chars with checksum) up to 57-byte base addresses (98).
  if (data.length < 53 || data.length > 98) return false;
  const values: number[] = [];
  for (const c of data) {
    const v = CHARSET.indexOf(c);
    if (v < 0) return false;
    values.push(v);
  }
  return polymod([...hrpExpand("addr_test"), ...values]) === 1;
}

/** "addr_test1qz…7x4k": enough to recognise it in a text. */
export function shortAddress(address: string): string {
  return `${address.slice(0, 14)}…${address.slice(-4)}`;
}
