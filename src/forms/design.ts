import type { Box } from "../annotations/types";
import type { Fields } from "../store";
import type { FieldValue } from "./fields";
import { DESIGN_NS, designKey, keySpace, uniqueName, type FieldDef, type FormDesign } from "./model";

/**
 * Changes to the form's design, as pure functions: each returns the new design and the values that
 * move with it (a renamed field keeps its answer). The PDF's own fields are "adopted" the first time
 * they are changed: all their boxes become designed fields and the original leaves the file.
 */
export type Change = { form: FormDesign; values?: Fields };

const isDesigned = (f: FieldDef) => keySpace(f.key) === DESIGN_NS && !f.origin;

/** Settings shared by every box of one field; box, page and the radio button's own value stay per box. */
const PER_BOX = new Set<keyof FieldDef>(["id", "pageId", "box", "onValue", "turn"]);

/** Takes over the PDF's own field with this key: its boxes become designed fields. */
export function adopt(form: FormDesign, all: FieldDef[], values: Fields, key: string): Change {
  if (keySpace(key) === DESIGN_NS || form.replaced.includes(key)) return { form };
  const boxes = all.filter((f) => f.key === key);
  if (!boxes.length) return { form };
  const taken = new Set(all.filter((f) => f.key !== key).map((f) => f.name));
  const name = uniqueName(boxes[0].name, taken);
  const nk = designKey(name);
  const defs = boxes.map((f) => {
    const d: FieldDef = { ...f, name, key: nk };
    delete d.origin;
    return d;
  });
  const v: FieldValue | undefined = key in values ? values[key] : boxes[0].initial;
  return {
    form: { defs: [...form.defs, ...defs], replaced: [...form.replaced, key] },
    values: v === undefined ? undefined : { [nk]: v },
  };
}

/** The design with the field of `id` adopted if needed, and that field as a designed one. */
function owned(form: FormDesign, all: FieldDef[], values: Fields, id: string): (Change & { def: FieldDef }) | null {
  const f = all.find((x) => x.id === id) ?? form.defs.find((x) => x.id === id);
  if (!f) return null;
  if (isDesigned(f)) return { form, def: form.defs.find((d) => d.id === id) ?? f };
  const c = adopt(form, all, values, f.key);
  const def = c.form.defs.find((d) => d.id === id);
  return def ? { ...c, def } : null;
}

const merge = (a?: Fields, b?: Fields) => (a || b ? { ...a, ...b } : undefined);

export function moveField(form: FormDesign, all: FieldDef[], values: Fields, id: string, box: Box): Change {
  const o = owned(form, all, values, id);
  if (!o) return { form };
  return { form: { ...o.form, defs: o.form.defs.map((d) => (d.id === id ? { ...d, box } : d)) }, values: o.values };
}

/**
 * Changes settings of a field. Shared settings go to all its boxes. A new name renames the whole
 * field (made unique), moves its value, and follows into the calculations that use it.
 */
export function updateField(form: FormDesign, all: FieldDef[], values: Fields, id: string, patch: Partial<FieldDef>): Change {
  const o = owned(form, all, values, id);
  if (!o) return { form };
  const { def } = o;
  let defs = o.form.defs;
  let moved: Fields | undefined;
  const shared = Object.fromEntries(Object.entries(patch).filter(([k]) => !PER_BOX.has(k as keyof FieldDef) && k !== "name" && k !== "key"));
  const own = Object.fromEntries(Object.entries(patch).filter(([k]) => PER_BOX.has(k as keyof FieldDef) && k !== "id"));
  const name = patch.name?.trim();
  if (name && name !== def.name) {
    // A radio button given another group's name joins that group.
    const joins = def.kind === "radio" && defs.some((d) => d.name === name && d.kind === "radio" && d.key !== def.key);
    const taken = new Set(all.filter((f) => f.key !== def.key).map((f) => f.name));
    for (const d of defs) if (d.key !== def.key) taken.add(d.name);
    const unique = joins ? name : uniqueName(name, taken);
    const nk = designKey(unique);
    if (joins) {
      defs = defs.map((d) => (d.id === id ? { ...d, name: unique, key: nk } : d));
    } else {
      const old = def.key;
      const cur = old in (o.values ?? {}) ? o.values![old] : old in values ? values[old] : undefined;
      if (cur !== undefined) moved = { [nk]: cur };
      defs = defs.map((d) => {
        let next = d.key === old ? { ...d, name: unique, key: nk } : d;
        if (next.calc?.fields.includes(def.name)) next = { ...next, calc: { ...next.calc, fields: next.calc.fields.map((n) => (n === def.name ? unique : n)) } };
        return next;
      });
    }
  }
  const key = defs.find((d) => d.id === id)!.key;
  defs = defs.map((d) => (d.key === key ? { ...d, ...shared, ...(d.id === id ? own : {}) } : d));
  return { form: { ...o.form, defs }, values: merge(o.values, moved) };
}

export function removeField(form: FormDesign, all: FieldDef[], values: Fields, id: string): Change {
  const o = owned(form, all, values, id);
  if (!o) return { form };
  return { form: { ...o.form, defs: o.form.defs.filter((d) => d.id !== id) }, values: o.values };
}

/** A copy just below the field. A radio button's copy is another option of its group. */
export function duplicateField(form: FormDesign, all: FieldDef[], values: Fields, id: string, newId: string): Change & { id?: string } {
  const o = owned(form, all, values, id);
  if (!o) return { form };
  const { def } = o;
  const taken = new Set([...all.map((f) => f.name), ...o.form.defs.map((d) => d.name)]);
  const box = { ...def.box, y: def.box.y + def.box.h + 6 };
  let copy: FieldDef;
  if (def.kind === "radio") {
    const used = new Set(o.form.defs.filter((d) => d.key === def.key).map((d) => d.onValue));
    copy = { ...def, id: newId, box, onValue: uniqueName(def.onValue, used) };
  } else {
    const name = uniqueName(def.name.replace(/ \(\d+\)$/, ""), taken);
    copy = { ...def, id: newId, box, name, key: designKey(name), calc: def.calc && { ...def.calc } };
  }
  return { form: { ...o.form, defs: [...o.form.defs, copy] }, values: o.values, id: newId };
}

/** Moves a field one place earlier or later among the fields of its page: the order Tab follows. */
export function reorderField(form: FormDesign, all: FieldDef[], values: Fields, id: string, dir: -1 | 1): Change {
  // Fields of the page that are still the PDF's own come along, so the order is the one shown.
  let c: Change = { form };
  const target = all.find((f) => f.id === id) ?? form.defs.find((d) => d.id === id);
  if (!target) return c;
  for (const f of all.filter((x) => x.pageId === target.pageId && !isDesigned(x))) {
    const n = adopt(c.form, all, values, f.key);
    c = { form: n.form, values: merge(c.values, n.values) };
  }
  const defs = [...c.form.defs];
  const page = defs.map((d, i) => [d, i] as const).filter(([d]) => d.pageId === target.pageId);
  const at = page.findIndex(([d]) => d.id === id);
  const to = at + dir;
  if (at < 0 || to < 0 || to >= page.length) return c;
  const [i, j] = [page[at][1], page[to][1]];
  [defs[i], defs[j]] = [defs[j], defs[i]];
  return { form: { ...c.form, defs }, values: c.values };
}
