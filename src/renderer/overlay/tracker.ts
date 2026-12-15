// Puts marks back on what they point at after the page under them moves
// (scrolling, a dragged window). While it moves, the marks step aside; once it
// has been still for a moment they return, exactly in place, or stay hidden if
// their spot is off screen. It watches a live view of the display, on this
// computer only, and for each mark finds where the patch of screen it was
// drawn on has gone: a quick search at quarter size, then an exact one at full
// size. Glimpse's own drawings and windows are left out of the comparison,
// since they don't move with the page.
import type { Rect, TrackInfo } from "../../shared/types";

/** A patch of the screenshot to follow, and what to do with its mark. */
export interface Target {
  region: Rect;
  /** Show the mark moved by (dx, dy) from where it was drawn, or hide it (null). */
  place: (at: { dx: number; dy: number } | null) => void;
}

/** Paints, in overlay coordinates, everything the overlay itself shows. */
export type PaintOwn = (ctx: OffscreenCanvasRenderingContext2D) => void;

const C = 4; // quarter size: 1 quarter-size pixel = 4 overlay pixels
const LOCAL_X = 6; // quarter-size pixels searched around the predicted spot, each frame
const LOCAL_Y = 24;
const WIDE_X = 16; // when lost: quarter-size pixels searched sideways (it looks over the whole height)
const FINE_X = 8; // overlay pixels searched around the quarter-size answer
const FINE_Y = 12;
const COARSE_STEP = 3; // quarter-size points: every 3rd pixel of the patch, both ways
const WIDE_POINTS = 300;
const FINE_CELL = 14; // full-size points: the most telling pixel in each 14 × 14 square
const MIN_SEEN = 0.5; // share of the patch that must be on screen
const MIN_USED = 0.2; // share of the patch that must be on screen and not under Glimpse's own drawings
// A point agrees when its brightness is within this much (of 255) of the screenshot's.
// Counting agreeing points copes with things passing over the patch (a cursor, a
// menu) better than adding up differences would.
const AGREE_QUARTER = 18;
const AGREE_FULL = 22;
const CAP = 40; // differences count up to this much in a cost
// Costs blend the share of points that disagree with how far off the points are, 0 to 1.
// The right spot scores about 0.05; a look-alike part of the same page 0.2 or more.
const LOOK_CLOSER = 0.18; // a quarter-size answer worth checking at full size
const FOUND = 0.15; // a full-size answer good enough to move the mark
const MOVE_COST = 0.002; // slight preference for the expected spot (ties on plain areas)
const SETTLE_MS = 150; // how long a moved patch must stay put before its mark comes back
const STILL_FRAMES = 15; // frames without change after which the tracker rests until something changes

/** Points of a patch, relative to its top-left corner, with their brightness in the screenshot. */
interface Points {
  x: Int16Array;
  y: Int16Array;
  v: Uint8Array;
}

interface State {
  t: Target;
  r: Rect; // patch, overlay pixels
  rc: Rect; // patch, quarter-size pixels
  coarse: Points;
  wide: Points;
  fine: Points;
  dx: number; // where the patch was last seen
  dy: number;
  vx: number; // how far it moved last frame, for where to search next
  vy: number;
  misses: number;
  shown: { dx: number; dy: number } | null; // where its mark is showing, if it is
  since: number; // when the patch got to where it was last seen (frame time, ms)
}

/** Chromium's frame reader for a live track (not in TypeScript's DOM types yet). */
type TrackProcessor = new (init: { track: MediaStreamTrack; maxBufferSize?: number }) => { readable: ReadableStream<VideoFrame> };

/**
 * Softens `img` (w × h) in place with a 3 × 3 average. Both pictures get it, so
 * a page that moved by part of a quarter-size pixel, or a screenshot that went
 * through resizing and JPEG, still lines up with the live view.
 */
const tmp = { buf: new Uint16Array(0) };
function soften(img: Uint8Array, w: number, h: number) {
  if (tmp.buf.length < w * h) tmp.buf = new Uint16Array(w * h);
  const t = tmp.buf;
  for (let y = 0; y < h; y++) {
    const r = y * w;
    t[r] = img[r] * 2 + img[r + 1];
    for (let x = 1; x < w - 1; x++) t[r + x] = img[r + x - 1] + img[r + x] + img[r + x + 1];
    t[r + w - 1] = img[r + w - 2] + img[r + w - 1] * 2;
  }
  for (let x = 0; x < w; x++) {
    img[x] = (t[x] * 2 + t[w + x]) / 9;
    for (let y = 1; y < h - 1; y++) img[y * w + x] = (t[(y - 1) * w + x] + t[y * w + x] + t[(y + 1) * w + x]) / 9;
    img[(h - 1) * w + x] = (t[(h - 2) * w + x] + t[(h - 1) * w + x] * 2) / 9;
  }
}

