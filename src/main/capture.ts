// Screenshots of the display the person is using, sized so Claude sees every
// pixel we send (no server-side downscale), which keeps pointing accurate.
import { desktopCapturer, screen, type DesktopCapturerSource, type Display } from "electron";

// Claude Opus 5.5 is on the high-resolution image tier.
const MAX_EDGE = 2576;
const MAX_TOKENS = 4784;

export interface Screenshot {
  /** JPEG, base64. */
  data: string;
  mediaType: "image/jpeg";
  /** Size of the image sent to Claude; its coordinates are in this space. */
  width: number;
  height: number;
  display: Display;
}

// Python-style round(): exact halves go to the even neighbour, as the API does.
function roundHalfEven(x: number): number {
  const f = Math.floor(x);
  const diff = x - f;
  if (diff > 0.5) return f + 1;
  if (diff < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

/** The size Claude would resize an image to; sending exactly this size avoids a resize. */
export function fittedSize(width: number, height: number): { width: number; height: number } {
  const fits = (w: number, h: number) =>
    Math.ceil(w / 28) * 28 <= MAX_EDGE &&
    Math.ceil(h / 28) * 28 <= MAX_EDGE &&
    Math.ceil(w / 28) * Math.ceil(h / 28) <= MAX_TOKENS;
  if (fits(width, height)) return { width, height };
  if (height > width) {
    const r = fittedSize(height, width);
    return { width: r.height, height: r.width };
  }
  const aspect = width / height;
  let lo = 1;
  let hi = width;
  while (lo + 1 < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (fits(mid, Math.max(roundHalfEven(mid / aspect), 1))) lo = mid;
    else hi = mid;
  }
  return { width: lo, height: Math.max(roundHalfEven(lo / aspect), 1) };
}

/** The display under the mouse pointer: that's where the person is looking. */
export function activeDisplay(): Display {
  // For development tests only: GLIMPSE_TEST_POINT="x,y" picks the display there instead of the mouse's.
  const test = process.env.ELECTRON_RENDERER_URL && process.env.GLIMPSE_TEST_POINT?.split(",").map(Number);
  if (test && test.length === 2) return screen.getDisplayNearestPoint({ x: test[0], y: test[1] });
  return screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
}

/** Picks the size to send for a captured image of `width` x `height` pixels. */
export type Fit = (width: number, height: number) => { width: number; height: number };

export async function captureDisplay(display: Display, fit: Fit = fittedSize): Promise<Screenshot> {
  const all = screen.getAllDisplays();
  const sf = display.scaleFactor;
  const physical = {
    width: Math.round(display.size.width * sf),
    height: Math.round(display.size.height * sf),
  };

  // Some Linux setups report one source for the whole desktop; ask for it at
  // full size then so the crop below stays sharp.
  const union = all.reduce(
    (u, d) => ({
      x: Math.min(u.x, d.bounds.x),
      y: Math.min(u.y, d.bounds.y),
      r: Math.max(u.r, d.bounds.x + d.bounds.width),
      b: Math.max(u.b, d.bounds.y + d.bounds.height),
    }),
    { x: Infinity, y: Infinity, r: -Infinity, b: -Infinity },
  );
  const sources = await desktopCapturer.getSources({
    types: ["screen"],
    thumbnailSize:
      all.length > 1
        ? { width: Math.round((union.r - union.x) * sf), height: Math.round((union.b - union.y) * sf) }
        : physical,
  });
  if (sources.length === 0) throw new Error("no screen to capture");

  let source = sources.find((s) => s.display_id === String(display.id));
  let image = (source ?? sources[0]).thumbnail;

  if (!source && sources.length === 1 && all.length > 1) {
    // One image of the whole desktop: crop out this display.
    const size = image.getSize();
    const kx = size.width / (union.r - union.x);
    const ky = size.height / (union.b - union.y);
    image = image.crop({
      x: Math.round((display.bounds.x - union.x) * kx),
      y: Math.round((display.bounds.y - union.y) * ky),
      width: Math.round(display.bounds.width * kx),
      height: Math.round(display.bounds.height * ky),
    });
  } else if (!source && sources.length === all.length) {
    // No display ids (common on Linux): assume the same order as Electron's list.
    source = sources[all.findIndex((d) => d.id === display.id)] ?? sources[0];
    image = source.thumbnail;
  }

  const size = image.getSize();
  const target = fit(size.width, size.height);
  if (target.width !== size.width || target.height !== size.height) {
    image = image.resize({ width: target.width, height: target.height, quality: "best" });
  }
  return {
    data: image.toJPEG(85).toString("base64"),
    mediaType: "image/jpeg",
    width: target.width,
    height: target.height,
    display,
  };
}

/** Part of a capture source, as fractions of its width and height. */
export interface Crop {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * The capture source for a live view of `display` (used to keep marks on what
 * they point at while the page scrolls). Some Linux setups offer one source for
 * the whole desktop; then `crop` says which part is this display.
 */
export async function liveSourceFor(
  display: Display,
): Promise<{ source: DesktopCapturerSource; crop: Crop | null; width: number; height: number }> {
  const all = screen.getAllDisplays();
  const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 0, height: 0 } });
  if (sources.length === 0) throw new Error("no screen to capture");
  const sf = display.scaleFactor;
  let source = sources.find((s) => s.display_id === String(display.id));
  if (!source && sources.length === all.length) source = sources[all.findIndex((d) => d.id === display.id)];
  if (source) {
    return { source, crop: null, width: Math.round(display.size.width * sf), height: Math.round(display.size.height * sf) };
  }
  const u = all.reduce(
    (a, d) => ({
      x: Math.min(a.x, d.bounds.x),
      y: Math.min(a.y, d.bounds.y),
      r: Math.max(a.r, d.bounds.x + d.bounds.width),
      b: Math.max(a.b, d.bounds.y + d.bounds.height),
    }),
    { x: Infinity, y: Infinity, r: -Infinity, b: -Infinity },
  );
  const W = u.r - u.x;
  const H = u.b - u.y;
  return {
    source: sources[0],
    crop: { x: (display.bounds.x - u.x) / W, y: (display.bounds.y - u.y) / H, w: display.bounds.width / W, h: display.bounds.height / H },
    width: Math.round(W * sf),
    height: Math.round(H * sf),
  };
}
