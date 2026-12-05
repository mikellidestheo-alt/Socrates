/// <reference lib="webworker" />
// Runs Kokoro-82M off the main thread so the interface never freezes while Socrates is being voiced.
import { KokoroTTS } from "kokoro-js";
import { env } from "@huggingface/transformers";

type InMsg =
  | { type: "init"; dtype: "q8" | "q4" | "fp32" | "fp16" | "q4f16"; device: "wasm" | "webgpu"; wasmBase: string }
  | { type: "synth"; id: number; text: string; voice: string; speed: number };

const ctx = self as unknown as { postMessage(m: unknown, t?: Transferable[]): void; onmessage: ((e: MessageEvent<InMsg>) => void) | null };
let tts: KokoroTTS | null = null;
let device = "wasm";
let dtypeUsed = "q8";

ctx.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === "init") {
      // Use the ONNX Runtime files that ship with the site, not a CDN.
      (env.backends.onnx as { wasm?: { wasmPaths?: string } }).wasm!.wasmPaths = m.wasmBase;
      const wasm = (env.backends.onnx as { wasm?: { numThreads?: number } }).wasm!;
      // Several threads only work when the page is cross-origin isolated (see coi-serviceworker.js).
      wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)) : 1;
      const t0 = performance.now();
      let files = 0;
      const load = (dtype: "q8" | "q4" | "fp32" | "fp16" | "q4f16", dev: "wasm" | "webgpu") =>
        KokoroTTS.from_pretrained("onnx-community/Kokoro-82M-v1.0-ONNX", {
          dtype,
          device: dev,
          progress_callback: (p: { status: string; file?: string; progress?: number }) => {
            if (p.status === "progress" && typeof p.progress === "number") ctx.postMessage({ type: "progress", status: `Downloading voice model (${p.file?.split("/").pop() ?? ""})`, pct: p.progress });
            else if (p.status === "initiate") files++;
          },
        });
      let note = "";
      try {
        tts = await load(m.dtype, m.device);
        device = m.device; dtypeUsed = m.dtype;
        if (m.device === "webgpu") {
          // prove the graphics chip really produces audio before relying on it
          const probe = await tts.generate("Test.", { voice: "bm_george" as never, speed: 1 });
          if (!(probe.audio as Float32Array).some((v) => Math.abs(v) > 1e-4)) throw new Error("WebGPU produced silence");
        }
      } catch (err) {
        if (m.device !== "webgpu") throw err;
        // the graphics chip did not work in this browser: use the processor instead
        note = `The graphics chip could not be used (${String((err as Error)?.message ?? err).slice(0, 80)}); using the processor.`;
        tts = await load("q8", "wasm");
        device = "wasm"; dtypeUsed = "q8";
      }
      ctx.postMessage({ type: "ready", device, dtype: dtypeUsed, loadMs: Math.round(performance.now() - t0), files, threads: wasm.numThreads, note });
    } else if (m.type === "synth") {
      if (!tts) throw new Error("Kokoro is not loaded");
      const t0 = performance.now();
      const out = await tts.generate(m.text, { voice: m.voice as never, speed: m.speed });
      const audio = out.audio as Float32Array;
      ctx.postMessage({ type: "audio", id: m.id, audio, sampleRate: out.sampling_rate, ms: Math.round(performance.now() - t0) }, [audio.buffer]);
    }
  } catch (err) {
    ctx.postMessage({ type: "error", id: (m as { id?: number }).id, message: String((err as Error)?.message ?? err) });
  }
};