/** Every `step`-th pixel of `rect`, both ways, leaving out `skip`ped ones. */
function gridPoints(img: Uint8Array, w: number, h: number, rect: Rect, step: number, skip: (x: number, y: number) => boolean): Points {
  const xs: number[] = [];
  const ys: number[] = [];
  for (let y = Math.max(0, rect.y); y < Math.min(h, rect.y + rect.height); y += step) {
    for (let x = Math.max(0, rect.x); x < Math.min(w, rect.x + rect.width); x += step) {
      if (skip(x, y)) continue;
      xs.push(x);
      ys.push(y);
    }
  }
  return toPoints(img, w, rect, xs, ys);
}

/** The most telling pixel (strongest edge) in each `cell` × `cell` square of `rect`: spread out, so covering one part doesn't hide most of them. */
function spreadPoints(img: Uint8Array, w: number, h: number, rect: Rect, cell: number, skip: (x: number, y: number) => boolean): Points {
  const xs: number[] = [];
  const ys: number[] = [];
  const x0 = Math.max(1, rect.x);
  const y0 = Math.max(1, rect.y);
  const x1 = Math.min(w - 1, rect.x + rect.width);
  const y1 = Math.min(h - 1, rect.y + rect.height);
  for (let cy = y0; cy < y1; cy += cell) {
    for (let cx = x0; cx < x1; cx += cell) {
      let best = -1;
      let bx = Math.min(x1 - 1, cx + (cell >> 1));
      let by = Math.min(y1 - 1, cy + (cell >> 1));
      for (let y = cy; y < Math.min(y1, cy + cell); y++) {
        for (let x = cx; x < Math.min(x1, cx + cell); x++) {
          const i = y * w + x;
          const g = Math.abs(img[i + 1] - img[i - 1]) + Math.abs(img[i + w] - img[i - w]);
          if (g > best) {
            best = g;
            bx = x;
            by = y;
          }
        }
      }
      if (best < 6) {
        bx = Math.min(x1 - 1, cx + (cell >> 1)); // plain square: its middle
        by = Math.min(y1 - 1, cy + (cell >> 1));
      }
      if (skip(bx, by)) continue;
      xs.push(bx);
      ys.push(by);
    }
  }
  return toPoints(img, w, rect, xs, ys);
}

function toPoints(img: Uint8Array, w: number, rect: Rect, xs: number[], ys: number[]): Points {
  return {
    x: Int16Array.from(xs, (x) => x - rect.x),
    y: Int16Array.from(ys, (y) => y - rect.y),
    v: Uint8Array.from(xs, (x, i) => img[ys[i] * w + x]),
  };
}

/** An even spread of `n` of the points. */
function subset(p: Points, n: number): Points {
  const step = Math.max(1, Math.floor(p.x.length / n));
  const idx: number[] = [];
  for (let i = 0; i < p.x.length && idx.length < n; i += step) idx.push(i);
  return { x: Int16Array.from(idx, (i) => p.x[i]), y: Int16Array.from(idx, (i) => p.y[i]), v: Uint8Array.from(idx, (i) => p.v[i]) };
}

/** Video brightness (16 to 235) to 0 to 255. */
const LIMITED = Uint8Array.from({ length: 256 }, (_, y) => Math.max(0, Math.min(255, Math.round(((y - 16) * 255) / 219))));
const FULL = Uint8Array.from({ length: 256 }, (_, y) => y);

export class Tracker {
  private stream: MediaStream | null = null;
  private stopped = false;
  private states: State[] = [];
  private obstacles: Rect[];
  private readonly W = innerWidth;
  private readonly H = innerHeight;
  private readonly cw = Math.ceil(innerWidth / C);
  private readonly ch = Math.ceil(innerHeight / C);
  private readonly liveCoarse: Uint8Array;
  private readonly maskCoarse: Uint8Array;
  private readonly maskCtx: OffscreenCanvasRenderingContext2D;
  private fineLive = new Uint8Array(0);
  private frames = 0;
  /** A sparse sample of the last frame, to skip the work when nothing on screen changed. */
  private sample = new Uint8Array(0);
  private still = 0; // frames in a row that didn't change

