import type { PageText } from "./search";

/**
 * Personal data to find and censor: written the way it is in Peru (DNI of 8 digits, RUC of 11),
 * and the kinds every document shares (e-mail, phone, card numbers).
 */
export type PersonalKind = "email" | "phone" | "dni" | "ruc" | "card";

export const PERSONAL_KINDS: Array<{ kind: PersonalKind; label: string }> = [
  { kind: "email", label: "Correos electrónicos" },
  { kind: "phone", label: "Teléfonos" },
  { kind: "dni", label: "Números de DNI" },
  { kind: "ruc", label: "Números de RUC" },
  { kind: "card", label: "Números de tarjeta" },
];

const digits = (s: string) => s.replace(/\D/g, "");

/** The Luhn check every payment card number passes. */
export function luhn(num: string) {
  let sum = 0;
  for (let i = 0; i < num.length; i++) {
    let d = num.charCodeAt(num.length - 1 - i) - 48;
    if (i % 2) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return num.length > 0 && sum % 10 === 0;
}

/** SUNAT's check digit: the last of the 11. */
export function rucValid(num: string) {
  if (!/^(10|15|16|17|20)\d{9}$/.test(num)) return false;
  const w = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const sum = w.reduce((s, k, i) => s + k * (num.charCodeAt(i) - 48), 0);
  const check = (11 - (sum % 11)) % 10;
  return check === num.charCodeAt(10) - 48;
}

// The page's text is folded to lower case without accents, with one space between words.
const EDGE_BEFORE = "(?<![0-9a-z@._+-])";
const EDGE_AFTER = "(?![0-9a-z@_-]|\\.[0-9a-z])";

const PATTERNS: Record<PersonalKind, { re: RegExp; ok?: (m: string) => boolean }> = {
  email: { re: new RegExp(`${EDGE_BEFORE}[a-z0-9][a-z0-9._%+-]*@[a-z0-9-]+(?:\\.[a-z0-9-]+)*\\.[a-z]{2,}${EDGE_AFTER}`, "g") },
  card: {
    // 13 to 19 digits, written together or in groups of four.
    re: new RegExp(`${EDGE_BEFORE}(?:\\d{4}[ -]?){3}\\d{1,7}${EDGE_AFTER}`, "g"),
    ok: (m) => {
      const d = digits(m);
      return d.length >= 13 && d.length <= 19 && luhn(d);
    },
  },
  ruc: { re: new RegExp(`${EDGE_BEFORE}\\d{11}${EDGE_AFTER}`, "g"), ok: rucValid },
  dni: { re: new RegExp(`${EDGE_BEFORE}\\d{8}${EDGE_AFTER}`, "g") },
  phone: {
    // A country code, an area code in brackets, groups of digits apart by spaces or hyphens.
    re: new RegExp(`${EDGE_BEFORE}(?:\\+\\d{1,3}[ -]?)?(?:\\(\\d{1,4}\\)[ -]?)?\\d{2,12}(?:[ -]\\d{2,4}){0,4}${EDGE_AFTER}`, "g"),
    ok: (m) => {
      const d = digits(m);
      if (d.length < 7 || d.length > 15) return false;
      const marked = /[+()]/.test(m);
      // Nine digits starting with 9 is a mobile number in Peru; other runs of digits need a mark
      // (code, brackets or groups) to tell them from amounts and document numbers.
      if (/^\d+$/.test(m)) return d.length === 9 && d.startsWith("9");
      if (!marked && d.length === 8) return false;
      return marked || /^\d{2,4}([ -]\d{2,4}){1,4}$/.test(m);
    },
  },
};

/** Which kind wins where two overlap: the most specific first. */
const ORDER: PersonalKind[] = ["email", "card", "ruc", "dni", "phone"];

/** Where the data is on a page, as ranges of its characters. */
export function findPersonal(page: PageText, kinds: PersonalKind[]): Array<[number, number]> {
  const taken: Array<[number, number]> = [];
  const out: Array<[number, number]> = [];
  for (const kind of ORDER) {
    const p = PATTERNS[kind];
    const wanted = kinds.includes(kind);
    p.re.lastIndex = 0;
    for (const m of page.text.matchAll(p.re)) {
      if (p.ok && !p.ok(m[0])) continue;
      const at = m.index;
      const end = at + m[0].length - 1;
      if (taken.some(([a, b]) => at <= b && end >= a)) continue;
      // Kinds not asked for still claim their text, so a card number is never read as a phone.
      taken.push([at, end]);
      if (!wanted) continue;
      let from = at;
      let to = end;
      while (from <= to && page.map[from] < 0) from++;
      while (to >= from && page.map[to] < 0) to--;
      if (from <= to) out.push([page.map[from], page.map[to]]);
    }
  }
  return out.sort((a, b) => a[0] - b[0]);
}
