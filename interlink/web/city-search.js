// The field that finds a city to put a pin on. The file has the capitals and the cities over 100,000 people, the largest first.

import { CITIES_FILE } from "./assets.js";

const SHOWN = 7;
const plain = (text) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();
const countries = new Intl.DisplayNames(["en"], { type: "region", fallback: "code" });

let cities = null; // downloaded the first time it is needed

async function loadCities() {
  const response = await fetch(CITIES_FILE);
  if (!response.ok) throw new Error("The list of cities did not load. Click on the globe instead.");
  return (await response.text()).trim().split("\n").map((line) => {
    const [name, code, lat, lon] = line.split("|");
    return { name, country: countries.of(code), lat: Number(lat), lon: Number(lon), search: plain(name) };
  });
}

/** Cities whose name starts with the text, then those with a word that does. "city, country" narrows the search. */
function find(text) {
  const [name, country = ""] = text.split(",").map(plain);
  if (!name) return [];
  const inCountry = (city) => plain(city.country).startsWith(country);
  const starts = cities.filter((city) => city.search.startsWith(name) && inCountry(city));
  return [...starts, ...cities.filter((city) => !city.search.startsWith(name) && city.search.includes(` ${name}`) && inCountry(city))].slice(0, SHOWN);
}

export class CitySearch {
  /** onChoose({name, lat, lon}) runs when the user picks a city. */
  constructor(input, list, onChoose) {
    Object.assign(this, { input, list, onChoose, matches: [], active: 0 });
    input.addEventListener("input", () => this.#show());
    input.addEventListener("keydown", (event) => this.#onKey(event));
    list.addEventListener("mousedown", (event) => event.preventDefault()); // keeps the focus in the field
    list.addEventListener("click", (event) => {
      const option = event.target.closest("li");
      if (option) this.#choose(Number(option.dataset.at));
    });
  }

  clear() {
    this.input.value = "";
    this.#show();
  }

  async #show() {
    let problem = "";
    if (!cities && this.input.value) {
      try { cities = await loadCities(); } catch (error) { problem = error.message; }
    }
    this.matches = cities ? find(this.input.value) : [];
    this.active = 0;
    if (!problem && !this.matches.length) problem = "No city matches. Click on the globe instead.";
    this.list.hidden = !this.input.value.trim();
    this.input.setAttribute("aria-expanded", !this.list.hidden);
    this.list.replaceChildren(...this.matches.map(({ name, country }, at) => {
      const option = Object.assign(document.createElement("li"), { id: `${this.list.id}-${at}`, role: "option" });
      option.dataset.at = at;
      option.append(name, Object.assign(document.createElement("span"), { textContent: country }));
      return option;
    }));
    if (this.matches.length) this.#activate(0);
    else this.list.append(Object.assign(document.createElement("p"), { textContent: problem }));
  }

  #activate(at) {
    this.active = at;
    [...this.list.children].forEach((option, i) => {
      option.classList.toggle("active", i === at);
      option.setAttribute("aria-selected", i === at);
    });
    this.input.setAttribute("aria-activedescendant", this.list.children[at].id);
  }

  #choose(at) {
    const { name, lat, lon } = this.matches[at];
    this.clear();
    this.onChoose({ name, lat, lon });
  }

  #onKey(event) {
    const move = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (event.key === "Enter") event.preventDefault(); // it would run the simulation
    if (!this.matches.length) return;
    if (event.key === "Enter") this.#choose(this.active);
    if (!move) return;
    event.preventDefault();
    this.#activate(Math.min(Math.max(this.active + move, 0), this.matches.length - 1));
  }
}
