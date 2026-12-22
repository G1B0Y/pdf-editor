import { strToU8, zipSync } from "fflate";
import { paragraphText, type Align, type Block, type PageLayout, type Paragraph, type Run } from "./layout";

/**
 * Writes laid-out pages as a Word document (.docx): one section per PDF page, of its size and
 * margins, with its paragraphs, type and pictures where they were.
 */

const twip = (pt: number) => Math.max(0, Math.round(pt * 20));
const emu = (pt: number) => Math.max(1, Math.round(pt * 12700));
const xml = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    // Characters XML 1.0 does not allow (some PDFs carry control codes in their text).
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "");

const KNOWN: Record<string, string> = {
  helvetica: "Arial",
  arial: "Arial",
  arialmt: "Arial",
  times: "Times New Roman",
  timesroman: "Times New Roman",
  timesnewroman: "Times New Roman",
  timesnewromanps: "Times New Roman",
  courier: "Courier New",
  couriernew: "Courier New",
  symbol: "Symbol",
  zapfdingbats: "Wingdings",
};

const GENERIC = { sans: "Arial", serif: "Times New Roman", mono: "Courier New" } as const;

/** The name Word knows a PDF font by: without its subset tag, style and maker's suffixes. */
export function wordFont(name: string, family: keyof typeof GENERIC): string {
  let base = name.replace(/^[A-Z]{6}\+/, "");
  base = base.split(/[-,]/)[0];
  base = base.replace(/(PSMT|PS|MT|Std|Pro|LT)$/, "");
  base = base.replace(/(Bold|Italic|Oblique|Regular|Roman|Medium|Light|Semibold|Black)+$/i, "");
  const key = base.toLowerCase().replace(/[^a-z]/g, "");
  if (KNOWN[key]) return KNOWN[key];
  // Names made by a program (g_d0_f1, F1, T1_0) say nothing: the kind of letter does.
  if (key.length < 3 || /^(g_?d\d|f\d|t\d|tt\d|c\d)/i.test(base) || !/[a-z]{3}/i.test(base)) return GENERIC[family];
  // "LiberationSans" → "Liberation Sans", "NotoSerifDisplay" → "Noto Serif Display".
  return base.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ").trim();
}

function runXml(r: Run) {
  const font = xml(wordFont(r.font, r.family));
  const half = Math.max(2, Math.round(r.size * 2));
  const props = `<w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:cs="${font}" w:eastAsia="${font}"/>${r.bold ? "<w:b/><w:bCs/>" : ""}${
    r.italic ? "<w:i/><w:iCs/>" : ""
  }${r.color ? `<w:color w:val="${r.color.slice(1).toUpperCase()}"/>` : ""}<w:sz w:val="${half}"/><w:szCs w:val="${half}"/></w:rPr>`;
  const parts = r.text.split("\t");
  return parts
    .map((t, i) => `${i ? `<w:r>${props}<w:tab/></w:r>` : ""}${t ? `<w:r>${props}<w:t xml:space="preserve">${xml(t)}</w:t></w:r>` : ""}`)
    .join("");
}

const JC: Record<Align, string> = { left: "", center: '<w:jc w:val="center"/>', right: '<w:jc w:val="right"/>', both: '<w:jc w:val="both"/>' };

/** Where Word's text starts on a page, and how far that is from where the PDF's text starts. */
type Frame = { left: number; right: number; shift: number };

function frameOf(page: PageLayout): Frame {
  const left = Math.min(144, Math.max(18, page.left));
  // A little slack on the right, so Word breaks lines where the PDF did rather than a word sooner.
  const right = Math.max(18, Math.min(page.width - page.right - 3, page.width - left - 72));
  return { left, right, shift: page.left - left };
}

function paragraphXml(p: Paragraph, sect: string, frame: Frame) {
  // Exact line spacing keeps lines where they were on the page; a single line takes 1.2 × its type.
  const line = twip(p.leading > 0 ? p.leading : p.size * 1.2);
  const left = p.align === "left" || p.align === "both" ? p.indent + frame.shift : 0;
  const ind =
    left || p.firstLine
      ? `<w:ind w:left="${Math.round(left * 20)}"${p.firstLine > 0.5 ? ` w:firstLine="${twip(p.firstLine)}"` : p.firstLine < -0.5 ? ` w:hanging="${twip(-p.firstLine)}"` : ""}/>`
      : "";
  const stops = [...new Set(p.lines.flatMap((l) => l.tabs.map((t) => Math.round((t - (frame.left)) * 20))))].filter((t) => t > 0).sort((a, b) => a - b);
  const tabs = stops.length ? `<w:tabs>${stops.map((t) => `<w:tab w:val="left" w:pos="${t}"/>`).join("")}</w:tabs>` : "";
  return `<w:p><w:pPr>${tabs}<w:spacing w:before="${twip(p.before)}" w:after="0" w:line="${line}" w:lineRule="exact"/>${ind}${JC[p.align]}${sect}</w:pPr>${paragraphText(p)
    .map(runXml)
    .join("")}</w:p>`;
}

