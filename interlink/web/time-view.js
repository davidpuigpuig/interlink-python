// The part of the simulation that the time bar and the rows show, in seconds: all of it, or as little as a few milliseconds.

const SHORTEST_S = 0.002;
const GLIDE_MS = 700;
const ROOM = 0.1; // left free on each side of what show() brings into view

export class TimeView {
  /** onChange() is called when another part is in view. */
  constructor(onChange) {
    Object.assign(this, { onChange, from: 0, to: 1, duration: 1, glide: null, isOnPath: false });
  }

  get span() { return this.to - this.from; }
  get isWhole() { return this.span >= this.duration; }
  get isZoomingOut() { return this.glide !== null && this.glide.toSpan > this.glide.span; }
  has(time) { return this.from <= time && time <= this.to; }

  /** Start again with a simulation of this length, all in view. */
  reset(duration) {
    this.duration = duration;
    this.isOnPath = false;
    this.#jump(0, duration);
  }

  /** Show `scale` times as much, with the time `at` staying in its place. */
  zoom(scale, at) {
    const span = this.#allowed(this.span * scale);
    this.isOnPath = false;
    this.#jump(at - ((at - this.from) / this.span) * span, span);
  }

  /** Move sideways without changing the scale. */
  moveTo(from) { this.#jump(from, this.span); }

  /** Move sideways if this time is out of view. */
  reveal(time) { if (!this.has(time)) this.moveTo(time - this.span / 2); }

  /** Glide to a path. */
  showPath(from, to) {
    const span = this.#allowed((to - from) * (1 + 2 * ROOM));
    this.#glideTo((from + to - span) / 2, span);
    this.isOnPath = true;
  }

  showAll() {
    this.#glideTo(0, this.duration);
    this.isOnPath = false;
  }

  /** Advance the glide, if there is one. Call it once per frame. */
  move(now) {
    if (!this.glide) return;
    const { from, span, toFrom, toSpan } = this.glide;
    this.glide.start ??= now;
    const progress = Math.min((now - this.glide.start) / GLIDE_MS, 1), eased = progress * progress * (3 - 2 * progress);
    if (progress === 1) { this.#jump(toFrom, toSpan); return; }
    // The scale changes by the same factor in each frame, and the point that both views have in the same place stays there.
    const current = span * (toSpan / span) ** eased, share = span === toSpan ? eased : (span - current) / (span - toSpan);
    this.#set(from + (toFrom - from) * share, current);
  }

  #glideTo(from, span) {
    const toFrom = this.#inside(from, span);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) this.#jump(toFrom, span);
    else this.glide = { from: this.from, span: this.span, toFrom, toSpan: span };
  }

  #jump(from, span) {
    this.glide = null;
    this.#set(this.#inside(from, span), span);
  }

  #set(from, span) {
    Object.assign(this, { from, to: from + span });
    this.onChange();
  }

  #allowed(span) { return Math.min(Math.max(span, SHORTEST_S), this.duration); }
  #inside(from, span) { return Math.min(Math.max(from, 0), this.duration - span); }
}
