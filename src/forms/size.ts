/**
 * The size text takes in a field: the file's setting when it fits, otherwise one that does.
 * One rule for the screen (FormLayer) and the PDF that is written (fill.ts), so both match.
 * `inner` is the room across the text line, in points; `fileSize` 0 means "auto".
 */
export function fitFontSize(fileSize: number, inner: number, multiline: boolean) {
  if (multiline) return fileSize > 0 && fileSize <= 24 ? fileSize : 11;
  if (fileSize > 0) return fileSize > inner * 0.8 ? Math.max(4, Math.floor(inner * 0.8)) : fileSize;
  return Math.round(Math.max(6, Math.min(inner * 0.72, 14)));
}
