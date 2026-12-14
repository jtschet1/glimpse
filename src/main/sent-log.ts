// An optional, local record of everything Glimpse sends to the AI, so a helper
// can check exactly what left the computer. It hooks the HTTP layer the SDK
// uses, so what's recorded is the request body as it was actually sent.
//
// Each request gets a folder: sent-to-ai/<date>/<time>/ with
//   request.txt   a plain summary of what's new in this request
//   request.json  the full request body, with screenshots replaced by file names
//   screenshot-N.jpg  the screenshots sent for the first time in this request
// Headers (and so the API key) are never recorded. Days older than a week are deleted.
import { app } from "electron";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const KEEP_DAYS = 7;
const root = () => {
  const dir = join(app.getPath("userData"), "sent-to-ai");
  // Copies kept before other providers were supported lived in "sent-to-claude".
  const old = join(app.getPath("userData"), "sent-to-claude");
  if (existsSync(old) && !existsSync(dir)) renameSync(old, dir);
  return dir;
};
const log = (...a: unknown[]) => console.log("[glimpse]", ...a);

type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

/** Wraps fetch so chat requests (Claude's or OpenAI-style) are recorded while `enabled()` is true. */
export function recordingFetch(enabled: () => boolean): Fetch {
  return (input, init) => {
    try {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (enabled() && init?.method?.toUpperCase() === "POST" && /\/(v1\/messages|chat\/completions)(\?|$)/.test(url)) {
        record(url, typeof init.body === "string" ? init.body : null);
      }
    } catch (err) {
      log("could not record request:", err); // never block the request itself
    }
    return fetch(input, init);
  };
}

interface Block {
  type: string;
  text?: string;
  content?: unknown;
  is_error?: boolean;
  /** Claude's image format. */
  source?: { type: string; media_type?: string; data?: string };
  /** OpenAI's image format: a data: URL. */
  image_url?: { url: string };
}

/** The image data in a block (either format), and a setter to replace it. */
function imageOf(b: Block): { base64: string; mediaType: string; replace: (s: string) => void } | null {
  if (b.type === "image" && b.source?.type === "base64" && b.source.data) {
    const src = b.source;
    return { base64: src.data!, mediaType: src.media_type ?? "image/jpeg", replace: (s) => (src.data = s) };
  }
  const m = b.type === "image_url" ? /^data:([^;]+);base64,(.*)$/s.exec(b.image_url?.url ?? "") : null;
  if (m) return { base64: m[2], mediaType: m[1], replace: (s) => (b.image_url!.url = s) };
  return null;
}

function record(url: string, body: string | null) {
  const now = new Date();
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}-${pad(now.getMilliseconds(), 3)}`;
  const dir = join(root(), day, time);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  pruneOldDays();

  const lines = [`Sent on ${now.toLocaleString()}`, `Address: ${url}`];
  if (body === null) {
    lines.push("", "(The request body was not plain text, so it could not be recorded.)");
    writeFileSync(join(dir, "request.txt"), lines.join("\n") + "\n", { mode: 0o600 });
    return;
  }

  const req = JSON.parse(body) as { model?: string; messages?: { role: string; content: string | Block[] }[] };
  const messages = req.messages ?? [];
  const firstTurn = messages[0]?.role === "system" ? 1 : 0; // OpenAI-style requests carry the instructions as a message
  const last = messages.length - 1;
  let newShots = 0;
  let earlierShots = 0;

  // Save new screenshots as files and replace every image's data with a short reference.
  messages.forEach((m, i) => {
    if (typeof m.content === "string") return;
    for (const b of m.content) {
      const img = imageOf(b);
      if (!img) continue;
      const kb = Math.round((img.base64.length * 3) / 4 / 1024);
      if (i === last) {
        const name = `screenshot-${++newShots}.${img.mediaType === "image/png" ? "png" : "jpg"}`;
        writeFileSync(join(dir, name), Buffer.from(img.base64, "base64"), { mode: 0o600 });
        img.replace(`[${name}, ${kb} KB]`);
      } else {
        earlierShots++;
        img.replace(`[an earlier screenshot from this conversation, ${kb} KB; see the earlier entries]`);
      }
    }
  });
  writeFileSync(join(dir, "request.json"), JSON.stringify(req, null, 2), { mode: 0o600 });

  lines.push(`Model: ${req.model ?? "?"}`, "", "New in this request:");
  const newest = messages[last];
  const blocks: Block[] = !newest ? [] : typeof newest.content === "string" ? [{ type: "text", text: newest.content }] : newest.content;
  let shot = 0;
  for (const b of blocks) {
    if (b.type === "image" || b.type === "image_url") lines.push(`  - A screenshot: screenshot-${++shot}.jpg`);
    else if (b.type === "text") lines.push("  - Text:", ...String(b.text).split("\n").map((l) => `      ${l}`));
    else if (b.type === "tool_result") lines.push(`  - A note that Glimpse's previous reply ${b.is_error ? "could not be read" : "was spoken and shown"}.`);
    else lines.push(`  - ${b.type}`);
  }
  if (newShots === 0) lines.push("  - No screenshot.");
  lines.push(
    "",
    "Also in this request, as in every one: Glimpse's instructions (the system prompt) and the conversation so far,",
    last === firstTurn
      ? "which is empty: this is the start of a conversation."
      : `which is ${last - firstTurn} earlier message${last - firstTurn === 1 ? "" : "s"}${earlierShots ? ` including ${earlierShots} earlier screenshot${earlierShots === 1 ? "" : "s"}` : ""}.`,
    "Claude needs the earlier turns to follow the conversation. Everything is in request.json.",
  );
  writeFileSync(join(dir, "request.txt"), lines.join("\n") + "\n", { mode: 0o600 });
}

let prunedOn = "";
function pruneOldDays() {
  const today = new Date().toDateString();
  if (prunedOn === today) return;
  prunedOn = today;
  const cutoff = Date.now() - KEEP_DAYS * 24 * 60 * 60 * 1000;
  for (const day of listDays()) {
    const t = Date.parse(`${day}T00:00:00`);
    if (!Number.isNaN(t) && t < cutoff) rmSync(join(root(), day), { recursive: true, force: true });
  }
}

function listDays(): string[] {
  return existsSync(root()) ? readdirSync(root()).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)) : [];
}

/** The folder, created if needed, for opening in the file manager. */
export function sentLogFolder(): string {
  mkdirSync(root(), { recursive: true, mode: 0o700 });
  return root();
}

/** How many requests are on disk. */
export function sentLogCount(): number {
  pruneOldDays();
  return listDays().reduce((n, day) => n + readdirSync(join(root(), day)).length, 0);
}

export function clearSentLog() {
  rmSync(root(), { recursive: true, force: true });
}
