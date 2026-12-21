import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFObject,
  PDFObjectStreamParser,
  PDFParser,
  PDFRawStream,
  PDFRef,
  PDFString,
  PDFXRefStreamParser,
  ParseSpeeds,
} from "pdf-lib";
import { aesDecrypt, aesEncryptRaw, concat, md5, rc4, sha } from "./crypto";

/**
 * Opens an encrypted PDF (standard security handler, RC4 or AES of 40 to 256 bits) as a plain one,
 * so pdf-lib can copy its pages. pdf.js shows such files on its own; pdf-lib cannot read them.
 *
 * With no password this works for files that only restrict what can be done with them (the usual
 * "owner password" of bank statements and official forms). Files that need a password to open take
 * the one the person typed, be it the user or the owner password.
 */

export class WrongPasswordError extends Error {
  constructor() {
    super("wrong password");
    this.name = "WrongPasswordError";
  }
}

const PAD = new Uint8Array([
  0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08, 0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e,
  0x80, 0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
]);

type Method = "none" | "rc4" | "aes128" | "aes256";

type Handler = {
  key: Uint8Array;
  strings: Method;
  streams: Method;
  encryptMetadata: boolean;
};

const bytesOf = (o: PDFObject | undefined) =>
  o instanceof PDFString || o instanceof PDFHexString ? o.asBytes() : new Uint8Array();
const num = (o: PDFObject | undefined, fallback: number) => (o instanceof PDFNumber ? o.asNumber() : fallback);

function legacyPassword(pw: string) {
  // Passwords before AES-256 are Latin-1, padded or cut to 32 bytes.
  const b = new Uint8Array(32);
  const chars = [...pw].map((c) => c.charCodeAt(0) & 255).slice(0, 32);
  b.set(chars);
  b.set(PAD.subarray(0, 32 - chars.length), chars.length);
  return b;
}

function le32(n: number) {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setInt32(0, n, true);
  return b;
}

/** Algorithm 2: the file key from a user password (revisions 2 to 4). */
function legacyKey(pw: Uint8Array, d: { O: Uint8Array; P: number; id: Uint8Array; R: number; n: number; encryptMetadata: boolean }) {
  let h = md5(concat(pw, d.O.subarray(0, 32), le32(d.P), d.id, d.R >= 4 && !d.encryptMetadata ? new Uint8Array([255, 255, 255, 255]) : new Uint8Array()));
  if (d.R >= 3) for (let i = 0; i < 50; i++) h = md5(h.subarray(0, d.n));
  return h.subarray(0, d.n);
}

/** Algorithms 4 and 5: whether a key opens the file, checked against /U. */
function legacyCheck(key: Uint8Array, U: Uint8Array, id: Uint8Array, R: number) {
  if (R === 2) return rc4(key, PAD).every((v, i) => v === U[i]);
  let x = rc4(key, md5(concat(PAD, id)));
  for (let i = 1; i <= 19; i++) x = rc4(key.map((k) => k ^ i), x);
  return x.subarray(0, 16).every((v, i) => v === U[i]);
}

/** Algorithm 7: the user password hidden in /O, from the owner password. */
function userFromOwner(owner: Uint8Array, O: Uint8Array, R: number, n: number) {
  let h = md5(owner);
  if (R >= 3) for (let i = 0; i < 50; i++) h = md5(h);
  const key = h.subarray(0, n);
  if (R === 2) return rc4(key, O.subarray(0, 32));
  let x = O.subarray(0, 32);
  for (let i = 19; i >= 0; i--) x = rc4(key.map((k) => k ^ i), x);
  return x;
}

/** Algorithm 2.B (revision 6): the iterated hash; revision 5 used plain SHA-256. */
export async function hash6(pw: Uint8Array, salt: Uint8Array, udata: Uint8Array, R: number) {
  let k = await sha(256, concat(pw, salt, udata));
  if (R === 5) return k;
  for (let round = 0; ; round++) {
    const one = concat(pw, k, udata);
    const k1 = new Uint8Array(one.length * 64);
    for (let i = 0; i < 64; i++) k1.set(one, i * one.length);
    const e = await aesEncryptRaw(k.subarray(0, 16), k.subarray(16, 32), k1);
    let sum = 0;
    for (let i = 0; i < 16; i++) sum += e[i];
    k = await sha(([256, 384, 512] as const)[sum % 3], e);
    if (round >= 63 && e[e.length - 1] <= round - 31) break;
  }
  return k.subarray(0, 32);
}

