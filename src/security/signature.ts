import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRef, PDFString, type PDFPage } from "pdf-lib";
import forge from "node-forge";

/**
 * Digital signatures (PAdES basic: a detached CMS signature over the whole file but its own
 * /Contents). Checking runs on WebCrypto, RSA and ECDSA; signing uses node-forge, loaded on demand.
 */

const asn1 = forge.asn1;
type Asn1 = forge.asn1.Asn1;

/* ---------- Reading certificates and CMS ---------- */

const OID = {
  signedData: "1.2.840.113549.1.7.2",
  contentType: "1.2.840.113549.1.9.3",
  messageDigest: "1.2.840.113549.1.9.4",
  signingTime: "1.2.840.113549.1.9.5",
  rsa: "1.2.840.113549.1.1.1",
  ec: "1.2.840.10045.2.1",
  cn: "2.5.4.3",
  o: "2.5.4.10",
  email: "1.2.840.113549.1.9.1",
};
const HASHES: Record<string, string> = {
  "1.3.14.3.2.26": "SHA-1",
  "2.16.840.1.101.3.4.2.1": "SHA-256",
  "2.16.840.1.101.3.4.2.2": "SHA-384",
  "2.16.840.1.101.3.4.2.3": "SHA-512",
  // Some signers name the signature algorithm where the digest should be.
  "1.2.840.113549.1.1.5": "SHA-1",
  "1.2.840.113549.1.1.11": "SHA-256",
  "1.2.840.113549.1.1.12": "SHA-384",
  "1.2.840.113549.1.1.13": "SHA-512",
};
const CURVES: Record<string, { name: string; size: number }> = {
  "1.2.840.10045.3.1.7": { name: "P-256", size: 32 },
  "1.3.132.0.34": { name: "P-384", size: 48 },
  "1.3.132.0.35": { name: "P-521", size: 66 },
};

const kids = (a: Asn1) => (Array.isArray(a.value) ? (a.value as Asn1[]) : []);
const oidOf = (a: Asn1 | undefined) => (a && a.type === asn1.Type.OID ? asn1.derToOid(a.value as string) : "");
const bin = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const str = (b: Uint8Array) => {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return s;
};
const ctx = (a: Asn1, tag: number) => a.tagClass === asn1.Class.CONTEXT_SPECIFIC && a.type === tag;

/** The readable part of a distinguished name: "Ana Díaz (Estudio Andino)". */
function nameOf(name: Asn1) {
  const parts: Record<string, string> = {};
  for (const set of kids(name))
    for (const atv of kids(set)) {
      const [k, v] = kids(atv);
      const oid = oidOf(k);
      if (v && typeof v.value === "string" && !parts[oid]) {
        // UTF8String needs decoding; the other string types are one byte a character.
        parts[oid] = v.type === asn1.Type.UTF8 ? forge.util.decodeUtf8(v.value) : v.value;
      }
    }
  const main = parts[OID.cn] || parts[OID.o] || parts[OID.email] || "";
  return { main, org: parts[OID.cn] && parts[OID.o] ? parts[OID.o] : "", email: parts[OID.email] ?? "", der: asn1.toDer(name).getBytes() };
}

type Cert = {
  serial: string;
  subject: ReturnType<typeof nameOf>;
  issuer: ReturnType<typeof nameOf>;
  notBefore: Date | null;
  notAfter: Date | null;
  spki: Uint8Array;
  keyAlg: string;
  curve: string;
};

function timeOf(a: Asn1 | undefined) {
  if (!a || typeof a.value !== "string") return null;
  try {
    return a.type === asn1.Type.UTCTIME ? asn1.utcTimeToDate(a.value) : asn1.generalizedTimeToDate(a.value);
  } catch {
    return null;
  }
}

function readCert(a: Asn1): Cert | null {
  const tbs = kids(a)[0];
  if (!tbs) return null;
  let f = kids(tbs);
  if (f[0] && ctx(f[0], 0)) f = f.slice(1);
  const [serial, , issuer, validity, subject, spki] = f;
  if (!spki) return null;
  const alg = kids(kids(spki)[0] ?? ({} as Asn1));
  return {
    serial: forge.util.bytesToHex(serial.value as string).replace(/^(00)+(?=.)/, ""),
    subject: nameOf(subject),
    issuer: nameOf(issuer),
    notBefore: timeOf(kids(validity)[0]),
    notAfter: timeOf(kids(validity)[1]),
    spki: bin(asn1.toDer(spki).getBytes()),
    keyAlg: oidOf(alg[0]),
    curve: oidOf(alg[1]),
  };
}

