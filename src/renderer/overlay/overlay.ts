// Draws Claude's hints (arrows, boxes, circles) in a click-through window that
// covers the screen. Coordinates arrive already in this window's pixels.
import type { Mark } from "../../shared/types";

const NS = "http://www.w3.org/2000/svg";
const svg = document.getElementById("canvas") as unknown as SVGSVGElement;
const FADE_AFTER_MS = 90_000;
let fadeTimer: number | undefined;

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, parent?: Element) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  parent?.appendChild(node);
  return node;
}

/** A path drawn twice: white underneath for contrast on any background, then the marker ink. */
function stroke(parent: Element, d: string, late = false) {
  for (const cls of ["under", "ink"]) {
    const p = el("path", { d, class: `${cls} draw${late ? " late" : ""}` }, parent);
    p.style.setProperty("--len", String(Math.ceil(p.getTotalLength()) + 2));
  }
}

function label(parent: Element, text: string, x: number, y: number) {
  const g = el("g", { class: "label" }, parent);
  const t = el("text", { x, y }, g);
  t.textContent = text;
  const w = t.getComputedTextLength() + 28;
  const h = 38;
  // Keep the label on screen.
  const cx = Math.min(Math.max(x, w / 2 + 8), innerWidth - w / 2 - 8);
  const cy = Math.min(Math.max(y, h / 2 + 8), innerHeight - h / 2 - 8);
  t.setAttribute("x", String(cx));
  t.setAttribute("y", String(cy));
  g.insertBefore(el("rect", { x: cx - w / 2, y: cy - h / 2, width: w, height: h, rx: h / 2 }), t);
}

/** Small deterministic wobble so marks look hand-drawn rather than mechanical. */
function wobble(seed: number) {
  let s = seed;
  return () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280 - 0.5;
  };
}

function drawArrow(m: Extract<Mark, { type: "arrow" }>, i: number) {
  const W = innerWidth;
  const H = innerHeight;
  // Come in from the side with more room, angled, like someone pointing.
  const dx = m.x > W * 0.6 ? -1 : 1;
  const dy = m.y > H * 0.55 ? -1 : 1;
  const len = 150;
  const tail = { x: m.x + dx * len * 0.8, y: m.y + dy * len * 0.6 };
  const ang = Math.atan2(m.y - tail.y, m.x - tail.x);
  const gap = 10; // stop just short of the target so it stays visible
  const tip = { x: m.x - Math.cos(ang) * gap, y: m.y - Math.sin(ang) * gap };
  // Bow the shaft a little.
  const mid = { x: (tail.x + tip.x) / 2, y: (tail.y + tip.y) / 2 };
  const bow = 22 * (i % 2 ? -1 : 1);
  const ctrl = { x: mid.x - Math.sin(ang) * bow, y: mid.y + Math.cos(ang) * bow };
  const endAng = Math.atan2(tip.y - ctrl.y, tip.x - ctrl.x);
  const head = 24;
  const a1 = endAng + Math.PI - 0.5;
  const a2 = endAng + Math.PI + 0.5;

  const g = el("g", { class: "mark nudge" }, svg);
  g.style.setProperty("--nx", `${Math.cos(ang) * 7}px`);
  g.style.setProperty("--ny", `${Math.sin(ang) * 7}px`);
  stroke(g, `M${tail.x},${tail.y} Q${ctrl.x},${ctrl.y} ${tip.x},${tip.y}`);
  stroke(
    g,
    `M${tip.x + Math.cos(a1) * head},${tip.y + Math.sin(a1) * head} L${tip.x},${tip.y} L${tip.x + Math.cos(a2) * head},${tip.y + Math.sin(a2) * head}`,
    true,
  );
  if (m.label) label(svg, m.label, tail.x + dx * 18, tail.y + dy * 24);
}

function drawBox(m: Extract<Mark, { type: "box" }>, i: number) {
  const pad = 6;
  const x = m.x - pad;
  const y = m.y - pad;
  const w = m.width + pad * 2;
  const h = m.height + pad * 2;
  const r = Math.min(14, w / 4, h / 4);
  const rnd = wobble(i + 7);
  const j = () => rnd() * 3;
  const d =
    `M${x + r},${y + j()} L${x + w - r},${y + j()} Q${x + w},${y} ${x + w + j()},${y + r} ` +
    `L${x + w + j()},${y + h - r} Q${x + w},${y + h} ${x + w - r},${y + h + j()} ` +
    `L${x + r},${y + h + j()} Q${x},${y + h} ${x + j()},${y + h - r} L${x + j()},${y + r} Q${x},${y} ${x + r + 4},${y - 1}`;
  const g = el("g", { class: "mark" }, svg);
  el("rect", { x, y, width: w, height: h, rx: r, class: "glow pulse" }, g);
  stroke(g, d);
  if (m.label) {
    const above = y > 60;
    label(svg, m.label, x + w / 2, above ? y - 30 : y + h + 30);
  }
}

function drawCircle(m: Extract<Mark, { type: "circle" }>, i: number) {
  // A marker loop that overshoots its start, like a quick hand-drawn circle.
  const rx = m.radius + 10;
  const ry = m.radius + 6;
  const rnd = wobble(i + 3);
  const steps = 48;
  const start = -2.2;
  const sweep = Math.PI * 2 + 0.45;
  const pts: string[] = [];
  for (let k = 0; k <= steps; k++) {
    const a = start + (sweep * k) / steps;
    const grow = 1 + (k / steps) * 0.06 + rnd() * 0.015;
    pts.push(`${m.x + Math.cos(a) * rx * grow},${m.y + Math.sin(a) * ry * grow}`);
  }
  const g = el("g", { class: "mark" }, svg);
  el("ellipse", { cx: m.x, cy: m.y, rx, ry, class: "glow pulse" }, g);
  stroke(g, `M${pts.join(" L")}`);
  if (m.label) label(svg, m.label, m.x, m.y + ry + 32);
}

function clear() {
  window.clearTimeout(fadeTimer);
  for (const node of Array.from(svg.children)) if (node.tagName !== "defs") node.remove();
  document.getElementById("looked")?.classList.remove("show");
}

window.glimpse.onClear(clear);

const looked = document.getElementById("looked")!;
window.glimpse.onLooked((top = 0) => {
  looked.style.setProperty("--top", `${top}px`);
  looked.classList.remove("show");
  void looked.offsetWidth; // restart the animation
  looked.classList.add("show");
});
window.glimpse.onMarks((marks) => {
  clear();
  marks.forEach((m, i) => {
    if (m.type === "arrow") drawArrow(m, i);
    else if (m.type === "box") drawBox(m, i);
    else drawCircle(m, i);
  });
  fadeTimer = window.setTimeout(() => {
    for (const node of Array.from(svg.children)) if (node.tagName !== "defs") node.classList.add("fade");
  }, FADE_AFTER_MS);
});
