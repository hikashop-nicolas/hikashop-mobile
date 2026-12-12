// Canonical serialization of a ticket payload: RFC 8785 (JCS) restricted to a profile that two
// implementations can agree on byte for byte. See README.md, "The canonical form".

export type Canonical = null | boolean | number | string | Canonical[] | { [key: string]: Canonical };

export const MAX_DEPTH = 32;
const KEY = /^[a-z][a-z0-9_]{0,63}$/;

export class CanonicalError extends Error {
  constructor(message: string, readonly path: string) {
    super(`${path || "(root)"}: ${message}`);
    this.name = "CanonicalError";
  }
}

// The canonical text of a value. Throws CanonicalError on anything outside the profile.
export function canonicalize(value: unknown): string {
  if (!isPlainObject(value)) throw new CanonicalError("the top level must be an object", "");
  return encode(value, "", 0);
}

// The canonical UTF-8 bytes of a value, which is what gets hashed and signed.
export function canonicalBytes(value: unknown): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(canonicalize(value));
}

// Parse a text and accept it only if it is already canonical, byte for byte. Returns the value.
export function parseCanonical(text: string): { [key: string]: Canonical } {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new CanonicalError("not JSON", "");
  }
  if (canonicalize(value) !== text) throw new CanonicalError("not in canonical form", "");
  return value as { [key: string]: Canonical };
}

function encode(value: unknown, path: string, depth: number): string {
  if (depth > MAX_DEPTH) throw new CanonicalError(`nested deeper than ${MAX_DEPTH}`, path);
  if (value === null) return "null";
  if (value === true) return "true";
  if (value === false) return "false";
  if (typeof value === "number") return encodeInteger(value, path);
  if (typeof value === "string") return encodeString(value, path);
  if (Array.isArray(value)) {
    return "[" + Array.from(value, (v, i) => encode(v, `${path}[${i}]`, depth + 1)).join(",") + "]";
  }
  if (isPlainObject(value)) {
    const keys = Object.keys(value);
    for (const k of keys) {
      if (!KEY.test(k)) throw new CanonicalError(`key ${JSON.stringify(k)} is not a lowercase letter then up to 63 of [a-z0-9_]`, path);
    }
    // Keys are ASCII, so code-unit order (JCS) and byte order are the same.
    keys.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return "{" + keys.map((k) => `"${k}":` + encode(value[k], path ? `${path}.${k}` : k, depth + 1)).join(",") + "}";
  }
  throw new CanonicalError(`a ${typeof value} has no canonical form`, path);
}

function encodeInteger(n: number, path: string): string {
  if (!Number.isSafeInteger(n)) {
    throw new CanonicalError("numbers must be integers within +/-(2^53 - 1); send amounts as decimal strings", path);
  }
  return Object.is(n, -0) ? "0" : String(n);
}

const SHORT: Record<number, string> = { 0x08: "\\b", 0x09: "\\t", 0x0a: "\\n", 0x0c: "\\f", 0x0d: "\\r", 0x22: '\\"', 0x5c: "\\\\" };

function encodeString(s: string, path: string): string {
  if (!s.isWellFormed()) throw new CanonicalError("string holds a lone surrogate", path);
  let out = '"';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (SHORT[c] !== undefined) out += SHORT[c];
    else if (c < 0x20) out += "\\u" + c.toString(16).padStart(4, "0");
    else out += s[i];
  }
  return out + '"';
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (v === null || typeof v !== "object" || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}