/** An ECDSA signature as WebCrypto wants it: r and s side by side, each the curve's size. */
function rawEcdsa(der: string, size: number) {
  const seq = asn1.fromDer(der);
  const out = new Uint8Array(size * 2);
  kids(seq).forEach((n, i) => {
    const b = bin(n.value as string);
    const trimmed = b.subarray(Math.max(0, b.length - size));
    out.set(trimmed, (i + 1) * size - trimmed.length);
  });
  return out;
}

async function digest(hash: string, data: Uint8Array) {
  return new Uint8Array(await crypto.subtle.digest(hash, data as BufferSource));
}

async function verifyWith(cert: Cert, hash: string, data: Uint8Array, signature: string): Promise<boolean | null> {
  if (cert.keyAlg === OID.rsa) {
    const key = await crypto.subtle.importKey("spki", cert.spki as BufferSource, { name: "RSASSA-PKCS1-v1_5", hash }, false, ["verify"]);
    return crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, bin(signature) as BufferSource, data as BufferSource);
  }
  const curve = CURVES[cert.curve];
  if (cert.keyAlg === OID.ec && curve) {
    const key = await crypto.subtle.importKey("spki", cert.spki as BufferSource, { name: "ECDSA", namedCurve: curve.name }, false, ["verify"]);
    return crypto.subtle.verify({ name: "ECDSA", hash }, key, rawEcdsa(signature, curve.size) as BufferSource, data as BufferSource);
  }
  return null;
}

/* ---------- Checking the signatures of a file ---------- */

export type SignatureCheck = {
  /** Who signed, as the certificate names them. */
  name: string;
  org: string;
  email: string;
  issuer: string;
  /** The certificate was made by its owner, not issued by an authority. */
  selfSigned: boolean;
  reason: string;
  location: string;
  date: Date | null;
  /**
   * valid: the file is as it was signed. later: the signed part is intact, and more was added after.
   * broken: the signed part changed, or the signature does not match. unknown: it cannot be checked here.
   */
  status: "valid" | "later" | "broken" | "unknown";
  /** The certificate had expired, or was not yet valid, when it signed. */
  expired: boolean;
};

function text(d: PDFDict, key: string) {
  const v = d.lookup(PDFName.of(key));
  return v instanceof PDFString || v instanceof PDFHexString ? v.decodeText() : "";
}

function pdfDateOf(s: string) {
  const m = /^D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?([Z+-])?(\d{2})?'?(\d{2})?/.exec(s);
  if (!m) return null;
  const [, y, mo = "01", d = "01", h = "00", mi = "00", se = "00", z, oh = "00", om = "00"] = m;
  const iso = `${y}-${mo}-${d}T${h}:${mi}:${se}${!z || z === "Z" ? "Z" : `${z}${oh}:${om}`}`;
  const t = new Date(iso);
  return Number.isNaN(t.getTime()) ? null : t;
}