  // The current frame's brightness: plane, its row length, and how this display sits in it.
  private buf = new Uint8Array(0);
  private luma = new Uint8Array(0);
  private lumaOffset = 0;
  private stride = 0;
  private lut = LIMITED;
  private cropX = 0;
  private cropY = 0;
  private k = 1; // video pixels per overlay pixel
  private frameAt = 0; // when the current frame was taken (system uptime, ms)

  /** For development: how long frames take, and what the searches found. */
  readonly stats = { frames: 0, ms: 0, worst: 0, log: [] as unknown[], moves: [] as { t: number; dx: number; dy: number }[] };
  private lastFine: unknown = null;

  constructor(
    private readonly info: TrackInfo,
    private readonly targets: Target[],
    private readonly paintOwn: PaintOwn,
  ) {
    this.obstacles = info.obstacles;
    this.liveCoarse = new Uint8Array(this.cw * this.ch);
    this.maskCoarse = new Uint8Array(this.cw * this.ch);
    const c = new OffscreenCanvas(this.cw, this.ch);
    this.maskCtx = c.getContext("2d", { willReadFrequently: true })!;
  }

  setObstacles(rects: Rect[]) {
    this.obstacles = rects;
  }

  async start() {
    if (import.meta.env.DEV) (globalThis as { __tracker?: Tracker }).__tracker = this;
    const Processor = (globalThis as { MediaStreamTrackProcessor?: TrackProcessor }).MediaStreamTrackProcessor;
    if (!Processor) throw new Error("this version of Chromium can't read live frames");

    // The screenshot the marks were drawn on: the picture to look for.
    const bmp = await createImageBitmap(new Blob([this.info.ref as BlobPart], { type: "image/jpeg" }));
    const read = (w: number, h: number) => {
      const ctx = new OffscreenCanvas(w, h).getContext("2d", { willReadFrequently: true })!;
      ctx.drawImage(bmp, 0, 0, w, h);
      const d = ctx.getImageData(0, 0, w, h).data;
      const g = new Uint8Array(w * h);
      for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
      soften(g, w, h);
      return g;
    };
    const refFull = read(this.W, this.H);
    const refCoarse = read(this.cw, this.ch);
    bmp.close();
    const covered = (x: number, y: number) => this.inObstacle(x, y);
    for (const t of this.targets) {
      const r = this.clampRect(t.region);
      const rc = { x: Math.round(r.x / C), y: Math.round(r.y / C), width: Math.round(r.width / C), height: Math.round(r.height / C) };
      const coarse = gridPoints(refCoarse, this.cw, this.ch, rc, COARSE_STEP, (x, y) => covered(x * C, y * C));
      this.states.push({
        t,
        r,
        rc,
        coarse,
        wide: subset(coarse, WIDE_POINTS),
        fine: spreadPoints(refFull, this.W, this.H, r, FINE_CELL, covered),
        dx: 0,
        dy: 0,
        vx: 0,
        vy: 0,
        misses: 0,
        shown: { dx: 0, dy: 0 },
        since: 0,
      });
    }
    if (this.stopped) return;

    // The live view (the main process picks the display, and allows it only
    // while marks are showing and screen sharing is on).
    const stream = await navigator.mediaDevices.getDisplayMedia({
      audio: false,
      video: { frameRate: { ideal: 60 }, width: { ideal: this.info.width }, height: { ideal: this.info.height } },
    });
    if (this.stopped) {
      for (const tr of stream.getTracks()) tr.stop();
      return;
    }
    this.stream = stream;

    // Frames straight from the capture, newest only.
    const reader = new Processor({ track: stream.getVideoTracks()[0], maxBufferSize: 1 }).readable.getReader();
    try {
      while (!this.stopped) {
        const { value: frame, done } = await reader.read();
        if (done || !frame) break;
        try {
          if (!this.stopped && (await this.load(frame))) this.run();
        } finally {
          frame.close();
        }
      }
    } finally {
      void reader.cancel().catch(() => undefined);
    }
  }

  stop() {
    this.stopped = true;
    for (const tr of this.stream?.getTracks() ?? []) tr.stop();
    this.stream = null;
  }

