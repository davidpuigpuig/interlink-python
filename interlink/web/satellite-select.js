// A field to choose one satellite: it shows the current one, and typing filters the list that opens below.

const BATCH = 200; // options added each time the scroll nears the end
const tidy = (text) => text.trim().toLowerCase().replace(/\s+/g, " "); // some names have double spaces

export class SatelliteSelect {
  /** onChoose(index) runs when the user picks a satellite. The page then sets `value`. */
  constructor(input, list, onChoose) {
    Object.assign(this, { input, list, onChoose, satellites: [], current: 0, matches: [], active: 0 });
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
    list.addEventListener("scroll", () => {
      if (list.scrollTop + list.clientHeight > list.scrollHeight - 200) this.#addOptions();
    });
  }

  setSatellites(satellites) {
    this.satellites = satellites.map(({ name, catalog_number: number }) => ({ name, number: String(number), search: tidy(name) }));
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
    const byName = [], byNumber = [];
    this.satellites.forEach(({ search, number }, i) => {
      if (search.includes(text)) byName.push(i);
      else if (number.includes(text)) byNumber.push(i);
    });
    this.matches = [...byName, ...byNumber];
    this.list.replaceChildren();
    this.list.scrollTop = 0;
    if (!this.matches.length) {
      this.list.append(Object.assign(document.createElement("p"), { textContent: "No satellite matches this search." }));
      this.input.removeAttribute("aria-activedescendant");
      return;
    }
    this.#addOptions();
    this.#activate(0);
  }

  #addOptions() {
    const from = this.list.querySelectorAll("li").length;
    this.list.append(...this.matches.slice(from, from + BATCH).map((i, n) => {
      const option = document.createElement("li"), number = document.createElement("span");
      Object.assign(option, { id: `${this.list.id}-${from + n}`, role: "option" });
      option.dataset.at = from + n;
      option.setAttribute("aria-selected", i === this.current);
      number.textContent = this.satellites[i].number;
      option.append(this.satellites[i].name, number);
      return option;
    }));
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
    if (at >= this.list.children.length) this.#addOptions();
    this.#activate(at);
  }
}
