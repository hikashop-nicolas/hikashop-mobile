// Device keys, hashes, the chain link and the signature, all through WebCrypto (ECDSA P-256,
// SHA-256). The module only ever holds CryptoKey handles, never key material.

import { canonicalize, parseCanonical, type Canonical } from "./canonical.js";
import { SIGNING_VERSION } from "./version.js";

export const ALGORITHM = "ES256";
export const GENESIS_HASH = "0".repeat(64);
const HASH = /^[0-9a-f]{64}$/;
const EC = { name: "ECDSA", namedCurve: "P-256" } as const;
const SIGN = { name: "ECDSA", hash: "SHA-256" } as const;

export interface SealedTicket {
  // The canonical text, sent as is: the server verifies these exact bytes.
  payload: string;
  // sha256 of the payload bytes, lowercase hex: what the next ticket links to.
  hash: string;
  // ECDSA P-256 signature of the payload bytes, r||s (64 bytes), base64url without padding.
  signature: string;
}

function subtle(): SubtleCrypto {
  const c = globalThis.crypto;
  if (!c?.subtle) throw new Error("WebCrypto is not available here");
  return c.subtle;
}

// A new device keypair. The private half cannot be exported, only used.
export function generateDeviceKey(): Promise<CryptoKeyPair> {
  return subtle().generateKey(EC, false, ["sign", "verify"]) as Promise<CryptoKeyPair>;
}

// The public half as SPKI DER, standard base64: what the server keeps on file.
export async function exportPublicKey(key: CryptoKey): Promise<string> {
  return toBase64(new Uint8Array(await subtle().exportKey("spki", key)));
}

export function importPublicKey(spki: string): Promise<CryptoKey> {
  return subtle().importKey("spki", fromBase64(spki), EC, true, ["verify"]);
}

// sha256 of the SPKI DER, lowercase hex: a short name for a key.
export async function keyFingerprint(spki: string): Promise<string> {
  return sha256Hex(fromBase64(spki));
}

export async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const d = new Uint8Array(await subtle().digest("SHA-256", bytes));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function hashCanonical(text: string): Promise<string> {
  return sha256Hex(new TextEncoder().encode(text));
}

// Link a payload to the previous ticket, stamp the signing version, serialize, hash and sign.
export async function sealTicket(
  payload: { [key: string]: Canonical },
  previousHash: string,
  privateKey: CryptoKey,
): Promise<SealedTicket> {
  if (!HASH.test(previousHash)) throw new Error("previousHash must be 64 lowercase hex characters");
  if ("previous_hash" in payload || "signing" in payload) {
    throw new Error("the payload must not carry previous_hash or signing; sealTicket sets them");
  }
  const text = canonicalize({ ...payload, previous_hash: previousHash, signing: SIGNING_VERSION });
  const bytes = new TextEncoder().encode(text);
  const signature = new Uint8Array(await subtle().sign(SIGN, privateKey, bytes));
  return { payload: text, hash: await sha256Hex(bytes), signature: toBase64Url(signature) };
}

export interface Verified {
  ok: boolean;
  // Why not, when not ok: not_canonical, bad_signature_encoding, bad_signature, chain_break.
  reason?: string;
  hash?: string;
  value?: { [key: string]: Canonical };
}

// Check a sealed ticket the way the server does: canonical bytes, signature, then the link.
export async function verifyTicket(
  payload: string,
  signature: string,
  publicKey: CryptoKey,
  expectedPrevious?: string,
): Promise<Verified> {
  let value: { [key: string]: Canonical };
  try {
    value = parseCanonical(payload);
  } catch {
    return { ok: false, reason: "not_canonical" };
  }
  let sig: Uint8Array<ArrayBuffer>;
  try {
    sig = fromBase64Url(signature);
  } catch {
    return { ok: false, reason: "bad_signature_encoding" };
  }
  if (sig.length !== 64) return { ok: false, reason: "bad_signature_encoding" };
  const bytes = new TextEncoder().encode(payload);
  if (!(await subtle().verify(SIGN, publicKey, sig, bytes))) return { ok: false, reason: "bad_signature" };
  const hash = await sha256Hex(bytes);
  if (expectedPrevious !== undefined && value.previous_hash !== expectedPrevious) {
    return { ok: false, reason: "chain_break", hash, value };
  }
  return { ok: true, hash, value };
}

// ---- encodings ----

export function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

export function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text) || text.length % 4 !== 0) throw new Error("not base64");
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
}

export function toBase64Url(bytes: Uint8Array): string {
  return toBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) throw new Error("not base64url");
  const b = text.replace(/-/g, "+").replace(/_/g, "/");
  return fromBase64(b + "=".repeat((4 - (b.length % 4)) % 4));
}
