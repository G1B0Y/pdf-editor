import { PDFArray, PDFDict, PDFName, PDFObjectCopier, PDFPage, PDFRef, PDFString, type PDFDocument, type PDFObject } from "pdf-lib";
/** How pdf.js names a group: its object number and "R", and the generation if it is not 0. */
export const refId = (ref: PDFRef) => (ref.generationNumber ? `${ref.objectNumber}R${ref.generationNumber}` : `${ref.objectNumber}R`);

/**
 * Copies pages of a file into another together with its layers: the same groups the pages refer to, and how they open.
 * The copy opens with the layers shown and hidden as chosen. Several files' layers add up.
 */
export async function copyPagesWithLayers(out: PDFDocument, src: PDFDocument, indices: number[], mine: Record<string, boolean> | undefined) {
  await src.flush();
  // One copier for the pages and the layers, so both point to the same copied groups.
  const copier = PDFObjectCopier.for(src.context, out.context);
  const srcPages = src.getPages();
  const pages = indices.map((i) => {
    const node = copier.copy(srcPages[i].node);
    return PDFPage.of(node, out.context.register(node), out);
  });
  const props = src.catalog.lookup(PDFName.of("OCProperties"));
  if (props instanceof PDFDict) mergeLayers(out, src, copier, props, mine);
  return pages;
}

function mergeLayers(out: PDFDocument, src: PDFDocument, copier: PDFObjectCopier, props: PDFDict, mine: Record<string, boolean> | undefined) {
  const ocgs = props.lookup(PDFName.of("OCGs"));
  if (!(ocgs instanceof PDFArray) || !ocgs.size()) return;
  const D = props.lookup(PDFName.of("D"));
  const d = D instanceof PDFDict ? D : src.context.obj({});
  const refs = ocgs.asArray().filter((r): r is PDFRef => r instanceof PDFRef);
  // How each group opens: OFF if the file says so (or BaseState OFF and not ON), unless the user chose otherwise.
  const listed = (name: string) => {
    const a = d.lookup(PDFName.of(name));
    return new Set(a instanceof PDFArray ? a.asArray().filter((r): r is PDFRef => r instanceof PDFRef).map(refId) : []);
  };
  const on = listed("ON");
  const off = listed("OFF");
  const baseOff = d.lookup(PDFName.of("BaseState"))?.toString() === "/OFF";
  const shown = (r: PDFRef) => {
    const id = refId(r);
    if (mine && id in mine) return mine[id];
    return baseOff ? on.has(id) : !off.has(id);
  };

  const copy = (o: PDFObject) => copier.copy(o);
  const target = out.catalog.lookup(PDFName.of("OCProperties"));
  const dest = target instanceof PDFDict ? target : out.context.obj({ OCGs: [], D: out.context.obj({ Name: PDFString.of("Pliego"), Order: [], ON: [], OFF: [] }) });
  if (!(target instanceof PDFDict)) out.catalog.set(PDFName.of("OCProperties"), dest);
  const destD = dest.lookup(PDFName.of("D"), PDFDict);
  const arr = (dict: PDFDict, name: string) => {
    let a = dict.lookup(PDFName.of(name));
    if (!(a instanceof PDFArray)) {
      a = out.context.obj([]);
      dict.set(PDFName.of(name), a);
    }
    return a as PDFArray;
  };
  const destOcgs = arr(dest, "OCGs");
  for (const r of refs) {
    const c = copy(r);
    destOcgs.push(c);
    arr(destD, shown(r) ? "ON" : "OFF").push(c);
  }
  // The order the reader lists them in, the groups that work like radio buttons, and those that cannot be changed.
  const order = d.lookup(PDFName.of("Order"));
  const destOrder = arr(destD, "Order");
  if (order instanceof PDFArray) for (const it of order.asArray()) destOrder.push(copy(it));
  else for (const r of refs) destOrder.push(copy(r));
  for (const name of ["RBGroups", "Locked"]) {
    const a = d.lookup(PDFName.of(name));
    if (a instanceof PDFArray) for (const it of a.asArray()) arr(destD, name).push(copy(it));
  }
  // Automatic states (by zoom, for printing) change visibility behind the reader's back: kept only when nothing was chosen.
  const as = d.lookup(PDFName.of("AS"));
  if (as instanceof PDFArray && !mine) for (const it of as.asArray()) arr(destD, "AS").push(copy(it));
}
