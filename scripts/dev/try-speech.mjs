// Dev-only: checks that local Whisper and Kokoro load and how fast they run.
// Usage: node scripts/dev/try-speech.mjs <16kHz mono f32le file> <cache dir>
import { readFileSync, writeFileSync } from "node:fs";
import { env, pipeline } from "@huggingface/transformers";
import { KokoroTTS } from "kokoro-js";

const [, , audioPath, cacheDir] = process.argv;
env.cacheDir = cacheDir;
const buf = readFileSync(audioPath);
const audio = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);

let t = Date.now();
const asr = await pipeline("automatic-speech-recognition", "onnx-community/whisper-base.en", { dtype: "q8", device: "cpu" });
console.log("whisper load ms", Date.now() - t);
for (let i = 0; i < 2; i++) {
  t = Date.now();
  const out = await asr(audio);
  console.log("whisper ms", Date.now() - t, JSON.stringify(out.text));
}

t = Date.now();
const tts = await KokoroTTS.from_pretrained("onnx-community/Kokoro-82M-v1.0-ONNX", { dtype: "q8", device: "cpu" });
console.log("kokoro load ms", Date.now() - t);
for (const s of ["Sure! See the little gear icon I circled in the top right corner?", "Click that, and the settings will open."]) {
  t = Date.now();
  const a = await tts.generate(s, { voice: "af_heart" });
  console.log("kokoro ms", Date.now() - t, "audio s", (a.audio.length / a.sampling_rate).toFixed(2));
  writeFileSync(cacheDir + "/tts.f32", Buffer.from(a.audio.buffer));
}