async function aes256Key(password: string, d: { O: Uint8Array; U: Uint8Array; OE: Uint8Array; UE: Uint8Array; R: number }) {
  const pw = new TextEncoder().encode(password.normalize("NFKC")).subarray(0, 127);
  const U = d.U.subarray(0, 48);
  const zero = new Uint8Array(16);
  const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);
  if (same(await hash6(pw, d.O.subarray(32, 40), U, d.R), d.O.subarray(0, 32))) {
    return aesDecrypt(await hash6(pw, d.O.subarray(40, 48), U, d.R), zero, d.OE.subarray(0, 32), false);
  }
  if (same(await hash6(pw, d.U.subarray(32, 40), new Uint8Array(), d.R), d.U.subarray(0, 32))) {
    return aesDecrypt(await hash6(pw, d.U.subarray(40, 48), new Uint8Array(), d.R), zero, d.UE.subarray(0, 32), false);
  }
  return null;
}

function cryptMethod(enc: PDFDict, which: "StmF" | "StrF", V: number): Method {
  if (V < 4) return "rc4";
  const name = enc.lookup(PDFName.of(which));
  if (!(name instanceof PDFName) || name.asString() === "/Identity") return "none";
  const cf = enc.lookup(PDFName.of("CF"));
  const filter = cf instanceof PDFDict ? cf.lookup(name) : undefined;
  const cfm = filter instanceof PDFDict ? filter.lookup(PDFName.of("CFM")) : undefined;
  const m = cfm instanceof PDFName ? cfm.asString() : "/None";
  return m === "/V2" ? "rc4" : m === "/AESV2" ? "aes128" : m === "/AESV3" ? "aes256" : "none";
}

async function makeHandler(enc: PDFDict, ids: PDFObject | undefined, password: string): Promise<Handler> {
  const filter = enc.lookup(PDFName.of("Filter"));
  if (!(filter instanceof PDFName) || filter.asString() !== "/Standard") throw new Error("unsupported security handler");
  const V = num(enc.lookup(PDFName.of("V")), 0);
  const R = num(enc.lookup(PDFName.of("R")), 2);
  const O = bytesOf(enc.lookup(PDFName.of("O")));
  const U = bytesOf(enc.lookup(PDFName.of("U")));
  const P = num(enc.lookup(PDFName.of("P")), -1);
  const em = enc.lookup(PDFName.of("EncryptMetadata"));
  const encryptMetadata = !(em && em.toString() === "false");
  const strings = cryptMethod(enc, "StrF", V);
  const streams = cryptMethod(enc, "StmF", V);

  if (R >= 5) {
    const key = await aes256Key(password, {
      O,
      U,
      R,
      OE: bytesOf(enc.lookup(PDFName.of("OE"))),
      UE: bytesOf(enc.lookup(PDFName.of("UE"))),
    });
    if (!key) throw new WrongPasswordError();
    return { key, strings, streams, encryptMetadata };
  }

  const id = ids instanceof PDFArray ? bytesOf(ids.lookup(0)) : new Uint8Array();
  const n = R === 2 ? 5 : Math.max(5, Math.min(16, num(enc.lookup(PDFName.of("Length")), 40) / 8));
  const d = { O, P, id, R, n, encryptMetadata };
  for (const pw of [legacyPassword(password), userFromOwner(legacyPassword(password), O, R, n)]) {
    const key = legacyKey(pw, d);
    if (legacyCheck(key, U, id, R)) return { key, strings, streams, encryptMetadata };
  }
  throw new WrongPasswordError();
}

async function decryptBytes(h: Handler, method: Method, ref: PDFRef, data: Uint8Array) {
  if (method === "none") return data;
  if (method === "aes256") return data.length < 16 ? new Uint8Array() : aesDecrypt(h.key, data.subarray(0, 16), data.subarray(16));
  const salt = method === "aes128" ? new Uint8Array([0x73, 0x41, 0x6c, 0x54]) : new Uint8Array();
  const objKey = md5(
    concat(h.key, new Uint8Array([ref.objectNumber & 255, (ref.objectNumber >> 8) & 255, (ref.objectNumber >> 16) & 255, ref.generationNumber & 255, (ref.generationNumber >> 8) & 255]), salt),
  ).subarray(0, Math.min(h.key.length + 5, 16));
  if (method === "rc4") return rc4(objKey, data);
  return data.length < 16 ? new Uint8Array() : aesDecrypt(objKey, data.subarray(0, 16), data.subarray(16));
}

