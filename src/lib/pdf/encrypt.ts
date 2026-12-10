import { t } from "@/lib/i18n";
/**
 * PDF password protection: Standard Security Handler, revision 6 (AES-256, ISO 32000-2).
 *
 * pdf-lib has no encryption support, so this module implements the published
 * algorithms (7.6.4.3.3 Algorithm 2.B, 7.6.4.4.7–10) with Web Crypto. The output is
 * verified in tests/encrypt.test.ts by opening it with PDF.js: it opens with the
 * password, its text is readable, and it refuses to open without it.
 *
 * Must be called after all drawing is done. It flushes pdf-lib's pending embeds,
 * then encrypts every string and stream in the document in place. Save with
 * `useObjectStreams: false` afterwards.
 */
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFObject,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
} from "pdf-lib";

const subtle = () => {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error(t("err.noCrypto"));
  return s;
};

function randomBytes(n: number): Uint8Array {
  const b = new Uint8Array(n);
  globalThis.crypto.getRandomValues(b);
  return b;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const len = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

async function sha(alg: "SHA-256" | "SHA-384" | "SHA-512", data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await subtle().digest(alg, data as BufferSource));
}

/** AES-CBC with PKCS#7 padding (Web Crypto default). */
async function aesCbc(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const k = await subtle().importKey("raw", key as BufferSource, { name: "AES-CBC" }, false, ["encrypt"]);
  return new Uint8Array(await subtle().encrypt({ name: "AES-CBC", iv: iv as BufferSource }, k, data as BufferSource));
}

/** AES-CBC without padding: input must be a multiple of 16; drop Web Crypto's padding block. */
async function aesCbcNoPad(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  if (data.length % 16 !== 0) throw new Error("AES no-padding input must be block aligned");
  const enc = await aesCbc(key, iv, data);
  return enc.subarray(0, data.length);
}

export function preparePassword(password: string): Uint8Array {
  // SASLprep is approximated with NFKC normalisation; identical for ASCII passwords.
  const bytes = new TextEncoder().encode(password.normalize("NFKC"));
  return bytes.subarray(0, 127);
}

/** ISO 32000-2 Algorithm 2.B: computing a hash (revision 6). */
export async function hashR6(password: Uint8Array, salt: Uint8Array, udata: Uint8Array): Promise<Uint8Array> {
  let k = await sha("SHA-256", concat(password, salt, udata));
  let i = 0;
  for (;;) {
    const block = concat(password, k, udata);
    const k1 = new Uint8Array(block.length * 64);
    for (let j = 0; j < 64; j++) k1.set(block, j * block.length);
    const e = await aesCbcNoPad(k.subarray(0, 16), k.subarray(16, 32), k1);
    let sum = 0;
    for (let j = 0; j < 16; j++) sum += e[j];
    const mod = sum % 3;
    k = await sha(mod === 0 ? "SHA-256" : mod === 1 ? "SHA-384" : "SHA-512", e);
    i++;
    if (i >= 64 && e[e.length - 1] <= i - 32) break;
  }
  return k.subarray(0, 32);
}

export interface EncryptionKeys {
  fileKey: Uint8Array;
  U: Uint8Array;
  UE: Uint8Array;
  O: Uint8Array;
  OE: Uint8Array;
  Perms: Uint8Array;
  P: number;
}

