export type Canonical = null | boolean | number | string | Canonical[] | {
    [key: string]: Canonical;
};
export declare const MAX_DEPTH = 32;
export declare class CanonicalError extends Error {
    readonly path: string;
    constructor(message: string, path: string);
}
export declare function canonicalize(value: unknown): string;
export declare function canonicalBytes(value: unknown): Uint8Array<ArrayBuffer>;
export declare function parseCanonical(text: string): {
    [key: string]: Canonical;
};
