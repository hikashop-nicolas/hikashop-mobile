# hikashop-pos-signing

Ticket signing for the HikaShop point of sale. Given a ticket payload, it produces the canonical
serialization, the hash, the link to the previous ticket and the device signature. It has no idea
an app exists: no UI, no state, no network, and it only ever holds `CryptoKey` handles, never key
material.

The HikaShop app consumes it as a git dependency pinned in its lockfile. The server side is the
verifier in the HikaShop connector (`includes/fiscal/PosFiscal.php`), which passes the same test
vectors. Neither implementation is the reference: `vectors/v1.json` is.

```sh
npm install <git url of this repository>#v1.0.0
```

`prepare` builds `dist/` on install.

## Use

```ts
import { generateDeviceKey, exportPublicKey, sealTicket, GENESIS_HASH } from "hikashop-pos-signing";

const keys = await generateDeviceKey();          // private half is not extractable
const spki = await exportPublicKey(keys.publicKey); // sent once: POST /pos/device/key

const sealed = await sealTicket(payload, previousHash ?? GENESIS_HASH, keys.privateKey);
// sealed.payload   the canonical text, sent as is
// sealed.hash      sha256 of it, what the next ticket links to
// sealed.signature r||s, base64url
```

`verifyTicket(payload, signature, publicKey, expectedPrevious?)` checks a sealed ticket the way the
server does: canonical bytes first, then the signature, then the link.

## The canonical form (profile 1)

RFC 8785 (JCS), restricted so that two implementations agree byte for byte without a shared
number formatter:

- The top level is an object.
- Keys match `^[a-z][a-z0-9_]{0,63}$`, so sorting by code unit and by byte is the same thing.
  Objects are written with their keys in that order.
- Numbers are integers within +/-(2^53 - 1), written in decimal. No fractions, no exponents.
  **Amounts are decimal strings** ("12.30000"), never numbers.
- Strings are well-formed Unicode, written as UTF-8. Only `"` and `\` and the control characters
  below U+0020 are escaped: `\b \t \n \f \r` in short form, the others as `\u00xx` with lowercase
  hex. Everything else, `/` and U+2028 included, is written as is.
- `true`, `false`, `null`, arrays in their own order, objects nested at most 32 deep.
- No whitespace anywhere.

A verifier accepts a payload only if re-serializing what it parses gives back the very same
bytes, so there is one text per ticket, and it is the text that is signed.

## Hash, chain, signature

- `hash` is the SHA-256 of the canonical UTF-8 bytes, lowercase hex.
- Every payload carries `previous_hash`, the hash of the previous ticket of the same register, or
  64 zeros for its first ticket, and `signing`, the version of this module.
- The signature is ECDSA P-256 with SHA-256 over the canonical bytes, through WebCrypto. It is
  sent as WebCrypto gives it, `r || s` (64 bytes), base64url without padding. The public key goes
  to the server once, as SPKI DER in standard base64; its fingerprint is the SHA-256 of that DER.

## The vectors

`vectors/v1.json` holds canonical cases (input, canonical text, hash), values outside the profile,
texts that parse but are not canonical, a chain of three signed tickets, and signature cases with
the answer a verifier must give. `npm test` runs them against this module; the connector's
`tests/connector_test.php` runs a copy against the PHP verifier.

The file is written by `scripts/make-vectors.py` from hand-written canonical texts, with hashes
from Python's `hashlib` and signatures from the `openssl` command line, so it does not depend on
either implementation. Its signing key is a throwaway made with
`openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256` and is not kept: only its public
half is in the file.

## Versions

`SIGNING_VERSION` is stamped on every ticket. Any change under `src/` is a new version, tagged,
with the vectors passing on both sides and a note in the attestation. A new major is a new profile,
which the server refuses until its verifier speaks it.

## License

MIT
