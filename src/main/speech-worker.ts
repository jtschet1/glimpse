// Runs one local speech model in its own Electron utility process: Whisper
// (speech -> text) or Kokoro (text -> speech). (onnxruntime's native module
// doesn't run inside worker threads under Electron, so these are processes.)
// Models download from Hugging Face on first use and are cached in the app's
// user-data folder.
import { env, pipeline, type AutomaticSpeechRecognitionPipeline } from "@huggingface/transformers";
import { KokoroTTS } from "kokoro-js";

type Role = "stt" | "tts";
const role = process.argv[2] as Role;
const cacheDir = process.argv[3];
env.cacheDir = cacheDir;

const STT_MODEL = "onnx-community/whisper-base.en";
const TTS_MODEL = "onnx-community/Kokoro-82M-v1.0-ONNX";

let asr: AutomaticSpeechRecognitionPipeline | null = null;
let tts: KokoroTTS | null = null;

const port = process.parentPort;
const send = (msg: unknown) => port.postMessage(msg);

// Hugging Face reports progress per file; combine into one 0..1 number.
const files = new Map<string, { loaded: number; total: number }>();
function onProgress(p: any) {
  if (p.status === "progress" && p.file) {
    files.set(p.file, { loaded: p.loaded ?? 0, total: p.total ?? 0 });
    let loaded = 0;
    let total = 0;
    for (const f of files.values()) {
      loaded += f.loaded;
      total += f.total;
    }
    if (total > 0) send({ type: "progress", value: loaded / total });
  }
}

async function load() {
  const started = Date.now();
  console.log(`[glimpse ${role}] loading`);
  await loadModel();
  console.log(`[glimpse ${role}] ready in ${Date.now() - started}ms`);
}

async function loadModel() {
  if (role === "stt") {
    // (Cast: TypeScript can't compute the type of pipeline()'s full task union.)
    const make = pipeline as unknown as (task: string, model: string, opts: object) => Promise<AutomaticSpeechRecognitionPipeline>;
    asr = await make("automatic-speech-recognition", STT_MODEL, { dtype: "q8", device: "cpu", progress_callback: onProgress });
    // Warm up so the first real request is fast.
    await asr(new Float32Array(16000));
  } else {
    // fp32 is both the best-sounding and (on CPU) the fastest variant.
    tts = await KokoroTTS.from_pretrained(TTS_MODEL, { dtype: "fp32", device: "cpu", progress_callback: onProgress });
    await tts.generate("Hi.", { voice: "af_heart" });
  }
}

port.on("message", async ({ data: msg }: { data: any }) => {
  try {
    if (msg.type === "load") {
      await load();
      send({ type: "loaded", id: msg.id });
    } else if (msg.type === "transcribe") {
      if (!asr) throw new Error("speech recognizer not loaded");
      const out = (await asr(msg.audio as Float32Array)) as { text: string };
      send({ type: "result", id: msg.id, text: out.text.trim() });
    } else if (msg.type === "synthesize") {
      if (!tts) throw new Error("voice not loaded");
      const raw = await tts.generate(msg.text, { voice: msg.voice, speed: msg.speed });
      const samples = raw.audio as Float32Array;
      send({ type: "result", id: msg.id, samples, sampleRate: raw.sampling_rate });
    }
  } catch (err) {
    send({ type: "error", id: msg.id, message: err instanceof Error ? err.message : String(err) });
  }
});
