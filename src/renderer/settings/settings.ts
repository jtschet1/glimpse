import { VOICES, type Settings } from "../../shared/types";

const g = window.glimpse;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const key = $<HTMLInputElement>("key");
const keyState = $("key-state");
const testResult = $("test-result");
const voice = $<HTMLSelectElement>("voice");
const speed = $<HTMLInputElement>("speed");
const speedVal = $("speed-val");
const barge = $<HTMLInputElement>("barge");
const effort = $<HTMLSelectElement>("effort");
const hotkey = $<HTMLInputElement>("hotkey");

for (const v of VOICES) voice.add(new Option(v.label, v.id));

function show(s: Settings) {
  keyState.textContent = s.hasApiKey ? "Key saved" : "No key saved";
  keyState.classList.toggle("ok", s.hasApiKey);
  $("remove-key").hidden = !s.hasApiKey;
  voice.value = s.voice;
  speed.value = String(s.speed);
  speedVal.textContent = `${Number(s.speed).toFixed(2)}×`;
  barge.checked = s.bargeIn;
  effort.value = s.effort;
  hotkey.value = s.hotkey;
}

async function test() {
  testResult.className = "result";
  testResult.textContent = "Checking…";
  const r = await g.testConnection();
  testResult.className = `result ${r.ok ? "ok" : "bad"}`;
  testResult.textContent = r.message;
}

$("save-key").addEventListener("click", async () => {
  if (!key.value.trim()) return;
  show(await g.setApiKey(key.value));
  key.value = "";
  await test();
});
$("remove-key").addEventListener("click", async () => show(await g.setApiKey("")));
$("test").addEventListener("click", test);
$("preview").addEventListener("click", () => g.previewVoice(voice.value, Number(speed.value)));
$("quit").addEventListener("click", () => g.quit());

voice.addEventListener("change", async () => show(await g.updateSettings({ voice: voice.value })));
speed.addEventListener("input", () => (speedVal.textContent = `${Number(speed.value).toFixed(2)}×`));
speed.addEventListener("change", async () => show(await g.updateSettings({ speed: Number(speed.value) })));
barge.addEventListener("change", async () => show(await g.updateSettings({ bargeIn: barge.checked })));
effort.addEventListener("change", async () => show(await g.updateSettings({ effort: effort.value as Settings["effort"] })));
hotkey.addEventListener("change", async () => show(await g.updateSettings({ hotkey: hotkey.value.trim() })));

void g.getSettings().then(show);
