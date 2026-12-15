// Draws Glimpse's hints (arrows, boxes, circles) in a click-through window that
// covers the screen, as if with a glowing marker: a pen tip travels along each
// stroke, one mark after another. Coordinates arrive in this window's pixels.
import type { Mark, Rect } from "../../shared/types";
import { followTheme } from "../shared/theme";
import { Tracker } from "./tracker";

followTheme();

const NS = "http://www.w3.org/2000/svg";
const svg = document.getElementById("canvas") as unknown as SVGSVGElement;
const FADE_AFTER_MS = 90_000;
const LAYERS = ["edge", "bloom", "ink", "shine"] as const;
let fadeTimer: number | undefined;
let frame: number | undefined;
let tracker: Tracker | null = null;

/** One mark on screen: everything it drew, moved together when the page scrolls. */
interface Drawn {
  group: SVGGElement;
  /** The stroke paths, in the mark's own coordinates (for masking it out of the live view). */
  paths: string[];
  label: Rect | null;
  /** The patch of screen it points at, to find again after a scroll. */
  region: Rect;
  /** How far it's been moved from where it was drawn. */
  dx: number;
  dy: number;
  paths2d?: Path2D[];
}
let drawn: Drawn[] = [];
let current: Drawn; // the mark being built

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, parent?: Element) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  parent?.appendChild(node);
  return node;
}

// ---- the drawing timeline ------------------------------------------------------
/** One pen stroke: the same path in every layer, revealed together. */
interface Stroke {
  owner: Drawn;
  layers: SVGPathElement[];
  length: number;
  start: number;
  duration: number;
}
interface Step {
  at: number;
  run: () => void;
}
let strokes: Stroke[] = [];
let steps: Step[] = [];
let cursor = 0; // ms into the timeline where the next stroke starts

/** Like a hand: speeds up, then slows into the end of the stroke. */
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

function stroke(parent: Element, d: string, pause = 70): Stroke {
  const layers = LAYERS.map((cls) => el("path", { d, class: cls }, parent));
  const length = layers[0].getTotalLength();
  for (const p of layers) {
    p.style.strokeDasharray = `${length + 2} ${length + 2}`;
    p.style.strokeDashoffset = String(length + 2);
  }
  const duration = Math.min(900, 240 + length * 1.1);
  current.paths.push(d);
  const s: Stroke = { owner: current, layers, length, start: cursor, duration };
  strokes.push(s);
  cursor += duration + pause;
  return s;
}

/** Run something once the timeline reaches the current point (after the strokes so far). */
function then(run: () => void, delay = 0) {
  steps.push({ at: cursor + delay, run });
}

function play() {
  const tip = el("g", { class: "tip" }, svg);
  el("circle", { r: 11, class: "halo" }, tip);
  el("circle", { r: 4, class: "core" }, tip);
  let t0: number | undefined;
  const total = cursor;
  const tick = (now: number) => {
    t0 ??= now; // start when the window is actually showing frames
    const t = now - t0;
    let drawing: { x: number; y: number } | null = null;
    for (const s of strokes) {
      const p = Math.min(1, Math.max(0, (t - s.start) / s.duration));
      const shown = ease(p) * s.length;
      for (const layer of s.layers) layer.style.strokeDashoffset = String(s.length + 2 - shown);
      if (p > 0 && p < 1) {
        const pt = s.layers[2].getPointAtLength(shown);
        drawing = { x: pt.x + s.owner.dx, y: pt.y + s.owner.dy };
      }
    }
    tipAt = drawing;
    while (steps.length && steps[0].at <= t) steps.shift()!.run();
    if (drawing) tip.setAttribute("transform", `translate(${drawing.x} ${drawing.y})`);
    tip.classList.toggle("on", !!drawing);
    if (t < total + 200 || steps.length) frame = requestAnimationFrame(tick);
    else tip.remove();
  };
  frame = requestAnimationFrame(tick);
}

// ---- labels --------------------------------------------------------------------
function label(text: string, x: number, y: number) {
  const g = el("g", { class: "label" }, current.group);
  const t = el("text", { x, y }, g);
  t.textContent = text;
  const w = t.getComputedTextLength() + 48;
  const h = 40;
  // Keep the label on screen.
  const cx = Math.min(Math.max(x, w / 2 + 10), innerWidth - w / 2 - 10);
  const cy = Math.min(Math.max(y, h / 2 + 10), innerHeight - h / 2 - 10);
  t.setAttribute("x", String(cx - w / 2 + 32));
  t.setAttribute("y", String(cy));
  g.insertBefore(el("rect", { x: cx - w / 2, y: cy - h / 2, width: w, height: h, rx: h / 2 }), t);
  g.insertBefore(el("circle", { cx: cx - w / 2 + 18, cy, r: 4.5 }), t);
  current.label = { x: cx - w / 2, y: cy - h / 2, width: w, height: h };
  then(() => g.classList.add("on"), 40);
}

