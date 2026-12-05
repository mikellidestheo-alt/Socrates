import type { LoadedAssets } from "./assets.ts";
import type { Frame, RenderOptions } from "./renderer.ts";

/**
 * Last-resort picture for computers whose browser cannot run the WebGL renderer
 * (DECISIONS.md D48). Plain 2D canvas: backdrop, the bust with its gentle sway and
 * breathing, and the face layers cross-faded (talking, blinking, brows, moods).
 * No morphing, lamp lighting or eye movements.
 */
export class Canvas2DRenderer {
  private ctx: CanvasRenderingContext2D;
  scale = 1;
  opts: RenderOptions = { vignette: 0.55, backdropDim: 0.62, parallax: true };
  lost = false;

  constructor(private canvas: HTMLCanvasElement, private assets: LoadedAssets) {
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("2D canvas not available");
    this.ctx = ctx;
  }

  resize(cssW: number, cssH: number, dpr: number) {
    const s = Math.min(dpr, 2) * this.scale;
    const w = Math.max(2, Math.round(cssW * s));
    const h = Math.max(2, Math.round(cssH * s));
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
  }

  draw(f: Frame) {
    const { ctx, assets: a } = this;
    const W = this.canvas.width, H = this.canvas.height;
    const man = a.manifest;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";

    // backdrop: cover the screen, dimmed
    const [bw, bh] = man.backdrop.size;
    const cover = Math.max(W / bw, H / bh) * 1.04;
    const shift = this.opts.parallax ? -f.yaw * 0.006 * W : 0;
    ctx.drawImage(a.backdrop, (W - bw * cover) / 2 + shift, (H - bh * cover) / 2, bw * cover, bh * cover);
    ctx.fillStyle = `rgba(0,0,0,${Math.min(0.85, Math.max(0, 1 - this.opts.backdropDim))})`;
    ctx.fillRect(0, 0, W, H);

    // bust placement (same as the WebGL renderer)
    const bb = man.bust.bbox;
    const s = (0.79 * H) / (bb[3] - bb[1]);
    const cxb = (bb[0] + bb[2]) / 2, cyb = (bb[1] + bb[3]) / 2;
    const [px, py] = man.bust.pivot;
    const pivotX = W / 2 + (px - cxb) * s;
    const pivotY = H * 0.465 + (py - cyb) * s;
    const k = f.breath * s, c = Math.cos(f.roll), si = Math.sin(f.roll);
    const ex = pivotX + f.shiftX * s - k * (c * px - si * py);
    const ey = pivotY + f.shiftY * s - k * (si * px + c * py);
    ctx.setTransform(k * c, k * si, -k * si, k * c, ex, ey);
    ctx.drawImage(a.bust, 0, 0);

    // face layers: cross-fade each on top (mouth weights already sum to <= 1)
    const cr = man.crop;
    man.layers.forEach((l, i) => {
      if (l.name.startsWith("gaze_")) return;          // a cross-fade would show two pupils
      const w = f.weights[i] ?? 0;
      if (w < 0.01) return;
      ctx.globalAlpha = Math.min(1, w);
      ctx.drawImage(a.layers[i], cr.x, cr.y);
    });
    ctx.globalAlpha = 1;

    // warm lamp tint and vignette
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "multiply";
    ctx.fillStyle = `rgb(255,${Math.round(236 * f.flicker)},${Math.round(206 * f.flicker)})`;
    ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = "source-over";
    const g = ctx.createRadialGradient(W / 2, H * 0.45, Math.min(W, H) * 0.3, W / 2, H * 0.45, Math.max(W, H) * 0.75);
    g.addColorStop(0, "rgba(0,0,0,0)");
    g.addColorStop(1, `rgba(0,0,0,${this.opts.vignette})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
}
