// A date and time in UTC, typed as 2026-12-24 11:25 or chosen in a calendar that opens beside the field.

const DAY_MS = 86400e3;
const MONTH = new Intl.DateTimeFormat("en", { month: "long", timeZone: "UTC" });
const FULL_DAY = new Intl.DateTimeFormat("en", { dateStyle: "full", timeZone: "UTC" });
const two = (value) => String(value).padStart(2, "0");

export const formatUtc = (date) => date.toISOString().slice(0, 16).replace("T", " ");

/** The date that the text names, or null when it is not one, such as February 30. */
export function parseUtc(text) {
  const parts = /^(\d{4})-(\d\d?)-(\d\d?)[ T]+(\d\d?):(\d\d)$/.exec(text.trim());
  if (!parts) return null;
  const [year, month, day, hour, minute] = parts.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute));
  return formatUtc(date) === `${parts[1]}-${two(month)}-${two(day)} ${two(hour)}:${two(minute)}` ? date : null;
}

/** The same day and time some months away, or the last day of that month when it is shorter. */
export function addMonths(date, months) {
  const moved = new Date(date);
  moved.setUTCDate(1);
  moved.setUTCMonth(moved.getUTCMonth() + months);
  const last = new Date(Date.UTC(moved.getUTCFullYear(), moved.getUTCMonth() + 1, 0)).getUTCDate();
  moved.setUTCDate(Math.min(date.getUTCDate(), last));
  return moved;
}

export class DateField {
  /** The calendar is a popover that holds .month, .year, .days, .hour, .minute, their .sliders, .done and [data-months] buttons. */
  constructor(input, calendar) {
    Object.assign(this, { input, calendar, focused: null }); // focused: the day that the arrow keys move
    const part = (name) => calendar.querySelector(`.${name}`);
    [this.month, this.year, this.days, this.sliders] = ["month", "year", "days", "sliders"].map(part);
    this.days.append(...Array.from({ length: 42 }, () => Object.assign(document.createElement("button"), { type: "button" })));
    input.addEventListener("input", () => input.removeAttribute("aria-invalid"));
    input.addEventListener("change", () => { if (parseUtc(input.value)) this.date = this.date; else input.setAttribute("aria-invalid", "true"); });
    input.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowDown" || !event.altKey) return;
      event.preventDefault();
      calendar.showPopover();
    });
    calendar.addEventListener("beforetoggle", (event) => { if (event.newState === "open") this.#open(); });
    for (const button of calendar.querySelectorAll("[data-months]")) {
      button.addEventListener("click", () => this.#look(addMonths(this.focused, Number(button.dataset.months))));
    }
    part("done").addEventListener("click", () => calendar.hidePopover());
    this.days.addEventListener("click", (event) => {
      const day = event.target.closest("button");
      if (day) this.#pick(new Date(Number(day.dataset.time)));
    });
    this.days.addEventListener("keydown", (event) => this.#onDayKey(event));
    this.timeParts = [
      { input: part("hour"), slider: part("hour-slider"), count: 24, unitMs: 3600e3, read: (date) => date.getUTCHours() },
      { input: part("minute"), slider: part("minute-slider"), count: 60, unitMs: 60e3, read: (date) => date.getUTCMinutes() },
    ];
    this.timeParts.forEach((each) => this.#setUpTime(each));
  }

  /** Throws when the text is not a date, with a message for the user. */
  get date() {
    const date = parseUtc(this.input.value);
    if (date) return date;
    this.input.setAttribute("aria-invalid", "true");
    throw new Error("The start must be a date and time in UTC, such as 2026-12-24 11:25.");
  }

  set date(date) {
    this.input.value = formatUtc(date);
    this.input.removeAttribute("aria-invalid");
  }

  #open() {
    if (!parseUtc(this.input.value)) this.date = new Date();
    this.#look(this.date);
    this.sliders.hidden = true;
    const { bottom, left } = this.input.getBoundingClientRect(), { top } = this.input.labels[0].getBoundingClientRect();
    const above = top > innerHeight - bottom;
    Object.assign(this.calendar.style, {
      left: `${left}px`,
      top: above ? "auto" : `${bottom + 6}px`,
      bottom: above ? `${innerHeight - top + 4}px` : "auto",
      maxHeight: `${(above ? top : innerHeight - bottom) - 14}px`,
    });
  }

  /** Show the month of a day, which becomes the one that the arrow keys start from. */
  #look(day) {
    this.focused = day;
    const chosen = this.date, chosenDay = formatUtc(chosen).slice(0, 10), today = formatUtc(new Date()).slice(0, 10);
    const first = new Date(day);
    first.setUTCDate(1);
    const start = first.getTime() - ((first.getUTCDay() + 6) % 7) * DAY_MS; // weeks start on Monday
    this.month.textContent = MONTH.format(day);
    this.year.textContent = day.getUTCFullYear();
    [...this.days.children].forEach((button, i) => { // the same buttons are kept, so that a click is not lost on the way
      const date = new Date(start + i * DAY_MS), name = formatUtc(date).slice(0, 10), isFocused = date.getTime() === day.getTime();
      Object.assign(button, { textContent: date.getUTCDate(), tabIndex: isFocused ? 0 : -1, autofocus: isFocused });
      button.dataset.time = date.getTime();
      button.setAttribute("aria-label", FULL_DAY.format(date));
      button.setAttribute("aria-pressed", name === chosenDay);
      button.classList.toggle("outside", date.getUTCMonth() !== day.getUTCMonth());
      button.classList.toggle("today", name === today);
    });
    for (const { input, slider, read } of this.timeParts) {
      input.value = two(read(chosen));
      slider.value = read(chosen);
    }
  }

  #pick(date) {
    this.date = date;
    this.#look(date);
    this.#focusDay();
  }

  #focusDay() { this.days.querySelector("[tabindex='0']").focus(); }

  #onDayKey(event) {
    const days = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
    const months = { PageUp: -1, PageDown: 1 }[event.key];
    if (!days && !months) return;
    event.preventDefault();
    this.#look(days ? new Date(this.focused.getTime() + days * DAY_MS) : addMonths(this.focused, event.shiftKey ? 12 * months : months));
    this.#focusDay();
  }

  /** The hours or the minutes: typed, moved with the up and down keys, or with a slider that appears on a click. */
  #setUpTime({ input, slider, count, unitMs, read }) {
    const set = (value) => {
      const change = (value - read(this.date)) * unitMs;
      this.date = new Date(this.date.getTime() + change);
      this.#look(new Date(this.focused.getTime() + change));
    };
    if (matchMedia("(pointer: coarse)").matches) input.inputMode = "none"; // the sliders are enough, without a keyboard over them
    input.addEventListener("focus", () => { this.sliders.hidden = false; input.select(); });
    slider.addEventListener("input", () => set(Number(slider.value)));
    input.addEventListener("change", () => {
      if (/^\d{1,2}$/.test(input.value) && Number(input.value) < count) set(Number(input.value));
      else this.#look(this.focused); // back to the last valid time
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") { input.blur(); this.calendar.hidePopover(); }
      const move = { ArrowUp: 1, ArrowDown: -1 }[event.key];
      if (!move) return;
      event.preventDefault();
      set((Number(input.value) + move + count) % count);
      input.select();
    });
  }
}