async function checkOne(bytes: Uint8Array, sig: PDFDict, encrypted: boolean): Promise<SignatureCheck | null> {
  const br = sig.lookup(PDFName.of("ByteRange"));
  const contents = sig.lookup(PDFName.of("Contents"));
  if (!(br instanceof PDFArray) || !(contents instanceof PDFHexString || contents instanceof PDFString)) return null;
  const r = br.asArray().map((n) => (n instanceof PDFNumber ? n.asNumber() : -1));
  const base: SignatureCheck = {
    name: "",
    org: "",
    email: "",
    issuer: "",
    selfSigned: false,
    reason: encrypted ? "" : text(sig, "Reason"),
    location: encrypted ? "" : text(sig, "Location"),
    date: encrypted ? null : pdfDateOf(text(sig, "M")),
    status: "unknown",
    expired: false,
  };
  if (!encrypted) base.name = text(sig, "Name");
  if (r.length !== 4 || r.some((n) => n < 0) || r[0] + r[1] > r[2] || r[2] + r[3] > bytes.length) return { ...base, status: "broken" };
  const signed = new Uint8Array(r[1] + r[3]);
  signed.set(bytes.subarray(r[0], r[0] + r[1]));
  signed.set(bytes.subarray(r[2], r[2] + r[3]), r[1]);
  const later = r[2] + r[3] < bytes.length - 2 && /\S/.test(new TextDecoder("latin1").decode(bytes.subarray(r[2] + r[3])).replace(/%%EOF/, ""));

  let der = str(contents.asBytes());
  let cms: Asn1;
  try {
    cms = asn1.fromDer(der, { strict: false, parseAllBytes: false } as never);
    der = "";
  } catch {
    return { ...base, status: "broken" };
  }
  if (oidOf(kids(cms)[0]) !== OID.signedData) return base;
  const sd = kids(kids(cms)[1] ?? ({} as Asn1))[0];
  if (!sd) return base;
  const parts = kids(sd);
  const encap = parts[2];
  const certsNode = parts.find((p, i) => i > 2 && ctx(p, 0));
  const signerInfos = parts[parts.length - 1];
  const certs = (certsNode ? kids(certsNode) : []).map(readCert).filter((c): c is Cert => !!c);
  const si = kids(signerInfos)[0];
  if (!si || !certs.length) return base;

  const f = kids(si);
  const sid = f[1];
  const hash = HASHES[oidOf(kids(f[2])[0])];
  let i = 3;
  const attrs = f[i] && ctx(f[i], 0) ? f[i++] : null;
  i++; // the signature algorithm: the key says which
  const value = f[i]?.value as string | undefined;
  const serial = forge.util.bytesToHex((kids(sid)[1]?.value as string) ?? "").replace(/^(00)+(?=.)/, "");
  const cert = certs.find((c) => c.serial === serial) ?? certs[0];
  const info = {
    ...base,
    name: cert.subject.main || base.name,
    org: cert.subject.org,
    email: cert.subject.email,
    issuer: cert.issuer.main,
    selfSigned: cert.subject.der === cert.issuer.der,
  };
  if (!hash || !value) return info;

  // The signed content: what is inside the CMS (old adbe.pkcs7.sha1: a digest of the file) or the file itself.
  const eContent = kids(kids(encap)[1] ?? ({} as Asn1))[0];
  let content = signed;
  if (eContent && typeof eContent.value === "string") {
    content = bin(eContent.value);
    const fileDigest = await digest("SHA-1", signed);
    if (str(fileDigest) !== eContent.value) return { ...info, status: "broken" };
  }

  let toVerify = content;
  let signingTime: Date | null = null;
  if (attrs) {
    let md: string | null = null;
    for (const a of kids(attrs)) {
      const [k, vals] = kids(a);
      const first = kids(vals)[0];
      if (oidOf(k) === OID.messageDigest) md = (first?.value as string) ?? null;
      if (oidOf(k) === OID.signingTime) signingTime = timeOf(first);
    }
    if (md === null || md !== str(await digest(hash, content))) return { ...info, date: info.date ?? signingTime, status: "broken" };
    // What was signed is the attributes, as a SET.
    toVerify = bin(asn1.toDer(asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SET, true, kids(attrs))).getBytes());
  }
  const when = info.date ?? signingTime;
  let ok: boolean | null;
  try {
    ok = await verifyWith(cert, hash, toVerify, value);
  } catch {
    ok = null;
  }
  const at = when ?? new Date();
  const expired = !!(cert.notAfter && at > cert.notAfter) || !!(cert.notBefore && at < cert.notBefore);
  return { ...info, date: when, expired, status: ok === null ? "unknown" : !ok ? "broken" : later ? "later" : "valid" };
}

/** The signatures of a file, checked; none when it has none. */
export async function checkSignatures(bytes: Uint8Array): Promise<SignatureCheck[]> {
  // A quick look first: most files have no signature at all.
  const head = new TextDecoder("latin1").decode(bytes);
  if (!head.includes("/ByteRange")) return [];
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false });
  const out: SignatureCheck[] = [];
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFDict) || !obj.has(PDFName.of("ByteRange"))) continue;
    if (obj.lookup(PDFName.of("SubFilter")) === PDFName.of("ETSI.RFC3161")) continue;
    const c = await checkOne(bytes, obj, doc.isEncrypted).catch(() => null);
    if (c) out.push(c);
  }
  return out;
}

/* ---------- Signing ---------- */

/** A certificate and its private key, ready to sign. */
export type Signer = {
  name: string;
  key: forge.pki.rsa.PrivateKey;
  chain: forge.pki.Certificate[];
};

export class CertificateError extends Error {
  constructor(public reason: "password" | "nokey" | "unsupported" | "file") {
    super(reason);
    this.name = "CertificateError";
  }
}

