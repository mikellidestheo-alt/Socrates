/** One elegant serif line (wrapping to at most two). Never shows errors. */
export class Subtitles {
  enabled = true;
  private hideTimer: number | undefined;
  private el: HTMLElement;
  private scrim: HTMLElement | null;
  constructor(el: HTMLElement) {
    this.el = el;
    this.scrim = document.getElementById("scrim");
  }
  show(text: string) {
    window.clearTimeout(this.hideTimer);
    if (!this.enabled || !text.trim()) return this.hide(0);
    this.el.textContent = text.trim();
    this.el.classList.add("on");
    this.scrim?.classList.add("on");
  }
  hide(delayMs = 500) {
    window.clearTimeout(this.hideTimer);
    this.hideTimer = window.setTimeout(() => { this.el.classList.remove("on"); this.scrim?.classList.remove("on"); }, delayMs);
  }
}
