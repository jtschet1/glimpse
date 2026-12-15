// The copy box: text Glimpse wrote for the person (an email, a search, some
// code) with one big Copy button, so they can paste it where it goes.
import { followTheme } from "../shared/theme";

followTheme();
const g = window.glimpse;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const box = $("box");
const textEl = $("text");
const hint = $("hint");
let text = "";
let paste = "Ctrl+V";
let fadeTimer: number | undefined;
const FADE_AFTER_COPY_MS = 4000;

function cancelFade() {
  window.clearTimeout(fadeTimer);
  box.classList.remove("leaving");
}

function reportHeight() {
  // Natural height of the box with all its text, so the window can fit it.
  const pre = textEl.style.maxHeight;
  textEl.style.maxHeight = "none";
  const h = box.scrollHeight + textEl.scrollHeight - textEl.clientHeight + 24;
  textEl.style.maxHeight = pre;
  g.copyHeight(h);
}

g.onCopy((c) => {
  text = c.text;
  paste = c.paste;
  $("title").textContent = c.title || "Text to copy";
  textEl.textContent = c.text;
  textEl.classList.toggle("code", !!c.code);
  textEl.scrollTop = 0;
  cancelFade();
  box.classList.remove("copied");
  $("copy-label").textContent = "Copy";
  hint.textContent = "Copy it, then paste it where it goes.";
  // Replay the entrance so a replaced text is noticed.
  box.style.animation = "none";
  void box.offsetWidth;
  box.style.animation = "";
  requestAnimationFrame(reportHeight);
});

$("copy").addEventListener("click", () => {
  g.copyText(text);
  box.classList.add("copied");
  $("copy-label").textContent = "Copied";
  hint.textContent = "Now click where it goes and press ";
  const key = document.createElement("kbd");
  key.textContent = paste;
  hint.append(key, ".");
  // Fade away a few seconds later, once they've had time to read the hint.
  cancelFade();
  fadeTimer = window.setTimeout(() => {
    box.classList.add("leaving");
    fadeTimer = window.setTimeout(() => g.closeCopy(), 700);
  }, FADE_AFTER_COPY_MS);
});

// Hovering the box keeps it open (they may want to copy again or read it).
box.addEventListener("mouseenter", () => {
  if (box.classList.contains("copied")) cancelFade();
});
box.addEventListener("mouseleave", () => {
  if (!box.classList.contains("copied")) return;
  fadeTimer = window.setTimeout(() => {
    box.classList.add("leaving");
    fadeTimer = window.setTimeout(() => g.closeCopy(), 700);
  }, FADE_AFTER_COPY_MS);
});

$("close").addEventListener("click", () => g.closeCopy());