  /** Copies the frame's brightness out (no trip through the graphics card). False if it can't be read. */
  private async load(frame: VideoFrame): Promise<boolean> {
    const fw = frame.displayWidth;
    const fh = frame.displayHeight;
    const size = frame.allocationSize();
    if (this.buf.length < size) this.buf = new Uint8Array(size);
    const layout = await frame.copyTo(this.buf);
    const fmt = frame.format ?? "";
    if (fmt.startsWith("I420") || fmt.startsWith("NV12") || fmt.startsWith("I422") || fmt.startsWith("I444")) {
      // The first plane already is brightness.
      this.luma = this.buf;
      this.lumaOffset = layout[0].offset;
      this.stride = layout[0].stride;
      this.lut = frame.colorSpace?.fullRange ? FULL : LIMITED;
    } else if (fmt.startsWith("RGB") || fmt.startsWith("BGR")) {
      const n = fw * fh;
      if (this.luma === this.buf || this.luma.length < n) this.luma = new Uint8Array(n);
      const [r, b] = fmt.startsWith("RGB") ? [0, 2] : [2, 0];
      const src = this.buf;
      const s = layout[0].stride;
      for (let y = 0, j = 0; y < fh; y++) {
        for (let x = 0, i = layout[0].offset + y * s; x < fw; x++, i += 4, j++) this.luma[j] = (src[i + r] * 77 + src[i + 1] * 150 + src[i + b] * 29) >> 8;
      }
      this.lumaOffset = 0;
      this.stride = fw;
      this.lut = FULL;
    } else {
      return false;
    }
    const c = this.info.crop;
    this.cropX = c ? c.x * fw : 0;
    this.cropY = c ? c.y * fh : 0;
    this.k = (c ? c.w * fw : fw) / this.W;
    this.frameAt = frame.timestamp / 1000;
    return true;
  }

  private run() {
    const t0 = performance.now();
    try {
      this.step();
    } catch (err) {
      console.warn("tracking frame failed", err);
    }
    const ms = performance.now() - t0;
    this.stats.frames++;
    this.stats.ms += ms;
    this.stats.worst = Math.max(this.stats.worst, ms);
  }

  // ---- per frame ---------------------------------------------------------------
  /** True if the frame looks the same as the last one (checked on a sparse grid). */
  private unchanged() {
    const { luma, stride, k } = this;
    const n = 48 * 27;
    const fresh = this.sample.length !== n;
    if (fresh) this.sample = new Uint8Array(n);
    let same = !fresh;
    for (let gy = 0, i = 0; gy < 27; gy++) {
      const row = this.lumaOffset + Math.round(this.cropY + ((gy + 0.5) * this.H * k) / 27) * stride;
      const cy = Math.floor(((gy + 0.5) * this.H) / 27 / C);
      for (let gx = 0; gx < 48; gx++, i++) {
        // (Glimpse's own drawings don't count: an arrow keeps nudging.)
        if (this.maskCoarse[cy * this.cw + Math.floor(((gx + 0.5) * this.W) / 48 / C)]) continue;
        const v = luma[row + Math.round(this.cropX + ((gx + 0.5) * this.W * k) / 48)];
        if (v !== this.sample[i]) {
          same = false;
          this.sample[i] = v;
        }
      }
    }
    return same;
  }

  private step() {
    this.frames++;
    this.still = this.unchanged() ? this.still + 1 : 0;
    // After a change, keep looking for a little while (a mark waiting to come
    // back, or a lost one, gets its tries); once the screen has been still for
    // that long, rest until something changes.
    const waiting = this.states.some((s) => !s.shown && s.misses === 0); // found, about to come back
    if (this.still > STILL_FRAMES && !waiting) return;
    // Live picture at quarter size (an average of 4 pixels in each 4 × 4 square).
    const { luma, lut, stride, k, cw, ch } = this;
    const live = this.liveCoarse;
    const step = C * k;
    const a = Math.round(step / 4);
    const b = Math.round((3 * step) / 4);
    const maxX = Math.floor(this.cropX + this.W * k) - 1;
    const maxY = Math.floor(this.cropY + this.H * k) - 1;
    for (let y = 0; y < ch; y++) {
      const y0 = Math.min(maxY, Math.round(this.cropY + y * step) + a);
      const y1 = Math.min(maxY, Math.round(this.cropY + y * step) + b);
      const r0 = this.lumaOffset + y0 * stride;
      const r1 = this.lumaOffset + y1 * stride;
      for (let x = 0; x < cw; x++) {
        const xb = Math.round(this.cropX + x * step);
        const x0 = Math.min(maxX, xb + a);
        const x1 = Math.min(maxX, xb + b);
        live[y * cw + x] = lut[(luma[r0 + x0] + luma[r0 + x1] + luma[r1 + x0] + luma[r1 + x1]) >> 2];
      }
    }
    soften(live, cw, ch);

    // Which of it is Glimpse's own: its windows, and its drawings as they were when this frame was taken.
    const m = this.maskCtx;
    m.setTransform(1, 0, 0, 1, 0, 0);
    m.clearRect(0, 0, cw, ch);
    m.setTransform(1 / C, 0, 0, 1 / C, 0, 0);
    m.fillStyle = "#000";
    m.strokeStyle = "#000";
    for (const o of this.obstacles) m.fillRect(o.x - 8, o.y - 8, o.width + 16, o.height + 16);
    this.paintOwn(m);
    const md = m.getImageData(0, 0, cw, ch).data;
    for (let i = 3, j = 0; j < this.maskCoarse.length; i += 4, j++) this.maskCoarse[j] = md[i];

    for (const s of this.states) this.follow(s);
  }