/** Opens a .p12 / .pfx file. */
export function openP12(bytes: Uint8Array, password: string): Signer {
  let p12: forge.pkcs12.Pkcs12Pfx;
  try {
    p12 = forge.pkcs12.pkcs12FromAsn1(asn1.fromDer(str(bytes)), false, password);
  } catch (err) {
    const msg = String((err as Error)?.message ?? err);
    if (/Invalid password|MAC/i.test(msg)) throw new CertificateError("password");
    if (/OID is not RSA|not supported/i.test(msg)) throw new CertificateError("unsupported");
    throw new CertificateError(/password/i.test(msg) ? "password" : "file");
  }
  const bags = (type: string) => p12.getBags({ bagType: type })[type] ?? [];
  const keyBag = [...bags(forge.pki.oids.pkcs8ShroudedKeyBag), ...bags(forge.pki.oids.keyBag)].find((b) => b.key);
  const certs = bags(forge.pki.oids.certBag).flatMap((b) => (b.cert ? [b.cert] : []));
  if (!keyBag?.key || !certs.length) throw new CertificateError("nokey");
  const key = keyBag.key as forge.pki.rsa.PrivateKey;
  // The signer's own certificate first: the one whose public key matches the private key.
  const mine = certs.find((c) => (c.publicKey as forge.pki.rsa.PublicKey).n?.equals(key.n)) ?? certs[0];
  const chain = [mine, ...certs.filter((c) => c !== mine)];
  const cn = mine.subject.getField("CN")?.value ?? mine.subject.getField("O")?.value ?? "";
  return { name: forge.util.decodeUtf8(cn) || cn, key, chain };
}

/** A certificate made here, signed by its own key: for signing without an authority. */
export async function makeSigner(who: { name: string; email?: string; org?: string }): Promise<Signer> {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  const key = forge.pki.privateKeyFromAsn1(asn1.fromDer(str(pkcs8))) as forge.pki.rsa.PrivateKey;
  const cert = forge.pki.createCertificate();
  cert.publicKey = forge.pki.setRsaPublicKey(key.n, key.e);
  cert.serialNumber = "01" + forge.util.bytesToHex(forge.random.getBytesSync(15));
  const now = new Date();
  cert.validity.notBefore = new Date(now.getTime() - 60_000);
  cert.validity.notAfter = new Date(now.getFullYear() + 5, now.getMonth(), now.getDate());
  const attrs: forge.pki.CertificateField[] = [{ shortName: "CN", value: who.name, valueTagClass: asn1.Type.UTF8 as never }];
  if (who.org) attrs.push({ shortName: "O", value: who.org, valueTagClass: asn1.Type.UTF8 as never });
  if (who.email) attrs.push({ name: "emailAddress", value: who.email });
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.setExtensions([
    { name: "basicConstraints", cA: false },
    { name: "keyUsage", digitalSignature: true, nonRepudiation: true },
    { name: "extKeyUsage", emailProtection: true },
  ]);
  cert.sign(key, forge.md.sha256.create());
  return { name: who.name, key, chain: [cert] };
}

/** The certificate and key in a .p12 file, locked with a password, to sign again another day. */
export function signerToP12(s: Signer, password: string) {
  const p12 = forge.pkcs12.toPkcs12Asn1(s.key, s.chain, password, { algorithm: "aes256", friendlyName: s.name });
  return bin(asn1.toDer(p12).getBytes());
}

/** Room for the signature in the file: 8 KB holds a chain of a few certificates. */
const SIG_BYTES = 8192;
const RANGE_PLACEHOLDER = 9_999_999_999;

export type SignOptions = {
  signer: Signer;
  reason?: string;
  location?: string;
  /** Where the signature shows, in PDF coordinates of the page; none for an invisible signature. */
  widget?: { page: PDFPage; rect: [number, number, number, number] };
  date?: Date;
};

