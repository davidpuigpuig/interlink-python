// A field to choose one satellite or pin: it shows the current one, and typing filters the list that opens below.

import { GrowingList } from "./growing-list.js";
const tidy = (text) => text.trim().toLowerCase().replace(/\s+/g, " "); // some names have double spaces

export class SatelliteSelect {
  /** isShown(index) says which satellites to offer. onChoose(index) runs when the user picks one, and the page then sets `value`. */
  constructor(input, list, isShown, onChoose) {
    Object.assign(this, { input, list, isShown, onChoose, satellites: [], current: 0, matches: [], active: 0 });
    this.options = new GrowingList(list, (index, at) => this.#option(index, at));
    input.addEventListener("focus", () => this.#open());
    input.addEventListener("click", () => this.#open());
    input.addEventListener("input", () => this.#filter());
    input.addEventListener("blur", () => this.#close());
    input.addEventListener("keydown", (event) => this.#onKey(event));
    list.addEventListener("mousedown", (event) => event.preventDefault()); // keeps the focus in the field
    list.addEventListener("click", (event) => {
      const option = event.target.closest("li");
      if (option) this.#choose(Number(option.dataset.at));
    });
  }

  setSatellites(satellites) {
    this.satellites = satellites.map(({ name, catalog_number: number, pin }) => ({ name, number: pin ? "Pin" : String(number), search: tidy(name), isPin: Boolean(pin) }));
  }

  set value(index) {
    this.current = index;
    this.input.value = this.input.title = this.satellites[index].name;
  }

  #open() {
    if (!this.list.hidden) return;
    this.input.value = "";
    this.input.placeholder = this.satellites[this.current].name;
    this.list.hidden = false;
    this.input.setAttribute("aria-expanded", "true");
    this.#filter();
  }

  #close() {
    this.list.hidden = true;
    this.input.setAttribute("aria-expanded", "false");
    this.value = this.current;
  }

  #filter() {
    const text = tidy(this.input.value);
    const pins = [], byName = [], byNumber = [];
    this.satellites.forEach(({ search, number, isPin }, i) => {
      if (!this.isShown(i)) return;
      if (search.includes(text)) (isPin ? pins : byName).push(i);
      else if (number.includes(text)) byNumber.push(i);
    });
    this.matches = [...pins, ...byName, ...byNumber];
    this.options.show(this.matches);
    if (!this.matches.length) {
      this.list.append(Object.assign(document.createElement("p"), { textContent: "Nothing matches this search." }));
      this.input.removeAttribute("aria-activedescendant");
      return;
    }
    this.#activate(0);
  }

  #option(index, at) {
    const option = document.createElement("li"), number = document.createElement("span");
    Object.assign(option, { id: `${this.list.id}-${at}`, role: "option" });
    option.dataset.at = at;
    option.setAttribute("aria-selected", index === this.current);
    number.textContent = this.satellites[index].number;
    option.append(this.satellites[index].name, number);
    return option;
  }

  #activate(at) {
    this.list.children[this.active]?.classList.remove("active");
    this.active = at;
    const option = this.list.children[at];
    option.classList.add("active");
    option.scrollIntoView({ block: "nearest" });
    this.input.setAttribute("aria-activedescendant", option.id);
  }

  #choose(at) {
    const index = this.matches[at];
    this.input.blur();
    if (index !== this.current) this.onChoose(index);
  }

  #onKey(event) {
    if (event.key === "Escape") this.input.blur();
    if (!this.matches.length || this.list.hidden) return;
    if (event.key === "Enter") this.#choose(this.active);
    const move = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!move) return;
    event.preventDefault();
    const at = Math.min(Math.max(this.active + move, 0), this.matches.length - 1);
    if (at >= this.list.children.length) this.options.grow();
    this.#activate(at);
  }
}
