/**
 * The ciphers PDF encryption uses. MD5 and RC4 are not in Web Crypto, so they are written here;
 * AES and SHA-2 come from the browser.
 */

/* ---------------- MD5 (RFC 1321) ---------------- */

const S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
const K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0);

export function md5(data: Uint8Array): Uint8Array {
  const len = data.length;
  const padded = new Uint8Array(((len + 8) >> 6) * 64 + 64);
  padded.set(data);
  padded[len] = 0x80;
  const bits = len * 8;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, bits >>> 0, true);
  view.setUint32(padded.length - 4, Math.floor(bits / 2 ** 32), true);
  let a0 = 0x67452301,
    b0 = 0xefcdab89,
    c0 = 0x98badcfe,
    d0 = 0x10325476;
  const M = new Uint32Array(16);
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) M[i] = view.getUint32(off + i * 4, true);
    let a = a0,
      b = b0,
      c = c0,
      d = d0;
    for (let i = 0; i < 64; i++) {
      let f: number, g: number;
      if (i < 16) {
        f = (b & c) | (~b & d);
        g = i;
      } else if (i < 32) {
        f = (d & b) | (~d & c);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        f = b ^ c ^ d;
        g = (3 * i + 5) % 16;
      } else {
        f = c ^ (b | ~d);
        g = (7 * i) % 16;
      }
      const tmp = d;
      d = c;
      c = b;
      const x = (a + f + K[i] + M[g]) >>> 0;
      const s = S[(i >> 4) * 4 + (i % 4)];
      b = (b + ((x << s) | (x >>> (32 - s)))) >>> 0;
      a = tmp;
    }
    a0 = (a0 + a) >>> 0;
    b0 = (b0 + b) >>> 0;
    c0 = (c0 + c) >>> 0;
    d0 = (d0 + d) >>> 0;
  }
  const out = new Uint8Array(16);
  const ov = new DataView(out.buffer);
  [a0, b0, c0, d0].forEach((v, i) => ov.setUint32(i * 4, v, true));
  return out;
}

/* ---------------- RC4 ---------------- */

export function rc4(key: Uint8Array, data: Uint8Array): Uint8Array {
  const s = new Uint8Array(256);
  for (let i = 0; i < 256; i++) s[i] = i;
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
  }
  const out = new Uint8Array(data.length);
  for (let n = 0, i = 0, j = 0; n < data.length; n++) {
    i = (i + 1) & 255;
    j = (j + s[i]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
    out[n] = data[n] ^ s[(s[i] + s[j]) & 255];
  }
  return out;
}

/* ---------------- AES and SHA-2, through Web Crypto ---------------- */

const subtle = () => globalThis.crypto.subtle;
const buf = (b: Uint8Array) => b as Uint8Array<ArrayBuffer>;

function aesKey(key: Uint8Array, use: KeyUsage[]) {
  return subtle().importKey("raw", buf(key), { name: "AES-CBC" }, false, use);
}

/** AES-CBC encryption without padding: `data` must be a whole number of blocks. */
export async function aesEncryptRaw(key: Uint8Array, iv: Uint8Array, data: Uint8Array) {
  const k = await aesKey(key, ["encrypt"]);
  const out = new Uint8Array(await subtle().encrypt({ name: "AES-CBC", iv: buf(iv) }, k, buf(data)));
  return out.subarray(0, data.length);
}

/**
 * AES-CBC decryption that tolerates bad padding, which Web Crypto would reject:
 * a block of valid padding is appended first, then the file's own padding is stripped leniently.
 */
export async function aesDecrypt(key: Uint8Array, iv: Uint8Array, data: Uint8Array, unpad = true) {
  const usable = data.subarray(0, data.length - (data.length % 16));
  if (!usable.length) return new Uint8Array();
  const last = usable.subarray(usable.length - 16);
  const enc = await aesKey(key, ["encrypt"]);
  // Encrypting nothing with the last block as IV gives exactly one block of padding for it.
  const pad = new Uint8Array(await subtle().encrypt({ name: "AES-CBC", iv: buf(last) }, enc, new Uint8Array()));
  const joined = new Uint8Array(usable.length + 16);
  joined.set(usable);
  joined.set(pad, usable.length);
  const dec = await aesKey(key, ["decrypt"]);
  const out = new Uint8Array(await subtle().decrypt({ name: "AES-CBC", iv: buf(iv) }, dec, joined));
  if (!unpad) return out;
  const n = out[out.length - 1];
  return n >= 1 && n <= 16 && out.length >= n ? out.subarray(0, out.length - n) : out;
}

export async function sha(bits: 256 | 384 | 512, data: Uint8Array) {
  return new Uint8Array(await subtle().digest(`SHA-${bits}`, buf(data)));
}

export function concat(...parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