type Media = { name: string; bytes: Uint8Array; rid: string };

function pictureXml(b: Extract<Block, { kind: "picture" }>, sect: string, media: Media[], maxWidth: number, frame: Frame) {
  const n = media.length + 1;
  const ext = b.picture.mime === "image/png" ? "png" : "jpeg";
  const m = { name: `image${n}.${ext}`, bytes: b.picture.bytes, rid: `rIdImg${n}` };
  media.push(m);
  // Wider than the text area, Word would let it run off the page: it is scaled down to fit.
  // The few points of slack left on the right (see frameOf) do not shrink a picture that fits.
  const k = b.picture.w <= maxWidth + 4 ? 1 : maxWidth / b.picture.w;
  const cx = emu(b.picture.w * k);
  const cy = emu(b.picture.h * k);
  const left = b.align === "left" ? Math.min(b.indent + frame.shift, maxWidth - b.picture.w * k) : 0;
  const ind = left > 0.5 ? `<w:ind w:left="${twip(left)}"/>` : "";
  return `<w:p><w:pPr><w:spacing w:before="${twip(b.before)}" w:after="0"/>${ind}${JC[b.align]}${sect}</w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${n}" name="Imagen ${n}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${n}" name="${m.name}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${m.rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
}

/** The page's size and margins, as Word describes a section. */
function sectionXml(page: PageLayout, last: boolean) {
  const { left, right } = frameOf(page);
  const top = Math.min(144, Math.max(18, page.top));
  const landscape = page.width > page.height ? ' w:orient="landscape"' : "";
  return `<w:sectPr>${last ? "" : '<w:type w:val="nextPage"/>'}<w:pgSz w:w="${twip(page.width)}" w:h="${twip(page.height)}"${landscape}/><w:pgMar w:top="${twip(
    top,
  )}" w:right="${twip(right)}" w:bottom="${twip(28)}" w:left="${twip(left)}" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr>`;
}

const NS =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';

export function documentXml(pages: PageLayout[], media: Media[] = []) {
  const body: string[] = [];
  pages.forEach((page, i) => {
    const last = i === pages.length - 1;
    // A page's section ends in its last paragraph; the document's last section closes the body.
    const sect = last ? "" : sectionXml(page, false);
    const frame = frameOf(page);
    const maxWidth = page.width - frame.left - frame.right;
    const blocks = page.blocks.length ? page.blocks : null;
    if (!blocks) body.push(`<w:p><w:pPr>${sect}</w:pPr></w:p>`);
    else
      blocks.forEach((b, k) => {
        const s = k === blocks.length - 1 ? sect : "";
        body.push(b.kind === "text" ? paragraphXml(b, s, frame) : pictureXml(b, s, media, maxWidth, frame));
      });
    if (last) body.push(sectionXml(page, true));
  });
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document ${NS}><w:body>${body.join("")}</w:body></w:document>`;
}

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial" w:eastAsia="Arial"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="es-PE"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style></w:styles>`;

/** The .docx file of the pages. `title` goes in the document's properties. */
export function buildDocx(pages: PageLayout[], title = ""): Uint8Array {
  const media: Media[] = [];
  const doc = documentXml(pages, media);
  const rels = [
    '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>',
    ...media.map((m) => `<Relationship Id="${m.rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${m.name}"/>`),
  ];
  const now = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`,
    ),
    "_rels/.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`,
    ),
    "word/_rels/document.xml.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join("")}</Relationships>`,
    ),
    "word/document.xml": strToU8(doc),
    "word/styles.xml": strToU8(STYLES),
    "docProps/core.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xml(
        title,
      )}</dc:title><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`,
    ),
    "docProps/app.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Pliego</Application></Properties>`,
    ),
  };
  for (const m of media) files[`word/media/${m.name}`] = m.bytes;
  // Pictures are already compressed: stored as they are.
  return zipSync(files, { level: 6, mtime: new Date() });
}
