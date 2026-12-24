import { placeImage, type Background } from "./background";

/**
 * The page's background as it will print: laid over the drawn page and multiplied with it, so it
 * shows through white paper and leaves the ink dark, as a background behind the page would.
 */
export function BackLayer({ background, left, top, width, height }: { background: Background; left: number; top: number; width: number; height: number }) {
  const img = background.image;
  const p = img ? placeImage(background.fit, img.w, img.h, width, height) : null;
  return (
    <div
      className="back-layer"
      aria-hidden="true"
      style={{ left, top, width, height, opacity: Math.min(1, Math.max(0.05, background.opacity)), background: background.color ?? undefined }}
    >
      {img && p && <img src={img.src} alt="" style={{ left: p.x, top: p.y, width: p.w, height: p.h }} draggable={false} />}
    </div>
  );
}
