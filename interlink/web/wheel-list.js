// A button that opens a list over itself, with the current value in the middle and the rest above and below.
// The value in the middle is the chosen one, so scrolling chooses. A click on any other chooses it and closes the list.

const ROW = 32, SEEN = 7;       // SEEN: rows in view, an odd number, so that one is in the middle
const SPARE = 3;                // rows kept beyond each edge
const TURNS = 400;              // a list that loops repeats its values this many times, more than anyone scrolls
const SETTLE_MS = 120;
const MIDDLE = (SEEN - 1) / 2;

let lists = 0;

export class WheelList {
  /** The values are whole numbers: `count` of them from `first`. label(value) is their text. read() returns the current value when the list opens,
   *  and onChange(value) runs with each value that reaches the middle. */
  constructor(button, { first = 0, count, loops = false, label, read, onChange }) {
    Object.assign(this, { first, count, loops, label, read, onChange, button, rows: new Map(), id: `wheel-${++lists}`, isTouched: false });
    this.length = loops ? count * TURNS : count;
    this.list = document.createElement("div");
    Object.assign(this.list, { className: "wheel", popover: "auto", tabIndex: 0, role: "listbox", autofocus: true });
    this.list.setAttribute("aria-label", button.getAttribute("aria-label"));
    this.list.style.height = `${SEEN * ROW}px`;
    this.space = document.createElement("div");
    this.space.style.height = `${(this.length + SEEN - 1) * ROW}px`;
    this.list.append(this.space);
    button.after(this.list); // inside the same popover, which stays open under this one
    button.setAttribute("aria-haspopup", "listbox");

    button.addEventListener("click", () => this.#open());
    this.list.addEventListener("scroll", () => this.#onScroll());
    this.list.addEventListener("click", (event) => {
      const row = event.target.closest("[role=option]");
      if (!row) return;
      this.#choose(Number(row.dataset.at));
      this.list.hidePopover();
    });
    this.list.addEventListener("keydown", (event) => this.#onKey(event));
    this.list.addEventListener("touchstart", () => (this.isTouched = true), { passive: true });
    for (const end of ["touchend", "touchcancel"]) this.list.addEventListener(end, () => { this.isTouched = false; this.#settleSoon(); });
  }

  #valueAt(at) { return this.first + (at % this.count); }

  #open() {
    this.list.showPopover();
    const { left, top, width, height } = this.button.getBoundingClientRect(), { offsetWidth, offsetHeight } = this.list;
    const within = (wanted, size, room) => Math.max(8, Math.min(wanted, room - size - 8));
    this.list.style.left = `${within(left + (width - offsetWidth) / 2, offsetWidth, innerWidth)}px`;
    this.list.style.top = `${within(top + (height - offsetHeight) / 2, offsetHeight, innerHeight)}px`;
    this.at = this.read() - this.first + (this.loops ? this.count * (TURNS / 2) : 0);
    this.target = this.at;
    this.list.scrollTop = this.at * ROW;
    this.#draw();
  }

  #onScroll() {
    if (!this.list.matches(":popover-open")) return; // a last event after closing, already back at the top
    const at = Math.min(Math.max(Math.round(this.list.scrollTop / ROW), 0), this.length - 1);
    this.#choose(at);
    this.#draw();
    this.#settleSoon();
  }

  #choose(at) {
    if (at === this.at) return;
    this.at = at;
    this.onChange(this.#valueAt(at));
  }

  /** Leave a value exactly in the middle once the scrolling stops. */
  #settleSoon() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (this.isTouched || !this.list.matches(":popover-open")) return;
      this.target = this.at;
      if (Math.abs(this.list.scrollTop - this.at * ROW) >= 1) this.#scrollTo(this.at);
    }, SETTLE_MS);
  }

  #scrollTo(at) {
    const behavior = matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";
    this.list.scrollTo({ top: at * ROW, behavior });
  }

  /** Only the rows near the view exist. The ones further from the middle are fainter. */
  #draw() {
    const middle = this.list.scrollTop / ROW, reach = MIDDLE + SPARE;
    const from = Math.max(0, Math.floor(middle - reach)), to = Math.min(this.length - 1, Math.ceil(middle + reach));
    for (const [at, row] of this.rows) if (at < from || at > to) { row.remove(); this.rows.delete(at); }
    for (let at = from; at <= to; at++) {
      let row = this.rows.get(at);
      if (!row) {
        row = Object.assign(document.createElement("div"), { id: `${this.id}-${at}`, role: "option", textContent: this.label(this.#valueAt(at)) });
        row.dataset.at = at;
        row.style.top = `${(at + MIDDLE) * ROW}px`;
        this.rows.set(at, row);
        this.space.append(row);
      }
      row.style.opacity = Math.max(0.25, 1 - 0.2 * Math.abs(at - middle));
      row.setAttribute("aria-selected", at === this.at);
    }
    this.list.setAttribute("aria-activedescendant", `${this.id}-${this.at}`);
  }

  #onKey(event) {
    if (["Enter", " ", "Tab"].includes(event.key)) {
      event.preventDefault();
      this.#choose(this.target); // it may still be on its way to the middle
      this.list.hidePopover();
      return;
    }
    const move = { ArrowUp: -1, ArrowDown: 1, PageUp: -MIDDLE, PageDown: MIDDLE }[event.key];
    if (!move) return;
    event.preventDefault();
    this.target = Math.min(Math.max(this.target + move, 0), this.length - 1);
    this.#scrollTo(this.target);
  }
}
