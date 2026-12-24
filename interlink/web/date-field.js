// A date and time in UTC, typed as 2026-12-24 11:25 or chosen in a calendar that opens beside the field.

import { WheelList } from "./wheel-list.js";

const DAY_MS = 86400e3, HOUR_MS = 3600e3, MINUTE_MS = 60e3;
const YEARS = { first: 1000, count: 9000 }; // all those with four figures, as they are typed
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
  /** The calendar is a popover that holds the .month, .year, .hour, .minute and .done buttons, and the .days. */
  constructor(input, calendar) {
    Object.assign(this, { input, calendar, focused: null }); // focused: the day that the arrow keys move
    const part = (name) => calendar.querySelector(`.${name}`);
    [this.month, this.year, this.days, this.hour, this.minute] = ["month", "year", "days", "hour", "minute"].map(part);
    this.days.append(...Array.from({ length: 42 }, () => Object.assign(document.createElement("button"), { type: "button" })));
    input.addEventListener("input", () => input.removeAttribute("aria-invalid"));
    input.addEventListener("change", () => { if (parseUtc(input.value)) this.date = this.date; else input.setAttribute("aria-invalid", "true"); });
    input.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowDown" || !event.altKey) return;
      event.preventDefault();
      calendar.showPopover();
    });
    calendar.addEventListener("beforetoggle", (event) => { if (event.newState === "open") this.#open(); });
    part("done").addEventListener("click", () => calendar.hidePopover());
    this.days.addEventListener("click", (event) => {
      const day = event.target.closest("button");
      if (day) this.#pick(new Date(Number(day.dataset.time)));
    });
    this.days.addEventListener("keydown", (event) => this.#onDayKey(event));
    const later = (unitMs) => (date, change) => new Date(date.getTime() + change * unitMs);
    this.#setUpList(this.month, { count: 12, label: (month) => MONTH.format(Date.UTC(2000, month)) }, (date) => date.getUTCMonth(), addMonths);
    this.#setUpList(this.year, { ...YEARS, label: String }, (date) => date.getUTCFullYear(), (date, years) => addMonths(date, 12 * years));
    this.#setUpList(this.hour, { count: 24, loops: true, label: two }, (date) => date.getUTCHours(), later(HOUR_MS));
    this.#setUpList(this.minute, { count: 60, loops: true, label: two }, (date) => date.getUTCMinutes(), later(MINUTE_MS));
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
    this.hour.textContent = two(chosen.getUTCHours());
    this.minute.textContent = two(chosen.getUTCMinutes());
    for (const [name, button] of Object.entries({ Month: this.month, Year: this.year, Hour: this.hour, Minute: this.minute })) {
      button.setAttribute("aria-label", `${name}, ${button.textContent}`);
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
  /** One part of the date, chosen in a list. read(date) returns it, and move(date, change) gives the date with that part changed. */
  #setUpList(button, values, read, move) {
    let before; // the date when the list opened, so that passing by February does not turn a 31 into a 28
    new WheelList(button, {
      ...values,
      read: () => {
        before = this.focused; // the day in view, which the arrow keys may have moved
        return read(before);
      },
      onChange: (value) => {
        this.date = move(before, value - read(before));
        this.#look(this.date);
      },
    });
  }
}
