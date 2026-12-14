// Copies the voice-activity-detection model, its audio worklet and the
// onnxruntime-web WASM files into the renderer's public folder, so the
// talk window can load them from disk (works offline and in packaged builds).
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const dest = join("src", "renderer", "public", "vad");
mkdirSync(dest, { recursive: true });

const vadDist = join("node_modules", "@ricky0123", "vad-web", "dist");
const ortDist = join("node_modules", "onnxruntime-web", "dist");
if (!existsSync(vadDist) || !existsSync(ortDist)) {
  console.warn("[copy-vad-assets] vad-web or onnxruntime-web not installed yet; skipping");
  process.exit(0);
}

let copied = 0;
// Only what the app uses: the Silero v5 model and the plain (CPU) WASM runtime.
rmSync(dest, { recursive: true, force: true });
mkdirSync(dest, { recursive: true });
for (const f of readdirSync(vadDist)) {
  if (f === "silero_vad_v5.onnx" || f === "vad.worklet.bundle.min.js") {
    cpSync(join(vadDist, f), join(dest, f));
    copied++;
  }
}
for (const f of readdirSync(ortDist)) {
  if (/^ort-wasm-simd-threaded\.(wasm|mjs)$/.test(f)) {
    cpSync(join(ortDist, f), join(dest, f));
    copied++;
  }
}
console.log(`[copy-vad-assets] copied ${copied} files to ${dest}`);