/** Small deterministic wobble so marks look hand-drawn rather than mechanical. */
function wobble(seed: number) {
  let s = seed;
  return () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280 - 0.5;
  };
}

// ---- marks ---------------------------------------------------------------------
/** Starts a new mark that follows `region` of the screen. */
function begin(region: Rect) {
  current = { group: el("g", { class: "track" }, svg), paths: [], label: null, region, dx: 0, dy: 0 };
  drawn.push(current);
}

/** A patch centred on (cx, cy) with plenty of surroundings: big enough to tell apart from look-alikes. */
function around(cx: number, cy: number, w: number, h: number): Rect {
  const width = Math.min(640, Math.max(280, w));
  const height = Math.min(440, Math.max(200, h));
  return { x: cx - width / 2, y: cy - height / 2, width, height };
}

/** Where the pen tip is, while drawing (overlay coordinates). */
let tipAt: { x: number; y: number } | null = null;

/** Paints everything this overlay shows, so the tracker can ignore it. */
function paintOwn(ctx: OffscreenCanvasRenderingContext2D) {
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const m of drawn) {
    if (m.paths2d?.length !== m.paths.length) m.paths2d = m.paths.map((d) => new Path2D(d)); // (strokes can be added while drawing)
    ctx.save();
    ctx.translate(m.dx, m.dy);
    ctx.lineWidth = 50; // ink, glow and the arrow's nudge
    for (const p of m.paths2d) ctx.stroke(p);
    if (m.label) ctx.fillRect(m.label.x - 12, m.label.y - 12, m.label.width + 24, m.label.height + 24);
    ctx.restore();
  }
  if (tipAt) {
    ctx.beginPath();
    ctx.arc(tipAt.x, tipAt.y, 32, 0, Math.PI * 2);
    ctx.fill();
  }
  if (looked.classList.contains("show")) {
    // The green edge glow after a screenshot.
    const b = 90;
    ctx.fillRect(0, 0, innerWidth, b);
    ctx.fillRect(0, innerHeight - b, innerWidth, b);
    ctx.fillRect(0, 0, b, innerHeight);
    ctx.fillRect(innerWidth - b, 0, b, innerHeight);
  }
}

function drawArrow(m: Extract<Mark, { type: "arrow" }>, i: number) {
  const W = innerWidth;
  const H = innerHeight;
  // Come in from the side with more room, angled, like someone pointing.
  const dx = m.x > W * 0.6 ? -1 : 1;
  const dy = m.y > H * 0.55 ? -1 : 1;
  const len = 160;
  const tail = { x: m.x + dx * len * 0.8, y: m.y + dy * len * 0.6 };
  const ang = Math.atan2(m.y - tail.y, m.x - tail.x);
  const gap = 12; // stop just short of the target so it stays visible
  const tip = { x: m.x - Math.cos(ang) * gap, y: m.y - Math.sin(ang) * gap };
  // Bow the shaft a little, the way a quick hand stroke curves.
  const mid = { x: (tail.x + tip.x) / 2, y: (tail.y + tip.y) / 2 };
  const bow = 24 * (i % 2 ? -1 : 1);
  const ctrl = { x: mid.x - Math.sin(ang) * bow, y: mid.y + Math.cos(ang) * bow };
  const endAng = Math.atan2(tip.y - ctrl.y, tip.x - ctrl.x);
  const head = 32;
  const a1 = endAng + Math.PI - 0.52;
  const a2 = endAng + Math.PI + 0.48;

  begin(around(m.x, m.y, 420, 300));
  const g = el("g", {}, current.group);
  stroke(g, `M${tail.x},${tail.y} Q${ctrl.x},${ctrl.y} ${tip.x},${tip.y}`, 40);
  // The head in one stroke: barb, into the point, out the other barb.
  stroke(
    g,
    `M${tip.x + Math.cos(a1) * head},${tip.y + Math.sin(a1) * head} L${tip.x},${tip.y} L${tip.x + Math.cos(a2) * head * 0.92},${tip.y + Math.sin(a2) * head * 0.92}`,
  );
  then(() => {
    g.style.setProperty("--nx", `${Math.cos(ang) * 7}px`);
    g.style.setProperty("--ny", `${Math.sin(ang) * 7}px`);
    g.classList.add("nudge");
  });
  if (m.label) label(m.label, tail.x + dx * 24, tail.y + dy * 30);
}