  private inObstacle(x: number, y: number) {
    for (const o of this.obstacles) if (x >= o.x - 8 && x < o.x + o.width + 8 && y >= o.y - 8 && y < o.y + o.height + 8) return true;
    return false;
  }

  private follow(s: State) {
    // Where it should be by now, in quarter-size pixels.
    const px = Math.round((s.dx + s.vx) / C);
    const py = Math.round((s.dy + s.vy) / C);
    let best = this.searchCoarse(s.coarse, s.rc, px, py, LOCAL_X, LOCAL_Y);
    let found = best.cost <= LOOK_CLOSER ? this.searchFine(s, best.x * C, best.y * C) : null;
    // Lost (a big jump, or it went off screen): look over the whole height, now and then.
    if (!found && (s.misses < 2 || this.frames % 5 === 0)) {
      const wide = this.searchWide(s, px);
      if (wide) {
        best = this.searchCoarse(s.coarse, s.rc, wide.x, wide.y, 2, 2);
        found = this.searchFine(s, best.x * C, best.y * C);
      }
    }
    if (import.meta.env.DEV && this.stats.log.length < 600)
      this.stats.log.push({ p: [px * C, py * C], coarse: [best.x * C, best.y * C, +best.cost.toFixed(2)], fine: this.lastFine, found: !!found });
    if (!found) {
      // Gone (covered, or scrolled away): hide its mark until it turns up again.
      s.vx = s.vy = 0;
      if (++s.misses >= 2 && s.shown) {
        s.shown = null;
        s.t.place(null);
      }
      return;
    }
    const moved = found.x !== s.dx || found.y !== s.dy;
    s.vx = Math.max(-240, Math.min(240, found.x - s.dx));
    s.vy = Math.max(-240, Math.min(240, found.y - s.dy));
    if (moved || s.misses) s.since = this.frameAt;
    s.dx = found.x;
    s.dy = found.y;
    s.misses = 0;
    const near = (a: { dx: number; dy: number }) => Math.abs(a.dx - found.x) <= 1 && Math.abs(a.dy - found.y) <= 1;
    if (s.shown) {
      if (near(s.shown)) return;
      // It's moving: step aside.
      s.shown = null;
      s.t.place(null);
      return;
    }
    // Back once it has stayed put for a moment.
    if (this.frameAt - s.since >= SETTLE_MS) {
      s.shown = { dx: found.x, dy: found.y };
      if (import.meta.env.DEV) this.stats.moves.push({ t: Date.now(), dx: found.x, dy: found.y });
      s.t.place(s.shown);
    }
  }

  /** Cost of points `p` (patch corner at `rc`) placed at quarter-size offset (ox, oy). */
  private cost(p: Points, rc: Rect, ox: number, oy: number) {
    const live = this.liveCoarse;
    const mask = this.maskCoarse;
    const cw = this.cw;
    const ch = this.ch;
    const bx = rc.x + ox;
    const by = rc.y + oy;
    let off = 0;
    let far = 0;
    let on = 0;
    let n = 0;
    for (let i = 0; i < p.x.length; i++) {
      const lx = p.x[i] + bx;
      const ly = p.y[i] + by;
      if (lx < 0 || ly < 0 || lx >= cw || ly >= ch) continue;
      on++;
      const j = ly * cw + lx;
      if (mask[j]) continue;
      const d = p.v[i] - live[j];
      const a = d < 0 ? -d : d;
      if (a > AGREE_QUARTER) off++;
      far += a < CAP ? a : CAP;
      n++;
    }
    return on < p.x.length * MIN_SEEN || n < p.x.length * MIN_USED ? Infinity : (off + far / CAP) / (2 * n);
  }

