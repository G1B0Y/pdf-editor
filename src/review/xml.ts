/** An element of an XML document: its name (without prefix), attributes, children and text. */
export type XmlNode = { name: string; attrs: Record<string, string>; children: XmlNode[]; text: string };

export function unxml(s: string) {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, "&");
}

export const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * Reads XML into a tree, enough for XFDF: elements, attributes, text and CDATA. Comments, processing
 * instructions and the doctype are skipped. Works the same in the browser and in tests (no DOM needed).
 */
export function parseXml(text: string): XmlNode {
  const root: XmlNode = { name: "#document", attrs: {}, children: [], text: "" };
  const stack: XmlNode[] = [root];
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<!DOCTYPE[^>]*>|<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
  let last = 0;
  let m: RegExpExecArray | null;
  const top = () => stack[stack.length - 1];
  while ((m = re.exec(text))) {
    if (m.index > last) top().text += unxml(text.slice(last, m.index));
    last = re.lastIndex;
    if (m[1] !== undefined) {
      top().text += m[1];
      continue;
    }
    const [, , close, rawName, rawAttrs, selfClose] = m;
    if (!rawName) continue;
    const name = rawName.includes(":") ? rawName.slice(rawName.indexOf(":") + 1) : rawName;
    if (close) {
      // Up to the element this closes (a stray close is ignored).
      const at = stack.map((n) => n.name).lastIndexOf(name);
      if (at > 0) stack.length = at;
      continue;
    }
    const attrs: Record<string, string> = {};
    const ar = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let a: RegExpExecArray | null;
    while ((a = ar.exec(rawAttrs ?? ""))) {
      const k = a[1].includes(":") && !a[1].startsWith("xmlns") ? a[1].slice(a[1].indexOf(":") + 1) : a[1];
      attrs[k] = unxml(a[2] ?? a[3] ?? "");
    }
    const node: XmlNode = { name, attrs, children: [], text: "" };
    top().children.push(node);
    if (!selfClose) stack.push(node);
  }
  return root;
}

/** The first element of a name anywhere below a node. */
export function find(node: XmlNode, name: string): XmlNode | null {
  for (const c of node.children) {
    if (c.name === name) return c;
    const f = find(c, name);
    if (f) return f;
  }
  return null;
}

/** All the text inside a node, its children's included. */
export function textOf(node: XmlNode): string {
  return node.text + node.children.map(textOf).join("");
}
