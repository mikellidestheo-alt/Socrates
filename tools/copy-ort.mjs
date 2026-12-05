// Copies the ONNX Runtime WebAssembly files next to the site so Kokoro works offline
// (otherwise transformers.js fetches them from a CDN). Runs before `dev` and `build`.
import { copyFileSync, mkdirSync, existsSync } from "node:fs";
const src = "node_modules/@huggingface/transformers/dist";
const dst = "public/ort";
if (!existsSync(src)) { console.warn("copy-ort: transformers not installed, skipping"); process.exit(0); }
mkdirSync(dst, { recursive: true });
for (const f of ["ort-wasm-simd-threaded.jsep.mjs", "ort-wasm-simd-threaded.jsep.wasm"]) copyFileSync(`${src}/${f}`, `${dst}/${f}`);
console.log("copy-ort: copied ONNX Runtime files to", dst);