const pdfDate = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `D:${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
};

/**
 * Adds an empty signature to the document: a field, its widget, and a signature dictionary with
 * room for the signature. The file is then saved without object streams and finished by `fillSignature`.
 */
export function addSignatureField(doc: PDFDocument, o: SignOptions) {
  const c = doc.context;
  const sig = c.obj({
    Type: "Sig",
    Filter: "Adobe.PPKLite",
    SubFilter: "adbe.pkcs7.detached",
    ByteRange: [0, RANGE_PLACEHOLDER, RANGE_PLACEHOLDER, RANGE_PLACEHOLDER],
  });
  sig.set(PDFName.of("Contents"), PDFHexString.of("0".repeat(SIG_BYTES * 2)));
  sig.set(PDFName.of("M"), PDFString.of(pdfDate(o.date ?? new Date())));
  sig.set(PDFName.of("Name"), PDFHexString.fromText(o.signer.name));
  if (o.reason) sig.set(PDFName.of("Reason"), PDFHexString.fromText(o.reason));
  if (o.location) sig.set(PDFName.of("Location"), PDFHexString.fromText(o.location));
  const sigRef = c.register(sig);

  const page = o.widget?.page ?? doc.getPage(0);
  const rect = o.widget?.rect ?? [0, 0, 0, 0];
  const [x0, y0, x1, y1] = rect;
  const ap = c.register(c.stream("", { Type: "XObject", Subtype: "Form", BBox: [0, 0, Math.abs(x1 - x0), Math.abs(y1 - y0)], Resources: {} }));
  // The field's name must be unique in the form.
  const fieldName = `Firma ${Date.now().toString(36)}`;
  const widget = c.obj({ Type: "Annot", Subtype: "Widget", FT: "Sig", Rect: rect, F: 132, P: page.ref, AP: { N: ap } });
  widget.set(PDFName.of("T"), PDFHexString.fromText(fieldName));
  widget.set(PDFName.of("V"), sigRef);
  const widgetRef = c.register(widget);
  page.node.addAnnot(widgetRef);

  const catalog = doc.catalog;
  let form = catalog.lookup(PDFName.of("AcroForm"));
  if (!(form instanceof PDFDict)) {
    form = c.obj({ Fields: [] });
    catalog.set(PDFName.of("AcroForm"), c.register(form as PDFDict));
  }
  const f = form as PDFDict;
  let fields = f.lookup(PDFName.of("Fields"));
  if (!(fields instanceof PDFArray)) {
    fields = c.obj([]);
    f.set(PDFName.of("Fields"), fields as PDFArray);
  }
  (fields as PDFArray).push(widgetRef as PDFRef);
  // Signatures exist, and the file is only appended to from now on.
  f.set(PDFName.of("SigFlags"), PDFNumber.of(3));
}

function indexOf(hay: Uint8Array, needle: string, from = 0) {
  const n = new TextEncoder().encode(needle);
  outer: for (let i = from; i <= hay.length - n.length; i++) {
    for (let j = 0; j < n.length; j++) if (hay[i + j] !== n[j]) continue outer;
    return i;
  }
  return -1;
}

/** Writes the byte range and the signature into a file saved with an empty signature. */
export function fillSignature(file: Uint8Array, signer: Signer, date = new Date()) {
  const bytes = file.slice();
  const placeholder = `${RANGE_PLACEHOLDER} ${RANGE_PLACEHOLDER} ${RANGE_PLACEHOLDER}`;
  const at = indexOf(bytes, placeholder);
  if (at < 0) throw new Error("No hay lugar para la firma");
  const rangeStart = bytes.lastIndexOf(0x5b, at); // [
  const rangeEnd = bytes.indexOf(0x5d, at); // ]
  // The hole: the hex string of zeros, from "<" to ">" inclusive.
  const lt = indexOf(bytes, "<" + "0".repeat(64), rangeEnd);
  if (lt < 0) throw new Error("No hay lugar para la firma");
  const gt = bytes.indexOf(0x3e, lt); // >
  const range = [0, lt, gt + 1, bytes.length - gt - 1];
  const text = `[${range.join(" ")}]`;
  const width = rangeEnd - rangeStart + 1;
  if (text.length > width) throw new Error("No hay lugar para la firma");
  bytes.set(new TextEncoder().encode(text.padEnd(width, " ")), rangeStart);

  const signed = new Uint8Array(range[1] + range[3]);
  signed.set(bytes.subarray(0, range[1]));
  signed.set(bytes.subarray(range[2]), range[1]);

  const p7 = forge.pkcs7.createSignedData();
  p7.content = forge.util.createBuffer(str(signed));
  for (const cert of signer.chain) p7.addCertificate(cert);
  p7.addSigner({
    key: signer.key,
    certificate: signer.chain[0],
    digestAlgorithm: forge.pki.oids.sha256,
    authenticatedAttributes: [
      { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
      { type: forge.pki.oids.messageDigest },
      { type: forge.pki.oids.signingTime, value: date as never },
    ],
  });
  p7.sign({ detached: true });
  const der = asn1.toDer(p7.toAsn1()).getBytes();
  const hex = forge.util.bytesToHex(der);
  if (hex.length > gt - lt - 1) throw new Error("La firma no cabe");
  bytes.set(new TextEncoder().encode(hex), lt + 1);
  return bytes;
}
