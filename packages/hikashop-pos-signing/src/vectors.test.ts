import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CanonicalError,
  GENESIS_HASH,
  SIGNING_VERSION,
  canonicalize,
  exportPublicKey,
  generateDeviceKey,
  hashCanonical,
  importPublicKey,
  keyFingerprint,
  parseCanonical,
  sealTicket,
  verifyTicket,
} from "./index.js";

interface Vectors {
  genesis_hash: string;
  key: { algorithm: string; spki: string; fingerprint: string };
  canonical: { name: string; input: string; canonical: string; sha256: string }[];
  invalid: { name: string; input: string }[];
  not_canonical: { name: string; text: string }[];
  chain: { payload: string; sha256: string; previous_hash: string; signature: string }[];
  signatures: { name: string; payload: string; signature: string; result: string }[];
}

const V: Vectors = JSON.parse(readFileSync(new URL("../vectors/v1.json", import.meta.url), "utf8"));

describe("canonical form", () => {
  for (const c of V.canonical) {
    it(c.name, async () => {
      expect(canonicalize(JSON.parse(c.input))).toBe(c.canonical);
      expect(parseCanonical(c.canonical)).toEqual(JSON.parse(c.canonical));
      expect(await hashCanonical(c.canonical)).toBe(c.sha256);
    });
  }
  for (const c of V.invalid) {
    it(`refuses ${c.name}`, () => {
      expect(() => canonicalize(JSON.parse(c.input))).toThrow(CanonicalError);
    });
  }
  for (const c of V.not_canonical) {
    it(`refuses the text ${c.name}`, () => {
      expect(() => parseCanonical(c.text)).toThrow(CanonicalError);
    });
  }
  it("refuses what JSON cannot say", () => {
    expect(() => canonicalize({ a: undefined })).toThrow(CanonicalError);
    expect(() => canonicalize({ a: () => 1 })).toThrow(CanonicalError);
    expect(() => canonicalize({ a: new Date(0) })).toThrow(CanonicalError);
    expect(() => canonicalize({ a: Number.NaN })).toThrow(CanonicalError);
    expect(() => canonicalize({ a: 10n })).toThrow(CanonicalError);
    // eslint-disable-next-line no-sparse-arrays
    expect(() => canonicalize({ a: [1, , 3] })).toThrow(CanonicalError);
  });
});

describe("signatures", () => {
  it("the key fingerprint", async () => {
    expect(await keyFingerprint(V.key.spki)).toBe(V.key.fingerprint);
  });
  for (const s of V.signatures) {
    it(s.name, async () => {
      const key = await importPublicKey(V.key.spki);
      const r = await verifyTicket(s.payload, s.signature, key);
      expect(r.ok ? "ok" : r.reason).toBe(s.result);
    });
  }
});

describe("chain", () => {
  it("links from the genesis hash", async () => {
    const key = await importPublicKey(V.key.spki);
    let prev = V.genesis_hash;
    expect(prev).toBe(GENESIS_HASH);
    for (const t of V.chain) {
      expect(t.previous_hash).toBe(prev);
      const r = await verifyTicket(t.payload, t.signature, key, prev);
      expect(r.ok).toBe(true);
      expect(r.hash).toBe(t.sha256);
      prev = t.sha256;
    }
  });
  it("refuses a ticket linked to the wrong previous", async () => {
    const key = await importPublicKey(V.key.spki);
    const t = V.chain[1];
    const r = await verifyTicket(t.payload, t.signature, key, V.genesis_hash);
    expect(r.reason).toBe("chain_break");
  });
});

describe("sealing on this device", () => {
  it("seals what verifies, with the version stamped", async () => {
    const pair = await generateDeviceKey();
    expect(pair.privateKey.extractable).toBe(false);
    const spki = await exportPublicKey(pair.publicKey);
    const payload = { type: "sale", register: "T1", sequence: 1, total: "1.00000", lines: [] };
    const sealed = await sealTicket(payload, GENESIS_HASH, pair.privateKey);
    const value = parseCanonical(sealed.payload);
    expect(value.signing).toBe(SIGNING_VERSION);
    expect(value.previous_hash).toBe(GENESIS_HASH);
    expect(sealed.hash).toBe(await hashCanonical(sealed.payload));
    const r = await verifyTicket(sealed.payload, sealed.signature, await importPublicKey(spki), GENESIS_HASH);
    expect(r.ok).toBe(true);
  });
  it("refuses a payload that already says what it links to", async () => {
    const pair = await generateDeviceKey();
    await expect(sealTicket({ previous_hash: GENESIS_HASH }, GENESIS_HASH, pair.privateKey)).rejects.toThrow();
    await expect(sealTicket({ a: 1 }, "abc", pair.privateKey)).rejects.toThrow();
  });
});