export async function computeKeys(userPassword: string, ownerPassword: string, permissions = -4): Promise<EncryptionKeys> {
  const fileKey = randomBytes(32);
  const zeroIv = new Uint8Array(16);
  const up = preparePassword(userPassword);
  const op = preparePassword(ownerPassword);

  const uvs = randomBytes(8);
  const uks = randomBytes(8);
  const U = concat(await hashR6(up, uvs, new Uint8Array(0)), uvs, uks);
  const UE = await aesCbcNoPad(await hashR6(up, uks, new Uint8Array(0)), zeroIv, fileKey);

  const ovs = randomBytes(8);
  const oks = randomBytes(8);
  const O = concat(await hashR6(op, ovs, U), ovs, oks);
  const OE = await aesCbcNoPad(await hashR6(op, oks, U), zeroIv, fileKey);

  const perms = new Uint8Array(16);
  const p = permissions >>> 0;
  perms[0] = p & 0xff;
  perms[1] = (p >>> 8) & 0xff;
  perms[2] = (p >>> 16) & 0xff;
  perms[3] = (p >>> 24) & 0xff;
  perms[4] = perms[5] = perms[6] = perms[7] = 0xff;
  perms[8] = "T".charCodeAt(0); // EncryptMetadata true
  perms[9] = "a".charCodeAt(0);
  perms[10] = "d".charCodeAt(0);
  perms[11] = "b".charCodeAt(0);
  perms.set(randomBytes(4), 12);
  // AES-256-ECB of a single block == CBC with a zero IV, no padding.
  const Perms = await aesCbcNoPad(fileKey, zeroIv, perms);

  return { fileKey, U, UE, O, OE, Perms, P: permissions };
}

async function encryptData(fileKey: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const iv = randomBytes(16);
  return concat(iv, await aesCbc(fileKey, iv, data));
}

function toHex(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += b.toString(16).padStart(2, "0");
  return s;
}

async function encryptValue(obj: PDFObject, key: Uint8Array): Promise<PDFObject> {
  if (obj instanceof PDFString || obj instanceof PDFHexString) {
    return PDFHexString.of(toHex(await encryptData(key, obj.asBytes())));
  }
  if (obj instanceof PDFArray) {
    for (let i = 0; i < obj.size(); i++) obj.set(i, await encryptValue(obj.get(i), key));
    return obj;
  }
  if (obj instanceof PDFDict) {
    for (const [k, v] of obj.entries()) obj.set(k, await encryptValue(v, key));
    return obj;
  }
  return obj;
}

export async function encryptPdfDocument(doc: PDFDocument, userPassword: string, ownerPassword: string) {
  await doc.flush();
  const ctx = doc.context;
  const keys = await computeKeys(userPassword, ownerPassword);

  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (obj instanceof PDFStream) {
      const dict = obj.dict;
      const type = dict.get(PDFName.of("Type"));
      if (type?.toString() === "/XRef") continue;
      const contents = obj.getContents();
      await encryptValue(dict, keys.fileKey);
      const encrypted = await encryptData(keys.fileKey, contents);
      const stream = PDFRawStream.of(dict, encrypted);
      dict.set(PDFName.of("Length"), PDFNumber.of(encrypted.length));
      ctx.assign(ref as PDFRef, stream);
    } else {
      const enc = await encryptValue(obj, keys.fileKey);
      if (enc !== obj) ctx.assign(ref as PDFRef, enc);
    }
  }

  const hex = (b: Uint8Array) => PDFHexString.of(toHex(b));
  const encryptDict = ctx.obj({
    Filter: "Standard",
    V: 5,
    R: 6,
    Length: 256,
    StmF: "StdCF",
    StrF: "StdCF",
    P: keys.P,
    EncryptMetadata: true,
  }) as PDFDict;
  encryptDict.set(
    PDFName.of("CF"),
    ctx.obj({ StdCF: { AuthEvent: "DocOpen", CFM: "AESV3", Length: 32 } }),
  );
  encryptDict.set(PDFName.of("O"), hex(keys.O));
  encryptDict.set(PDFName.of("U"), hex(keys.U));
  encryptDict.set(PDFName.of("OE"), hex(keys.OE));
  encryptDict.set(PDFName.of("UE"), hex(keys.UE));
  encryptDict.set(PDFName.of("Perms"), hex(keys.Perms));
  ctx.trailerInfo.Encrypt = ctx.register(encryptDict);
  const id = hex(randomBytes(16));
  ctx.trailerInfo.ID = ctx.obj([id, id]);
}
