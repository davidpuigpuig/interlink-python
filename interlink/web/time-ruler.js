// The time bar above the rows: hours, slider and the mark of the path. The wheel and a pinch zoom it, and dragging the hours moves it.

import { EDGE, drawTicks } from "./charts.js";

const WHEEL_ZOOM = 0.004; // for each pixel of wheel
const PINCH_ZOOM = 0.02;  // a pinch on a trackpad comes as a wheel with small steps
const LINE = 16;          // pixels of wheel, in browsers that count lines
const CLICK = 4;          // pixels the pointer can move in a click, and how close to the mark it counts
const HOP_SPACE = 6;      // pixels: with less, the marks of the hops would be a blur

export class TimeRuler {
  /** root holds the elements and view is a TimeView. onSeek(seconds) moves the time, onHold(isHeld) says if the user holds the slider,
   *  onPath() is a click on the mark, and getTime() tells the time. */
  constructor(root, view, { onSeek, onHold, onPath, getTime }) {
    const find = (name) => root.querySelector(`.${name}`);
    Object.assign(this, { root, view, onSeek, getTime, path: null, ticks: find("ticks"), slider: find("scrub"), handle: find("handle"), track: find("track"), whole: find("whole") });
    this.width = 0; // of the bar. Reading it from the page in every frame would be slow
    new ResizeObserver(() => (this.width = this.ticks.clientWidth - EDGE)).observe(this.ticks);
    this.mark = Object.assign(document.createElement("span"), { className: "mark" });
    this.whole.addEventListener("click", () => view.showAll());
    root.addEventListener("wheel", (event) => this.#onWheel(event), { passive: false });
    this.#followSlider(onHold, onPath);
    this.#followFingers();
    this.#dragHours();
  }

  /** path is {sentAt, deliveredAt, hops}, or null. */
  draw(time, startMs, path) {
    const { view, slider, handle } = this, shown = [view.from, view.to, startMs, path, this.width, devicePixelRatio];
    if (shown.some((value, i) => value !== this.shown?.[i])) this.#drawView(startMs, path);
    this.shown = shown;
    slider.value = time;
    handle.hidden = !view.has(time);
    if (!handle.hidden) handle.style.transform = `translateX(${this.#place(time)}px)`;
  }

  /** Draw what stays the same while the time runs. */
  #drawView(startMs, path) {
    const { view, slider, root } = this;
    if (path !== this.path) this.#setPath(path);
    drawTicks(this.ticks, startMs, view);
    Object.assign(slider, { min: view.from, max: view.to });
    root.classList.toggle("zoomed", !view.isWhole);
    if (path) this.#placeMark();
  }

  #timeAt(clientX) {
    const x = clientX - this.ticks.getBoundingClientRect().left;
    return this.view.from + Math.min(Math.max(x / this.width, 0), 1) * this.view.span;
  }

  /** Where a time is, in pixels from the start of the bar. */
  #place(time) { return ((time - this.view.from) / this.view.span) * this.width; }

  #setPath(path) {
    this.path = path;
    this.hops = (path?.hops ?? []).slice(1).map((hop) => ({ at: hop.start_s, line: Object.assign(document.createElement("span"), { className: "hop" }) }));
    this.track.replaceChildren(...(path ? [this.mark, ...this.hops.map(({ line }) => line)] : []));
  }

  #placeMark() {
    const near = (x) => Math.min(Math.max(x, -20), this.width + 20); // a browser cannot place what is millions of pixels away
    const { sentAt, deliveredAt } = this.path, from = near(this.#place(sentAt)), to = near(this.#place(deliveredAt));
    this.mark.style.left = `${from - 1}px`;
    this.mark.style.width = `${to - from + 2}px`;
    const fits = ((deliveredAt - sentAt) / this.view.span) * this.width >= HOP_SPACE * (this.hops.length + 1);
    for (const { at, line } of this.hops) {
      line.hidden = !fits || !this.view.has(at);
      if (!line.hidden) line.style.left = `${this.#place(at)}px`;
    }
  }

  #isOnMark(clientX) {
    if (!this.path) return false;
    const box = this.mark.getBoundingClientRect();
    return box.left - CLICK <= clientX && clientX <= box.right + CLICK;
  }

  #onWheel(event) {
    event.preventDefault(); // the rows stay where they are
    const { view } = this, unit = event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? 1 : LINE;
    const sideways = event.shiftKey ? event.deltaX || event.deltaY : event.deltaX;
    if (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) view.moveTo(view.from + ((sideways * unit) / this.width) * view.span);
    else view.zoom(Math.exp(event.deltaY * unit * (event.ctrlKey ? PINCH_ZOOM : WHEEL_ZOOM)), this.#timeAt(event.clientX));
  }

  #followSlider(onHold, onPath) {
    const { slider } = this;
    let pressedAt = null;
    slider.addEventListener("input", () => { if (!this.isPinching) this.onSeek(Number(slider.value)); });
    slider.addEventListener("pointerdown", (event) => { pressedAt = event.clientX; onHold(true); });
    for (const type of ["pointerup", "pointercancel"]) addEventListener(type, () => onHold(false));
    slider.addEventListener("click", (event) => {
      if (pressedAt !== null && Math.abs(event.clientX - pressedAt) <= CLICK && this.#isOnMark(event.clientX)) onPath();
      pressedAt = null;
    });
  }

  /** Two fingers zoom, and keep the times they touched under them. */
  #followFingers() {
    const fingers = new Map(), { root, view, slider, getTime } = this;
    const gap = () => { const [one, other] = fingers.values(); return Math.max(Math.abs(one - other), 10); };
    const middle = () => { const [one, other] = fingers.values(); return (one + other) / 2; };
    let time = 0;
    root.addEventListener("pointerdown", (event) => {
      if (event.pointerType !== "touch") return;
      if (!fingers.size) time = getTime();
      fingers.set(event.pointerId, event.clientX);
      if (fingers.size !== 2) return;
      this.isPinching = true;
      this.onSeek(time); // the first finger moved it
    }, { capture: true });
    addEventListener("pointermove", (event) => {
      if (!fingers.has(event.pointerId)) return;
      if (fingers.size !== 2) { fingers.set(event.pointerId, event.clientX); return; }
      const before = gap(), at = this.#timeAt(middle());
      fingers.set(event.pointerId, event.clientX);
      view.zoom(before / gap(), at);
      view.moveTo(at - ((middle() - this.ticks.getBoundingClientRect().left) / this.width) * view.span);
    });
    for (const type of ["pointerup", "pointercancel"]) addEventListener(type, (event) => {
      fingers.delete(event.pointerId);
      if (!fingers.size) setTimeout(() => (this.isPinching = false)); // after the slider's last event
    });
    slider.addEventListener("touchmove", (event) => { if (event.touches.length > 1) event.preventDefault(); }, { passive: false });
  }

  #dragHours() {
    const { ticks, view } = this;
    let last = null;
    ticks.addEventListener("pointerdown", (event) => { last = event.clientX; ticks.setPointerCapture(event.pointerId); });
    ticks.addEventListener("pointermove", (event) => {
      if (last === null || this.isPinching) return;
      view.moveTo(view.from - ((event.clientX - last) / this.width) * view.span);
      last = event.clientX;
    });
    for (const type of ["pointerup", "pointercancel"]) ticks.addEventListener(type, () => (last = null));
  }
}
