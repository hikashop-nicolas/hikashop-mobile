#!/usr/bin/env python3
"""Write vectors/v1.json from hand-written canonical texts.

Neither implementation is the reference: every canonical text below is written out by hand,
hashes come from hashlib, and signatures from the openssl command line, so the file does not
depend on the TypeScript module or the PHP verifier it tests.

  python3 scripts/make-vectors.py --key /path/to/test-device.pem

The key is a throwaway P-256 key made with
  openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out test-device.pem
and is never committed: only its public half and the signatures go into the file. Signatures
change on every run (ECDSA is randomized), so regenerate only when the cases change.
"""
import argparse, base64, hashlib, json, re, subprocess, sys

N = 0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551  # order of P-256

def sha(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()

def b64u(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()

# ---- canonical form: input text -> canonical text, both written by hand ----

DEL = "\x7f"
U = "\\u"  # a JSON escape, kept out of the literals so no tool rewrites it
CANONICAL = [
    ("key_order", '{"b":1,"a":2,"c":{"z":true,"y":null}}', '{"a":2,"b":1,"c":{"y":null,"z":true}}'),
    ("key_order_ascii", '{"ab":3,"a_b":1,"a1":2,"a":4}', '{"a":4,"a1":2,"a_b":1,"ab":3}'),
    ("whitespace", '{\n  "a" : [ 1 , 2 ] ,\t"b" : false\r\n}', '{"a":[1,2],"b":false}'),
    ("integers", '{"zero":0,"neg":-42,"max":9007199254740991,"min":-9007199254740991,"negzero":-0}',
     '{"max":9007199254740991,"min":-9007199254740991,"neg":-42,"negzero":0,"zero":0}'),
    ("escapes", r'{"s":"q \" b \\ s \/ t \t n \n r \r bs \b ff \f nul \u0000 us \u001F del ' + DEL + '"}',
     r'{"s":"q \" b \\ s / t \t n \n r \r bs \b ff \f nul \u0000 us \u001f del ' + DEL + '"}'),
    ("unicode", '{"s":"caf' + U + '00E9 ' + U + '2713 ' + U + '65e5' + U + '672c ' + U + 'd83d' + U + 'de00 ' + U + '2028 ' + U + '2029"}',
     '{"s":"caf' + chr(0xe9) + ' ' + chr(0x2713) + ' ' + chr(0x65e5) + chr(0x672c) + ' ' + chr(0x1F600) + ' ' + chr(0x2028) + ' ' + chr(0x2029) + '"}'),
    ("raw_unicode", '{"s":"Cr' + chr(0xe8) + 'me br' + chr(0xfb) + 'l' + chr(0xe9) + 'e"}', '{"s":"Cr' + chr(0xe8) + 'me br' + chr(0xfb) + 'l' + chr(0xe9) + 'e"}'),
    ("empty_containers", '{"o":{},"a":[],"n":[[],{},[{}]]}', '{"a":[],"n":[[],{},[{}]],"o":{}}'),
    ("amounts_are_strings", '{"total":"12.30000","rate":"0.20000","qty":3}', '{"qty":3,"rate":"0.20000","total":"12.30000"}'),
    ("array_order_kept", '{"a":[3,1,2,"b","a",null,true]}', '{"a":[3,1,2,"b","a",null,true]}'),
    ("nested_32", '{"a":' + '[' * 31 + '1' + ']' * 31 + '}', '{"a":' + '[' * 31 + '1' + ']' * 31 + '}'),
]

# Values outside the profile: canonicalizing them must fail in both implementations.
INVALID = [
    ("float", '{"a":1.5}'),
    ("float_negative", '{"a":-0.25}'),
    ("integer_too_big", '{"a":9007199254740992}'),
    ("integer_too_small", '{"a":-9007199254740992}'),
    ("lone_high_surrogate", r'{"a":"x\ud800y"}'),
    ("lone_low_surrogate", r'{"a":"\udc00"}'),
    ("key_uppercase", '{"A":1}'),
    ("key_starts_with_digit", '{"1a":1}'),
    ("key_starts_with_underscore", '{"_a":1}'),
    ("key_proto", '{"__proto__":1}'),
    ("key_dash", '{"a-b":1}'),
    ("key_empty", '{"":1}'),
    ("key_non_ascii", '{"' + chr(0xe9) + '":1}'),
    ("key_too_long", '{"' + "a" * 65 + '":1}'),
    ("top_level_array", '[1]'),
    ("top_level_string", '"x"'),
    ("top_level_number", '1'),
    ("nested_33", '{"a":' + '[' * 33 + '1' + ']' * 33 + '}'),
]

# Texts that parse but are not canonical: a verifier must refuse them as sent.
NOT_CANONICAL = [
    ("unsorted", '{"b":1,"a":2}'),
    ("space", '{"a": 1}'),
    ("trailing_newline", '{"a":1}\n'),
    ("float_form_of_integer", '{"a":1.0}'),
    ("exponent", '{"a":1e3}'),
    ("escaped_non_ascii", '{"a":"' + U + '00e9"}'),
    ("escaped_slash", r'{"a":"\/"}'),
    ("uppercase_hex_escape", r'{"a":"\u001F"}'),
    ("long_escape_for_short", r'{"a":"\u000a"}'),
    ("duplicate_key", '{"a":1,"a":1}'),
    ("negative_zero", '{"a":-0}'),
    ("leading_bom", chr(0xfeff) + '{"a":1}'),
]

# ---- a chain of three tickets ----

TICKET = ('{"created_at":%(created)d,"currency":"EUR","device":12,"lines":[%(lines)s],"number":"T1-%(seq)d",'
          '"operator":157,"previous_hash":"%(prev)s","register":"T1","sequence":%(seq)d,"session":17,'
          '"signing":"1.0.0","taxes":[%(taxes)s],"tenders":[%(tenders)s],"total":"%(total)s","type":"%(type)s","v":1}')
TICKETS = [
    dict(created=1797000000000, seq=1, type="sale", total="3.60000",
         lines='{"name":"Espresso","price":"1.80000","product":31,"quantity":2,"tax":"0.32727","tax_rate":"0.10000","total":"3.60000"}',
         taxes='{"amount":"0.32727","base":"3.27273","rate":"0.10000"}',
         tenders='{"amount":"3.60000","given":"5.00000","type":"cash"}'),
    dict(created=1797000065000, seq=2, type="sale", total="23.50000",
         lines='{"name":"Croque \\"maison\\" ' + chr(0xe0) + ' l\'ancienne","price":"11.75000","product":44,"quantity":2,"tax":"2.13636","tax_rate":"0.10000","total":"23.50000"}',
         taxes='{"amount":"2.13636","base":"21.36364","rate":"0.10000"}',
         tenders='{"amount":"20.00000","type":"meal_voucher"},{"amount":"3.50000","reference":"","type":"card_external"}'),
    dict(created=1797000130000, seq=3, type="sale", total="0.00000",
         lines='', taxes='', tenders=''),
]

def openssl(*args, data=None):
    return subprocess.run(["openssl", *args], input=data, capture_output=True, check=True).stdout

def sign(key, text):
    der = openssl("dgst", "-sha256", "-sign", key, data=text.encode("utf-8"))
    ints = re.findall(rb"INTEGER\s*:([0-9A-F]+)", openssl("asn1parse", "-inform", "DER", data=der))
    r, s = (int(x, 16) for x in ints)
    return r, s, der

def rs(r, s):
    return r.to_bytes(32, "big") + s.to_bytes(32, "big")

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--key", required=True)
    ap.add_argument("--out", default="vectors/v1.json")
    key = ap.parse_args().key
    out_path = ap.parse_args().out

    spki = base64.b64encode(openssl("pkey", "-in", key, "-pubout", "-outform", "DER")).decode()
    spki_fp = hashlib.sha256(base64.b64decode(spki)).hexdigest()

    canonical = []
    for name, text, canon in CANONICAL:
        json.loads(text)
        json.loads(canon)
        canonical.append({"name": name, "input": text, "canonical": canon, "sha256": sha(canon)})

    chain, prev = [], "0" * 64
    for t in TICKETS:
        text = TICKET % dict(t, prev=prev)
        json.loads(text)
        r, s, _ = sign(key, text)
        chain.append({"payload": text, "sha256": sha(text), "previous_hash": prev, "signature": b64u(rs(r, s))})
        prev = sha(text)

    # Mutations of the first ticket, each with what a verifier must answer.
    t0 = chain[0]
    r, s, der = sign(key, t0["payload"])
    sig = bytearray(rs(r, s))
    flipped = bytes(sig[:-1]) + bytes([sig[-1] ^ 1])
    signatures = [
        {"name": "valid", "payload": t0["payload"], "signature": b64u(bytes(sig)), "result": "ok"},
        {"name": "high_s", "payload": t0["payload"], "signature": b64u(rs(r, N - s)), "result": "ok"},
        {"name": "bit_flipped", "payload": t0["payload"], "signature": b64u(flipped), "result": "bad_signature"},
        {"name": "payload_changed", "payload": t0["payload"].replace('"total":"3.60000"', '"total":"3.50000"'),
         "signature": b64u(bytes(sig)), "result": "bad_signature"},
        {"name": "other_ticket", "payload": chain[1]["payload"], "signature": b64u(bytes(sig)), "result": "bad_signature"},
        {"name": "der_encoded", "payload": t0["payload"], "signature": b64u(der), "result": "bad_signature_encoding"},
        {"name": "short", "payload": t0["payload"], "signature": b64u(bytes(sig[:63])), "result": "bad_signature_encoding"},
        {"name": "padded_base64", "payload": t0["payload"], "signature": base64.urlsafe_b64encode(bytes(sig)).decode() + "", "result": "bad_signature_encoding"},
        {"name": "standard_base64", "payload": t0["payload"], "signature": base64.b64encode(bytes([0xfb, 0xff] * 32)).decode().rstrip("="), "result": "bad_signature_encoding"},
        {"name": "zero", "payload": t0["payload"], "signature": b64u(bytes(64)), "result": "bad_signature"},
        {"name": "not_canonical", "payload": t0["payload"].replace('"v":1}', '"v":1 }'), "signature": b64u(bytes(sig)), "result": "not_canonical"},
    ]
    # padded_base64 only differs from valid if the encoding has padding; 64 bytes always does.
    assert signatures[7]["signature"].endswith("=")
    assert "+" in signatures[8]["signature"] or "/" in signatures[8]["signature"]

    doc = {
        "version": 1,
        "about": "Test vectors for the HikaShop POS signing module, profile v1. See README.md.",
        "genesis_hash": "0" * 64,
        "key": {"algorithm": "ES256", "spki": spki, "fingerprint": spki_fp},
        "canonical": canonical,
        "invalid": [{"name": n, "input": t} for n, t in INVALID],
        "not_canonical": [{"name": n, "text": t} for n, t in NOT_CANONICAL],
        "chain": chain,
        "signatures": signatures,
    }
    with open(out_path, "w", encoding="utf-8", newline="\n") as f:
        json.dump(doc, f, ensure_ascii=True, indent=2)
        f.write("\n")
    print(f"wrote {out_path}: {len(canonical)} canonical, {len(INVALID)} invalid, "
          f"{len(NOT_CANONICAL)} not canonical, {len(chain)} chained, {len(signatures)} signatures")

if __name__ == "__main__":
    sys.exit(main())
