import { type Canonical } from "./canonical.js";
export declare const ALGORITHM = "ES256";
export declare const GENESIS_HASH: string;
export interface SealedTicket {
    payload: string;
    hash: string;
    signature: string;
}
export declare function generateDeviceKey(): Promise<CryptoKeyPair>;
export declare function exportPublicKey(key: CryptoKey): Promise<string>;
export declare function importPublicKey(spki: string): Promise<CryptoKey>;
export declare function keyFingerprint(spki: string): Promise<string>;
export declare function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string>;
export declare function hashCanonical(text: string): Promise<string>;
export declare function sealTicket(payload: {
    [key: string]: Canonical;
}, previousHash: string, privateKey: CryptoKey): Promise<SealedTicket>;
export interface Verified {
    ok: boolean;
    reason?: string;
    hash?: string;
    value?: {
        [key: string]: Canonical;
    };
}
export declare function verifyTicket(payload: string, signature: string, publicKey: CryptoKey, expectedPrevious?: string): Promise<Verified>;
export declare function toBase64(bytes: Uint8Array): string;
export declare function fromBase64(text: string): Uint8Array<ArrayBuffer>;
export declare function toBase64Url(bytes: Uint8Array): string;
export declare function fromBase64Url(text: string): Uint8Array<ArrayBuffer>;
