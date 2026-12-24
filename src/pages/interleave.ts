/** Fronts and backs one after the other; backs scanned from the end come in reverse. Extra pages go last. */
export function interleave<T>(fronts: T[], backs: T[], reverse: boolean): T[] {
  const b = reverse ? [...backs].reverse() : backs;
  const out: T[] = [];
  for (let i = 0; i < Math.max(fronts.length, b.length); i++) {
    if (i < fronts.length) out.push(fronts[i]);
    if (i < b.length) out.push(b[i]);
  }
  return out;
}
