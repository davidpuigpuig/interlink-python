// The chart of the pair, with the handle of the time on the line between seeing each other and not. A drag anywhere on it moves the time, always over the whole simulation.

import { EDGE, drawQuality } from "./charts.js";

const DRAG = 4; // pixels a finger moves sideways before it drags: until then it can be a tap, or the start of a scroll

export class PairChart {
  /** root holds the elements. onSeek(seconds) moves the time and onHold(isHeld) says if the user is dragging it. */
  constructor(root, { onSeek, onHold }) {
    const find = (selector) => root.querySelector(selector);
    Object.assign(this, { root, onSeek, canvas: find("canvas"), slider: find(".scrub"), handle: find(".handle"), duration: 1 });
    root.style.setProperty("--edge", `${EDGE}px`);
    this.slider.addEventListener("input", () => onSeek(Number(this.slider.value))); // only from the keyboard: the pointer goes to root
    this.#followPointer(onHold);
  }

  /** labels are those of drawQuality. */
  draw(values, time, duration, labels) {
    const { slider, handle, canvas } = this, progress = time / duration;
    this.duration = duration;
    slider.max = duration;
    slider.value = time;
    const { zero } = drawQuality(canvas, values, progress, labels);
    handle.style.transform = `translate(${progress * canvas.clientWidth}px, ${zero}px)`;
  }

  #seekTo(event) {
    const box = this.canvas.getBoundingClientRect();
    this.onSeek(Math.min(Math.max((event.clientX - box.left) / box.width, 0), 1) * this.duration);
  }

  #followPointer(onHold) {
    const { root } = this;
    let start = null, isDragging = false;
    const drag = (event) => {
      if (!isDragging) onHold(true);
      isDragging = true;
      this.#seekTo(event);
    };
    root.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || !event.isPrimary) return;
      start = { x: event.clientX, y: event.clientY };
      root.setPointerCapture(event.pointerId);
      if (event.pointerType !== "touch") drag(event);
    });
    root.addEventListener("pointermove", (event) => {
      if (!start || !event.isPrimary) return;
      const across = Math.abs(event.clientX - start.x);
      if (isDragging || (across > DRAG && across > Math.abs(event.clientY - start.y))) drag(event);
    });
    for (const type of ["pointerup", "pointercancel"]) root.addEventListener(type, (event) => {
      if (!event.isPrimary) return;
      if (isDragging) onHold(false);
      start = null;
      isDragging = false;
    });
    root.addEventListener("click", (event) => this.#seekTo(event)); // a tap
  }
}