const hex = (b: Uint8Array) => Array.from(b, (v) => v.toString(16).padStart(2, "0")).join("");

/** Decrypts the strings inside an object, in place where it can, and returns the object to keep. */
async function decryptValue(h: Handler, ref: PDFRef, o: PDFObject): Promise<PDFObject> {
  if (o instanceof PDFString || o instanceof PDFHexString) {
    return PDFHexString.of(hex(await decryptBytes(h, h.strings, ref, o.asBytes())));
  }
  if (o instanceof PDFArray) {
    for (let i = 0; i < o.size(); i++) o.set(i, await decryptValue(h, ref, o.get(i)));
    return o;
  }
  if (o instanceof PDFDict) {
    for (const [k, v] of o.entries()) o.set(k, await decryptValue(h, ref, v));
    return o;
  }
  return o;
}

const typeOf = (d: PDFDict) => {
  const t = d.lookup(PDFName.of("Type"));
  return t instanceof PDFName ? t.asString() : "";
};

/**
 * Loads an encrypted PDF without its encryption. Throws WrongPasswordError when the password
 * (empty unless given) does not open it.
 */
export async function loadDecrypted(bytes: Uint8Array, password = ""): Promise<PDFDocument> {
  // A first read finds the encryption dictionary and the file ID in the trailer.
  const probe = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false, parseSpeed: ParseSpeeds.Fastest });
  const encRef = probe.context.trailerInfo.Encrypt;
  const enc = encRef instanceof PDFRef ? probe.context.lookup(encRef) : encRef;
  if (!(enc instanceof PDFDict)) return probe;
  const h = await makeHandler(enc, probe.context.trailerInfo.ID, password);

  // A second read decrypts every object as it is read, object streams included, since their
  // contents can only be parsed once decrypted.
  const parser = PDFParser.forBytesWithOptions(bytes, ParseSpeeds.Fastest, false, false);
  const p = parser as unknown as {
    context: PDFDocument["context"];
    parseIndirectObjectHeader(): PDFRef;
    skipWhitespaceAndComments(): void;
    parseObject(): PDFObject;
    matchKeyword(k: number[]): boolean;
    shouldWaitForTick: () => boolean;
    parseIndirectObject(): Promise<PDFRef>;
  };
  const ENDOBJ = [...'endobj'].map((c) => c.charCodeAt(0));
  p.parseIndirectObject = async function () {
    const ref = this.parseIndirectObjectHeader();
    this.skipWhitespaceAndComments();
    let object = this.parseObject();
    this.skipWhitespaceAndComments();
    this.matchKeyword(ENDOBJ);
    const isEncryptDict = encRef instanceof PDFRef && ref.objectNumber === encRef.objectNumber;
    if (object instanceof PDFRawStream) {
      const type = typeOf(object.dict);
      if (type === "/XRef") {
        PDFXRefStreamParser.forStream(object).parseIntoContext();
        return ref;
      }
      const plainMetadata = type === "/Metadata" && !h.encryptMetadata;
      const contents = plainMetadata ? object.contents : await decryptBytes(h, h.streams, ref, object.contents);
      await decryptValue(h, ref, object.dict);
      object = PDFRawStream.of(object.dict, contents);
      if (type === "/ObjStm") {
        await PDFObjectStreamParser.forStream(object as PDFRawStream, this.shouldWaitForTick).parseIntoContext();
        return ref;
      }
    } else if (!isEncryptDict) {
      object = await decryptValue(h, ref, object);
    }
    this.context.assign(ref, object);
    return ref;
  };
  const context = await parser.parseDocument();
  context.trailerInfo.Encrypt = undefined;
  if (encRef instanceof PDFRef) context.delete(encRef);
  const Ctor = PDFDocument as unknown as new (c: typeof context, ignoreEncryption: boolean, updateMetadata: boolean) => PDFDocument;
  return new Ctor(context, false, false);
}

/**
 * The document pdf-lib writes from: the file itself, or, when it is encrypted, a decrypted copy
 * opened with the password the person gave (none for files that only carry restrictions).
 */
export async function loadWritable(bytes: Uint8Array, password = ""): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (err) {
    // pdf-lib's errors are compiled for old browsers and fail `instanceof`: the message tells.
    if (/is encrypted/.test((err as Error)?.message ?? "")) return loadDecrypted(bytes, password);
    throw err;
  }
}
