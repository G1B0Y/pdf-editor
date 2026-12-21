import { PDFArray, PDFDict, PDFHexString, PDFName, PDFNumber, PDFRawStream, PDFStream, PDFString, type PDFDocument, type PDFObject } from "pdf-lib";
import { hash6 } from "../lib/decrypt";
import { aesEncryptRaw, concat } from "../lib/crypto";
import type { Permissions, Security } from "../pages/types";

/**
 * Protects a PDF with the standard security handler, revision 6 (PDF 2.0): AES with 256-bit keys,
 * a password to open it and/or limits on what can be done with it. Every string and stream is
 * encrypted with one random file key; each password unlocks that key.
 */

const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));

/** Passwords are UTF-8, normalised, at most 127 bytes (a simplified SASLprep, as readers do it). */
export function passwordBytes(pw: string) {
  return new TextEncoder().encode(pw.normalize("NFKC")).subarray(0, 127);
}

/**
 * The /P flags. Bits 7–8 and 13–32 must be set, 1–2 clear; accessibility (bit 10) is always
 * allowed so screen readers keep working.
 */
export function permissionFlags(p: Permissions | null): number {
  if (!p) return -4; // everything allowed
  let bits = 0xfffff0c0 | (1 << 9);
  if (p.print !== "none") bits |= 1 << 2;
  if (p.print === "high") bits |= 1 << 11;
  if (p.edit) bits |= 1 << 3;
  if (p.copy) bits |= 1 << 4;
  if (p.annotate) bits |= 1 << 5;
  if (p.fillForms || p.annotate) bits |= 1 << 8;
  if (p.assemble) bits |= 1 << 10;
  return bits | 0; // as a signed 32-bit number, the way PDF writes it
}

/** What /P allows, read back (for showing a file's limits). */
export function readPermissions(P: number): Permissions {
  const on = (bit: number) => (P & (1 << (bit - 1))) !== 0;
  return {
    print: on(3) ? (on(12) ? "high" : "low") : "none",
    edit: on(4),
    copy: on(5),
    annotate: on(6),
    fillForms: on(9),
    assemble: on(11),
  };
}

const ZERO_IV = new Uint8Array(16);

/** Algorithms 8 and 9: /U, /UE, /O and /OE for a file key. */
export async function passwordEntries(fileKey: Uint8Array, user: string, owner: string) {
  const u = passwordBytes(user);
  const uSalts = random(16);
  const U = concat(await hash6(u, uSalts.subarray(0, 8), new Uint8Array(), 6), uSalts);
  const UE = await aesEncryptRaw(await hash6(u, uSalts.subarray(8, 16), new Uint8Array(), 6), ZERO_IV, fileKey);
  const o = passwordBytes(owner);
  const oSalts = random(16);
  const O = concat(await hash6(o, oSalts.subarray(0, 8), U, 6), oSalts);
  const OE = await aesEncryptRaw(await hash6(o, oSalts.subarray(8, 16), U, 6), ZERO_IV, fileKey);
  return { U, UE, O, OE };
}

/** Algorithm 10: /Perms, the flags sealed with the file key so they cannot be changed unseen. */
export async function permsEntry(fileKey: Uint8Array, P: number) {
  const block = new Uint8Array(16);
  new DataView(block.buffer).setInt32(0, P, true);
  block.set([0xff, 0xff, 0xff, 0xff], 4);
  block.set([0x54, 0x61, 0x64, 0x62], 8); // "T" (metadata encrypted) and "adb"
  block.set(random(4), 12);
  // One block of AES-ECB is one block of AES-CBC with a zero IV.
  return aesEncryptRaw(fileKey, ZERO_IV, block);
}

/** AES-256-CBC with a random IV in front and PKCS#7 padding, as PDF stores encrypted data. */
async function encryptData(key: CryptoKey, data: Uint8Array) {
  const iv = random(16);
  const out = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-CBC", iv }, key, data as Uint8Array<ArrayBuffer>));
  return concat(iv, out);
}

const hex = (b: Uint8Array) => Array.from(b, (v) => v.toString(16).padStart(2, "0")).join("");

const isSignature = (d: PDFDict) => {
  const t = d.get(PDFName.of("Type"));
  return (t instanceof PDFName && t.asString() === "/Sig") || d.has(PDFName.of("ByteRange"));
};

/**
 * Encrypts the document in place. Call it last, once everything is drawn, embedded and flushed,
 * then save without object streams (so no plain object stream is written around encrypted objects).
 */
export async function encryptDocument(doc: PDFDocument, sec: Security) {
  const ctx = doc.context;
  const fileKey = random(32);
  const key = await crypto.subtle.importKey("raw", fileKey, { name: "AES-CBC" }, false, ["encrypt"]);
  const P = permissionFlags(sec.permissions);
  // With no owner password nobody can lift the limits: a random one nobody knows.
  const owner = sec.ownerPassword || hex(random(24));
  const { U, UE, O, OE } = await passwordEntries(fileKey, sec.userPassword, owner);
  const Perms = await permsEntry(fileKey, P);

  const seen = new WeakSet<object>();
  async function walk(o: PDFObject): Promise<PDFObject> {
    if (o instanceof PDFString || o instanceof PDFHexString) return PDFHexString.of(hex(await encryptData(key, o.asBytes())));
    if (seen.has(o)) return o;
    if (o instanceof PDFArray) {
      seen.add(o);
      for (let i = 0; i < o.size(); i++) o.set(i, await walk(o.get(i)));
    } else if (o instanceof PDFDict) {
      seen.add(o);
      // A signature's /Contents is never encrypted: it is written after the file is.
      const sig = isSignature(o);
      for (const [k, v] of o.entries()) if (!(sig && k.asString() === "/Contents")) o.set(k, await walk(v));
    }
    return o;
  }

  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (obj instanceof PDFStream) {
      await walk(obj.dict);
      const contents = obj instanceof PDFRawStream ? obj.contents : obj.getContents();
      ctx.assign(ref, PDFRawStream.of(obj.dict, await encryptData(key, contents)));
    } else {
      const next = await walk(obj);
      if (next !== obj) ctx.assign(ref, next);
    }
  }

  const str = (b: Uint8Array) => PDFHexString.of(hex(b));
  const filter = ctx.obj({ CFM: "AESV3", AuthEvent: "DocOpen", Length: 32 });
  const encrypt = ctx.obj({
    Filter: "Standard",
    V: 5,
    R: 6,
    Length: 256,
    CF: { StdCF: filter },
    StmF: "StdCF",
    StrF: "StdCF",
    P: PDFNumber.of(P),
    EncryptMetadata: true,
  });
  encrypt.set(PDFName.of("O"), str(O));
  encrypt.set(PDFName.of("U"), str(U));
  encrypt.set(PDFName.of("OE"), str(OE));
  encrypt.set(PDFName.of("UE"), str(UE));
  encrypt.set(PDFName.of("Perms"), str(Perms));
  ctx.trailerInfo.Encrypt = ctx.register(encrypt);
  const id = str(random(16));
  ctx.trailerInfo.ID = ctx.obj([id, id]);
}