function drawBox(m: Extract<Mark, { type: "box" }>, i: number) {
  const pad = 7;
  const x = m.x - pad;
  const y = m.y - pad;
  const w = m.width + pad * 2;
  const h = m.height + pad * 2;
  const r = Math.min(16, w / 4, h / 4);
  const rnd = wobble(i + 7);
  const j = () => rnd() * 3;
  // One continuous stroke around, overshooting the start a little.
  const d =
    `M${x + r},${y + j()} L${x + w - r},${y + j()} Q${x + w},${y} ${x + w + j()},${y + r} ` +
    `L${x + w + j()},${y + h - r} Q${x + w},${y + h} ${x + w - r},${y + h + j()} ` +
    `L${x + r},${y + h + j()} Q${x},${y + h} ${x + j()},${y + h - r} L${x + j()},${y + r} Q${x},${y} ${x + r + 14},${y - 2}`;
  begin(around(m.x + m.width / 2, m.y + m.height / 2, m.width + 280, m.height + 240));
  stroke(current.group, d);
  if (m.label) label(m.label, x + w / 2, y > 64 ? y - 32 : y + h + 32);
}

function drawCircle(m: Extract<Mark, { type: "circle" }>, i: number) {
  // A marker loop that overshoots its start, like a quick hand-drawn circle.
  const rx = m.radius + 12;
  const ry = m.radius + 8;
  const rnd = wobble(i + 3);
  const steps = 56;
  const start = -2.2;
  const sweep = Math.PI * 2 + 0.5;
  const pts: string[] = [];
  for (let k = 0; k <= steps; k++) {
    const a = start + (sweep * k) / steps;
    const grow = 1 + (k / steps) * 0.07 + rnd() * 0.012;
    pts.push(`${m.x + Math.cos(a) * rx * grow},${m.y + Math.sin(a) * ry * grow}`);
  }
  begin(around(m.x, m.y, 2 * rx + 280, 2 * ry + 240));
  stroke(current.group, `M${pts.join(" L")}`);
  if (m.label) label(m.label, m.x, m.y + ry + 34);
}

// ---- lifecycle -----------------------------------------------------------------
function clear() {
  tracker?.stop();
  tracker = null;
  drawn = [];
  tipAt = null;
  window.clearTimeout(fadeTimer);
  if (frame !== undefined) cancelAnimationFrame(frame);
  frame = undefined;
  strokes = [];
  steps = [];
  cursor = 0;
  for (const node of Array.from(svg.children)) if (node.tagName !== "defs") node.remove();
  document.getElementById("looked")?.classList.remove("show");
}

window.glimpse.onClear(clear);
// Settings turned off "Put marks back after I scroll": stop watching now.
window.glimpse.onUntrack(() => {
  tracker?.stop();
  tracker = null;
});
window.glimpse.onObstacles((rects) => tracker?.setObstacles(rects));

const looked = document.getElementById("looked")!;
window.glimpse.onLooked((top = 0) => {
  looked.style.setProperty("--top", `${top}px`);
  looked.classList.remove("show");
  void looked.offsetWidth; // restart the animation
  looked.classList.add("show");
});

window.glimpse.onMarks(({ marks, track }) => {
  clear();
  marks.forEach((m, i) => {
    if (i > 0) cursor += 140; // a beat between marks, like lifting the pen
    if (m.type === "arrow") drawArrow(m, i);
    else if (m.type === "box") drawBox(m, i);
    else drawCircle(m, i);
  });
  steps.sort((a, b) => a.at - b.at);
  play();
  if (track) {
    const t = new Tracker(
      track,
      drawn.map((m) => ({
        region: m.region,
        // Step aside while the page moves; come back where it belongs once it's still.
        place: (at) => {
          if (at) {
            m.dx = at.dx;
            m.dy = at.dy;
            m.group.setAttribute("transform", `translate(${at.dx} ${at.dy})`);
          }
          m.group.classList.toggle("gone", !at);
        },
      })),
      paintOwn,
    );
    tracker = t;
    t.start().catch((err) => console.warn("marks won't come back after scrolling:", err));
  }
  fadeTimer = window.setTimeout(() => {
    tracker?.stop();
    tracker = null;
    for (const node of Array.from(svg.children)) if (node.tagName !== "defs") node.classList.add("fade");
  }, FADE_AFTER_MS);
});
