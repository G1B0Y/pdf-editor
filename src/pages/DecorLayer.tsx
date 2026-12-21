import { screenMeasure } from "../annotations/text";
import { headerLines, watermarkLayout, type MeasureWidth, type PageFacts } from "./decor";
import type { HeaderFooter, Watermark } from "./types";

const FAMILY = { sans: "Pliego Sans", serif: "Pliego Serif" } as const;

export const screenWidth =
  (font: "sans" | "serif", bold = false): MeasureWidth =>
  (text, size) =>
    screenMeasure({ font, size, bold, italic: false })(text);

type Props = {
  /** The page as seen, in points. */
  W: number;
  H: number;
  /** CSS pixels per point. */
  scale: number;
  header: HeaderFooter | null;
  watermark: Watermark | null;
  facts: PageFacts | null;
  /** Bumps when the bundled fonts finish loading, so widths are measured again. */
  fontsReady: boolean;
};

/** Header, footer and watermark as the downloaded PDF will have them, drawn over the page as seen. */
export function DecorLayer({ W, H, scale, header, watermark, facts }: Props) {
  const lines = header && facts ? headerLines(header, facts, W, H, screenWidth(header.font)) : [];
  const mark = watermark ? watermarkLayout(watermark, W, H, screenWidth("sans", true)) : null;
  if (!lines.length && !mark) return null;
  return (
    <svg
      className="decor-layer"
      width={W * scale}
      height={H * scale}
      viewBox={`0 0 ${W} ${H}`}
      aria-hidden="true"
      data-decor={[mark ? "watermark" : "", lines.length ? "header" : ""].join(" ").trim()}
    >
      {mark && (
        <text
          className="decor-watermark"
          x={mark.cx}
          y={mark.cy + mark.size * 0.36}
          textAnchor="middle"
          fill={watermark!.color}
          fillOpacity={watermark!.opacity}
          transform={`rotate(${-mark.angle} ${mark.cx} ${mark.cy})`}
          style={{ font: `700 ${mark.size}px "${FAMILY.sans}"` }}
        >
          {mark.text}
        </text>
      )}
      {lines.map((l) => (
        <text
          key={l.slot}
          className="decor-line"
          data-slot={l.slot}
          x={l.x}
          y={l.y}
          fill={header!.color}
          style={{ font: `400 ${l.size}px "${FAMILY[header!.font]}"` }}
          xmlSpace="preserve"
        >
          {l.text}
        </text>
      ))}
    </svg>
  );
}
