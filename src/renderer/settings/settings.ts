import { VOICES, type ProviderInfo, type Settings } from "../../shared/types";
import { THEMES } from "../../shared/themes";
import { followTheme } from "../shared/theme";

const g = window.glimpse;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// ---- palettes ----------------------------------------------------------------
const palettes = $("palettes");
const swatches = THEMES.map((t) => {
  const b = document.createElement("button");
  b.className = "swatch";
  b.setAttribute("role", "radio");
  b.dataset.theme = t.id;
  b.title = `${t.label} palette`;
  const c = t.colors;
  const vars: Record<string, string> = {
    bg: c.bg, bg2: c.bg2, ink: c.ink, line: c.line, c1: c.c1, c2: c.c2, c3: c.c3, glow: c.glow, mark: c.mark,
  };
  for (const [k, v] of Object.entries(vars)) b.style.setProperty(`--sw-${k}`, v);
  b.innerHTML =
    '<span class="preview"><span class="orb"></span><span class="ink"><i></i><i></i></span></span>' +
    `<span class="name"><span></span><span class="mark" title="What Glimpse draws on the screen"></span></span>`;
  b.querySelector(".name > span")!.textContent = t.label;
  b.addEventListener("click", () => void g.updateSettings({ theme: t.id }));
  palettes.append(b);
  return b;
});
followTheme((t) => {
  for (const s of swatches) s.setAttribute("aria-checked", String(s.dataset.theme === t.id));
});

const provider = $<HTMLSelectElement>("provider");
const baseURL = $<HTMLInputElement>("base-url");
const model = $<HTMLInputElement>("model");
const modelList = $("model-list");
let providers: ProviderInfo[] = [];
const key = $<HTMLInputElement>("key");
const keyState = $("key-state");
const testResult = $("test-result");
const voice = $<HTMLSelectElement>("voice");
const speed = $<HTMLInputElement>("speed");
const speedVal = $("speed-val");
const barge = $<HTMLInputElement>("barge");
const effort = $<HTMLSelectElement>("effort");
const hotkey = $<HTMLInputElement>("hotkey");
const sentLog = $<HTMLInputElement>("sent-log");
const follow = $<HTMLInputElement>("follow-scroll");

function showCount(n: number) {
  $("sent-count").textContent = n === 1 ? "1 request saved" : `${n} requests saved`;
  $("clear-sent").hidden = n === 0;
}
const refreshCount = () => void g.sentLogCount().then(showCount);

for (const v of VOICES) voice.add(new Option(v.label, v.id));

function show(s: Settings) {
  const p = providers.find((x) => x.id === s.provider);
  provider.value = s.provider;
  $("provider-help").textContent = p?.help ?? "";
  $("local-note").hidden = !p?.local;
  // The address matters for servers you run; the big services have a fixed one.
  $("url-row").hidden = !(p?.local || p?.id === "custom");
  baseURL.value = s.baseURL;
  $("key-block").hidden = p?.keyUse === "none";
  $("key-optional").hidden = p?.keyUse !== "optional";
  keyState.textContent = s.hasKey ? "Key saved" : "No key saved";
  keyState.classList.toggle("ok", s.hasKey);
  $("remove-key").hidden = !s.hasKey;
  if (document.activeElement !== model) model.value = s.model;
  $("effort-row").hidden = s.provider !== "anthropic"; // only Claude has a thinking setting
  voice.value = s.voice;
  speed.value = String(s.speed);
  speedVal.textContent = `${Number(s.speed).toFixed(2)}×`;
  barge.checked = s.bargeIn;
  effort.value = s.effort;
  hotkey.value = s.hotkey;
  sentLog.checked = s.keepSentLog;
  follow.checked = s.followScroll;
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

async function loadModels() {
  testResult.className = "result";
  testResult.textContent = "Loading models…";
  const r = await g.listModels();
  modelList.replaceChildren(...r.models.map((m) => new Option(m, m)));
  testResult.className = `result ${r.ok ? "ok" : "bad"}`;
  testResult.textContent = r.ok
    ? r.models.length
      ? `Found ${r.models.length} model${r.models.length === 1 ? "" : "s"}. Click the Model box to pick one that can see images.`
      : "The server offers no models yet."
    : (r.message ?? "Couldn't load the list.");
}

provider.addEventListener("change", async () => {
  modelList.replaceChildren();
  testResult.textContent = "";
  show(await g.updateSettings({ provider: provider.value }));
  if (providers.find((p) => p.id === provider.value)?.local) void loadModels();
});
baseURL.addEventListener("change", async () => show(await g.updateSettings({ baseURL: baseURL.value })));
model.addEventListener("change", async () => show(await g.updateSettings({ model: model.value })));
$("load-models").addEventListener("click", loadModels);
$("preview").addEventListener("click", () => g.previewVoice(voice.value, Number(speed.value)));
$("quit").addEventListener("click", () => g.quit());

voice.addEventListener("change", async () => show(await g.updateSettings({ voice: voice.value })));
speed.addEventListener("input", () => (speedVal.textContent = `${Number(speed.value).toFixed(2)}×`));
speed.addEventListener("change", async () => show(await g.updateSettings({ speed: Number(speed.value) })));
barge.addEventListener("change", async () => show(await g.updateSettings({ bargeIn: barge.checked })));
effort.addEventListener("change", async () => show(await g.updateSettings({ effort: effort.value as Settings["effort"] })));
hotkey.addEventListener("change", async () => show(await g.updateSettings({ hotkey: hotkey.value.trim() })));

sentLog.addEventListener("change", async () => show(await g.updateSettings({ keepSentLog: sentLog.checked })));
follow.addEventListener("change", async () => show(await g.updateSettings({ followScroll: follow.checked })));
$("open-sent").addEventListener("click", () => void g.openSentLog());
$("clear-sent").addEventListener("click", async () => {
  if (confirm("Delete all saved copies of what was sent to the AI?")) showCount(await g.clearSentLog());
});
window.addEventListener("focus", refreshCount);

void (async () => {
  providers = await g.providers();
  for (const p of providers) provider.add(new Option(p.label, p.id));
  show(await g.getSettings());
})();
refreshCount();