  private searchCoarse(p: Points, rc: Rect, cx: number, cy: number, rx: number, ry: number) {
    let best = { x: cx, y: cy, cost: Infinity };
    for (let oy = cy - ry; oy <= cy + ry; oy++) {
      for (let ox = cx - rx; ox <= cx + rx; ox++) {
        const c = this.cost(p, rc, ox, oy) + MOVE_COST * (Math.abs(ox - cx) + Math.abs(oy - cy));
        if (c < best.cost) best = { x: ox, y: oy, cost: c };
      }
    }
    return best;
  }

  /** Over the whole height (and a little sideways) with a few points: the best spot, if any is close. */
  private searchWide(s: State, cx: number) {
    let best = { x: cx, y: 0, cost: Infinity };
    const top = -(s.rc.y + s.rc.height);
    const bottom = this.ch - s.rc.y;
    for (let oy = top; oy <= bottom; oy++) {
      for (let ox = cx - WIDE_X; ox <= cx + WIDE_X; ox += 2) {
        const c = this.cost(s.wide, s.rc, ox, oy);
        if (c < best.cost) best = { x: ox, y: oy, cost: c };
      }
    }
    return best.cost <= LOOK_CLOSER ? best : null;
  }

  /** The exact spot (overlay pixels) near (cx, cy), or null if the patch isn't there. */
  private searchFine(s: State, cx: number, cy: number): { x: number; y: number; cost: number; off: number } | null {
    const r = s.r;
    // The live picture under the patch's new spot, plus a margin, at full size.
    const wx = r.x + cx - FINE_X;
    const wy = r.y + cy - FINE_Y;
    const ww = r.width + 2 * FINE_X;
    const wh = r.height + 2 * FINE_Y;
    if (this.fineLive.length < ww * wh) this.fineLive = new Uint8Array(ww * wh);
    const live = this.fineLive;
    const { luma, lut, stride, k } = this;
    const maxX = Math.floor(this.cropX + this.W * k) - 1;
    const maxY = Math.floor(this.cropY + this.H * k) - 1;
    for (let y = 0; y < wh; y++) {
      const sy = Math.min(maxY, Math.max(0, Math.round(this.cropY + (wy + y) * k)));
      const row = this.lumaOffset + sy * stride;
      for (let x = 0; x < ww; x++) {
        const sx = Math.min(maxX, Math.max(0, Math.round(this.cropX + (wx + x) * k)));
        live[y * ww + x] = lut[luma[row + sx]];
      }
    }
    soften(live, ww, wh);

    const p = s.fine;
    const mask = this.maskCoarse;
    const cw = this.cw;
    let best: { x: number; y: number; cost: number; off: number } | null = null;
    for (let oy = -FINE_Y; oy <= FINE_Y; oy++) {
      for (let ox = -FINE_X; ox <= FINE_X; ox++) {
        let off = 0;
        let far = 0;
        let on = 0;
        let n = 0;
        for (let i = 0; i < p.x.length; i++) {
          const x = p.x[i] + FINE_X + ox; // in the window
          const y = p.y[i] + FINE_Y + oy;
          const sx = wx + x; // on screen
          const sy = wy + y;
          if (sx < 0 || sy < 0 || sx >= this.W || sy >= this.H) continue;
          on++;
          if (mask[(sy >> 2) * cw + (sx >> 2)]) continue;
          const d = p.v[i] - live[y * ww + x];
          const a = d < 0 ? -d : d;
          if (a > AGREE_FULL) off++;
          far += a < CAP ? a : CAP;
          n++;
        }
        if (on < p.x.length * MIN_SEEN || n < p.x.length * MIN_USED) continue;
        const c = (off + far / CAP) / (2 * n);
        if (!best || c < best.cost) best = { x: cx + ox, y: cy + oy, cost: c, off: off / n };
      }
    }
    if (import.meta.env.DEV) this.lastFine = best && [best.x, best.y, +best.cost.toFixed(2), +best.off.toFixed(2)];
    return best && best.cost <= FOUND ? best : null;
  }

  private clampRect(r: Rect): Rect {
    const x = Math.max(0, Math.round(r.x));
    const y = Math.max(0, Math.round(r.y));
    return { x, y, width: Math.max(16, Math.min(this.W - x, Math.round(r.width))), height: Math.max(16, Math.min(this.H - y, Math.round(r.height))) };
  }
}
