// The list of pins on the ground, in the left panel, and the button that places them, on the globe or on a city.

import { CitySearch } from "./city-search.js";
import { OthersButton, endLabel } from "./ends-first.js";
import { isReadyCity, isSamePlace } from "./ready-cities.js";

const $ = (id) => document.getElementById(id);
const ENDS = 2; // the first time, the globe takes one pin for each end of a path
const degrees = (value, digits, positive, negative) => `${Math.abs(value).toFixed(digits)}° ${value < 0 ? negative : positive}`;
const placeText = ({ lat, lon }, digits) => `${degrees(lat, digits, "N", "S")}, ${degrees(lon, digits, "E", "W")}`;

export class GroundList {
  /** getPins() returns the pins, [{name, lat, lon, dish, selected}], where selected is whether it is ticked, and getEnds() the ones in From and To. onChange(pins, {added, ticked}) receives the new ones, and the pin just added or ticked if any.
   *  onPlacing(onPlace) tells the globe to run onPlace({lat, lon}) on a click, or null to stop. onCity(pin) runs after choosing a city, in the search or with its tick. */
  constructor({ getPins, getEnds, onChange, onPlacing, onCity }) {
    Object.assign(this, { getPins, getEnds, onChange, onPlacing, onCity, isPlacing: false, rows: [], ends: [] });
    this.search = new CitySearch($("city"), $("cities"), (city) => { this.#add(city); onCity(city); });
    this.others = new OthersButton({ isShown: (pin) => pin.selected, onShow: (pins, isShown) => { for (const pin of pins) pin.selected = isShown; onChange([...getPins()]); } });
    $("add-pin").addEventListener("click", () => this.#setPlacing(!this.isPlacing));
    document.addEventListener("keydown", (event) => { if (event.key === "Escape" && this.isPlacing) this.#setPlacing(false); });
  }

  #setPlacing(isPlacing) {
    this.isPlacing = isPlacing;
    $("add-pin").textContent = isPlacing ? "Cancel" : "Add a pin";
    $("pin-place").hidden = !isPlacing;
    this.search.clear();
    if (isPlacing) $("city").focus();
    this.onPlacing(isPlacing ? (place) => this.#add(place) : null);
  }

  #add({ name, lat, lon }) {
    const pins = this.getPins(), isLast = pins.filter(({ selected }) => selected).length + 1 >= ENDS;
    const ready = pins.find((pin) => isReadyCity(pin) && isSamePlace(pin, { name, lat, lon }));
    if (isLast) this.#setPlacing(false);
    if (ready) { // already in the list, so it only needs its tick
      ready.selected = true;
      this.onChange([...pins], this.getEnds().includes(ready) ? {} : { added: ready });
      return;
    }
    const names = new Set(pins.map((pin) => pin.name)), base = name ?? "Pin";
    let number = 1;
    const numbered = () => (name && number === 1 ? name : `${base} ${number}`);
    while (names.has(numbered())) number++;
    const pin = { name: numbered(), lat: Number(lat.toFixed(4)), lon: Number(lon.toFixed(4)), dish: true, selected: true };
    this.onChange([pin, ...pins], { added: pin }); // above the cities that are always there
  }

  /** Show the list again if there are others in From or To. */
  showEnds() { if (this.getEnds().some((end, n) => end !== this.ends[n])) this.show(); }

  show() {
    const pins = this.getPins(), focused = document.activeElement?.closest("#pins li"), fieldsOf = (item) => [...item?.querySelectorAll("input, button") ?? []], field = fieldsOf(focused).indexOf(document.activeElement);
    const row = this.rows[[...$("pins").children].indexOf(focused)];
    this.ends = this.getEnds();
    this.rows = this.others.rows(pins, this.ends);
    $("pins").replaceChildren(...this.rows.map((each) => this.others.element(each, (pin) => this.#item(pin))));
    if (row) fieldsOf($("pins").children[this.rows.indexOf(row)])[field]?.focus(); // the list is new, and what had the focus keeps it
    $("pin-count").textContent = `${pins.filter(({ selected }) => selected).length} of ${pins.length}`;
  }

  #item(pin) {
    const item = document.createElement("li"), place = document.createElement("span"), isCity = isReadyCity(pin);
    const box = Object.assign(document.createElement("input"), { type: "checkbox", checked: pin.selected });
    box.setAttribute("aria-label", `Show ${pin.name}`);
    box.addEventListener("change", () => {
      pin.selected = box.checked;
      this.onChange([...this.getPins()], box.checked ? { ticked: pin } : {});
      if (box.checked) this.onCity(pin);
    });
    place.textContent = placeText(pin, 1);
    place.title = placeText(pin, 4);
    item.append(box, isCity ? this.#cityName(pin, box) : this.#nameField(pin), ...endLabel(pin, this.getEnds()), place);
    if (!isCity) item.append(this.#removeButton(pin));
    item.classList.toggle("city", isCity);
    return item;
  }

  /** One of the cities that are always there: its name is part of the tick box, as with the satellites. */
  #cityName(pin, box) {
    box.id = `tick-${pin.name.replaceAll(" ", "-")}`;
    return Object.assign(document.createElement("label"), { htmlFor: box.id, textContent: pin.name, title: placeText(pin, 4) });
  }

  #nameField(pin) {
    const name = Object.assign(document.createElement("input"), { value: pin.name, maxLength: 40, spellcheck: false, title: `Click to rename. ${placeText(pin, 4)}` });
    name.setAttribute("aria-label", "Name of the pin");
    name.addEventListener("change", () => {
      pin.name = name.value = name.value.trim() || pin.name;
      this.onChange([...this.getPins()]);
    });
    name.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault(); // it would run the simulation
      name.blur();
    });
    return name;
  }

  #removeButton(pin) {
    const remove = Object.assign(document.createElement("button"), { type: "button", className: "remove", title: "Remove this pin", textContent: "\u00d7" });
    remove.setAttribute("aria-label", `Remove ${pin.name}`);
    remove.addEventListener("click", () => this.onChange(this.getPins().filter((other) => other !== pin)));
    return remove;
  }
}
