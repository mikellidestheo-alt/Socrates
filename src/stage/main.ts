import "./stage.css";
import { Stage } from "./stage.ts";
import { Bus, type ToStage } from "../shared/bus.ts";
import { loadSettings } from "../shared/settings.ts";

const canvas = document.getElementById("stage") as HTMLCanvasElement;
const sub = document.getElementById("subtitle") as HTMLElement;
const begin = document.getElementById("begin") as HTMLButtonElement;
const q = new URLSearchParams(location.search);
const settings = loadSettings();

async function main() {
  const bus = new Bus();
  const stage = new Stage({
    canvas,
    subtitle: sub,
    assetsUrl: import.meta.env.BASE_URL + "assets/",
    audio: true,
    emit: (m) => bus.send(m),
    settings: settings.stage,
    mirrorGaze: false,
  });
  await stage.init();
  if (stage.renderNotes.length) {
    // shown only on the Begin screen (before the class sees anything), so the teacher can report it
    const d = document.createElement("small");
    d.className = "diag";
    d.textContent = `Picture: ${stage.renderMode} mode. ` + stage.renderNotes.join(" | ");
    begin.appendChild(d);
  }
  bus.on((m) => stage.apply(m as ToStage));
  stage.start();
  (window as unknown as { __stage: Stage; __ready: boolean }).__stage = stage;
  (window as unknown as { __ready: boolean }).__ready = true;

  const enter = async () => {
    await stage.unlockAudio();
    begin.classList.add("gone");
    if (!q.has("nofs") && document.fullscreenEnabled && !document.fullscreenElement) {
      try { await document.documentElement.requestFullscreen(); } catch { /* the teacher can press F */ }
    }
    bus.send({ t: "ready", audio: true, fps: 60, scale: 1 });
  };
  begin.addEventListener("click", enter);
  if (q.has("autobegin")) { begin.classList.add("gone"); void stage.unlockAudio().catch(() => {}).then(() => bus.send({ t: "ready", audio: true, fps: 60, scale: 1 })); }

  // F toggles fullscreen; the pointer hides itself after two seconds of stillness.
  window.addEventListener("keydown", (e) => {
    if (e.key === "f" || e.key === "F") {
      if (document.fullscreenElement) void document.exitFullscreen(); else void document.documentElement.requestFullscreen();
    }
  });
  let hideTimer = 0;
  window.addEventListener("mousemove", () => {
    document.body.classList.add("show-cursor");
    clearTimeout(hideTimer);
    hideTimer = window.setTimeout(() => document.body.classList.remove("show-cursor"), 2000);
  });
}
main().catch((e) => {
  // The projector must never show errors to the room; log them, and say so on the Begin screen only.
  console.error("[projector]", e);
  const d = document.createElement("small");
  d.className = "diag";
  d.textContent = "The picture could not start: " + (e instanceof Error ? e.message : String(e));
  begin.appendChild(d);
});
