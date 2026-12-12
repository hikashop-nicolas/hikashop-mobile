// Device keys, hashes, the chain link and the signature, all through WebCrypto (ECDSA P-256,
// SHA-256). The module only ever holds CryptoKey handles, never key material.
import { canonicalize, parseCanonical } from "./canonical.js";
import { SIGNING_VERSION } from "./version.js";
export const ALGORITHM = "ES256";
export const GENESIS_HASH = "0".repeat(64);
const HASH = /^[0-9a-f]{64}$/;
const EC = { name: "ECDSA", namedCurve: "P-256" };
const SIGN = { name: "ECDSA", hash: "SHA-256" };
function subtle() {
    const c = globalThis.crypto;
    if (!c?.subtle)
        throw new Error("WebCrypto is not available here");
    return c.subtle;
}
// A new device keypair. The private half cannot be exported, only used.
export function generateDeviceKey() {
    return subtle().generateKey(EC, false, ["sign", "verify"]);
}
// The public half as SPKI DER, standard base64: what the server keeps on file.
export async function exportPublicKey(key) {
    return toBase64(new Uint8Array(await subtle().exportKey("spki", key)));
}
export function importPublicKey(spki) {
    return subtle().importKey("spki", fromBase64(spki), EC, true, ["verify"]);
}
// sha256 of the SPKI DER, lowercase hex: a short name for a key.
export async function keyFingerprint(spki) {
    return sha256Hex(fromBase64(spki));
}
export async function sha256Hex(bytes) {
    const d = new Uint8Array(await subtle().digest("SHA-256", bytes));
    return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}
export function hashCanonical(text) {
    return sha256Hex(new TextEncoder().encode(text));
}
// Link a payload to the previous ticket, stamp the signing version, serialize, hash and sign.
export async function sealTicket(payload, previousHash, privateKey) {
    if (!HASH.test(previousHash))
        throw new Error("previousHash must be 64 lowercase hex characters");
    if ("previous_hash" in payload || "signing" in payload) {
        throw new Error("the payload must not carry previous_hash or signing; sealTicket sets them");
    }
    const text = canonicalize({ ...payload, previous_hash: previousHash, signing: SIGNING_VERSION });
    const bytes = new TextEncoder().encode(text);
    const signature = new Uint8Array(await subtle().sign(SIGN, privateKey, bytes));
    return { payload: text, hash: await sha256Hex(bytes), signature: toBase64Url(signature) };
}
// Check a sealed ticket the way the server does: canonical bytes, signature, then the link.
export async function verifyTicket(payload, signature, publicKey, expectedPrevious) {
    let value;
    try {
        value = parseCanonical(payload);
    }
    catch {
        return { ok: false, reason: "not_canonical" };
    }
    let sig;
    try {
        sig = fromBase64Url(signature);
    }
    catch {
        return { ok: false, reason: "bad_signature_encoding" };
    }
    if (sig.length !== 64)
        return { ok: false, reason: "bad_signature_encoding" };
    const bytes = new TextEncoder().encode(payload);
    if (!(await subtle().verify(SIGN, publicKey, sig, bytes)))
        return { ok: false, reason: "bad_signature" };
    const hash = await sha256Hex(bytes);
    if (expectedPrevious !== undefined && value.previous_hash !== expectedPrevious) {
        return { ok: false, reason: "chain_break", hash, value };
    }
    return { ok: true, hash, value };
}
// ---- encodings ----
export function toBase64(bytes) {
    let s = "";
    for (const b of bytes)
        s += String.fromCharCode(b);
    return btoa(s);
}
export function fromBase64(text) {
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text) || text.length % 4 !== 0)
        throw new Error("not base64");
    return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
}
export function toBase64Url(bytes) {
    return toBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function fromBase64Url(text) {
    if (!/^[A-Za-z0-9_-]*$/.test(text))
        throw new Error("not base64url");
    const b = text.replace(/-/g, "+").replace(/_/g, "/");
    return fromBase64(b + "=".repeat((4 - (b.length % 4)) % 4));
}
