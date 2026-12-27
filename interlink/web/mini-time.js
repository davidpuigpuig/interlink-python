// The time in a thin strip, for a narrow screen while the timeline is out of view: play or pause, and a line with the handle.
// The line is always the whole simulation, as in the chart of the pair. The timeline is there to zoom in.

import { EDGE } from "./charts.js";

export class MiniTime {
  /** root holds the elements. onSeek(seconds) moves the time and onHold(isHeld) says if the user is dragging it. */
  constructor(root, { onSeek, onHold }) {
    const slider = root.querySelector(".scrub");
    Object.assign(this, { slider, handle: root.querySelector(".handle"), width: 0, progress: 0 }); // reading the width from the page in every frame would be slow
    root.style.setProperty("--edge", `${EDGE}px`);
    new ResizeObserver(() => { this.width = slider.clientWidth - 2 * EDGE; this.#place(); }).observe(slider);
    slider.addEventListener("input", () => onSeek(Number(slider.value)));
    slider.addEventListener("pointerdown", () => onHold(true));
    for (const type of ["pointerup", "pointercancel"]) addEventListener(type, () => onHold(false));
  }

  draw(time, duration) {
    this.slider.max = duration;
    this.slider.value = time;
    this.progress = time / duration;
    this.#place();
  }

  #place() { this.handle.style.transform = `translateX(${this.progress * this.width}px)`; }
}
