// The list of pins on the ground, in the left panel, and the button that places them on the globe.

const $ = (id) => document.getElementById(id);
const ENDS = 2; // the first time, the globe takes one pin for each end of a path
const degrees = (value, positive, negative) => `${Math.abs(value).toFixed(2)}° ${value < 0 ? negative : positive}`;

export class GroundList {
  /** getPins() returns the pins, [{name, lat, lon}]. onChange(pins, added) receives the new ones, and the pin just added if any.
   *  onPlacing(onPlace) tells the globe to run onPlace({lat, lon}) on a click, or null to stop. */
  constructor({ getPins, onChange, onPlacing }) {
    Object.assign(this, { getPins, onChange, onPlacing, isPlacing: false });
    $("add-pin").addEventListener("click", () => this.#setPlacing(!this.isPlacing));
    document.addEventListener("keydown", (event) => { if (event.key === "Escape" && this.isPlacing) this.#setPlacing(false); });
  }

  #setPlacing(isPlacing) {
    this.isPlacing = isPlacing;
    $("add-pin").textContent = isPlacing ? "Cancel" : "Add a pin";
    $("pin-hint").hidden = !isPlacing;
    this.onPlacing(isPlacing ? (place) => this.#add(place) : null);
  }

  #add({ lat, lon }) {
    const pins = this.getPins(), names = new Set(pins.map(({ name }) => name));
    let number = 1;
    while (names.has(`Pin ${number}`)) number++;
    const pin = { name: `Pin ${number}`, lat: Number(lat.toFixed(4)), lon: Number(lon.toFixed(4)) };
    if (pins.length + 1 >= ENDS) this.#setPlacing(false);
    this.onChange([...pins, pin], pin);
  }

  show() {
    const pins = this.getPins();
    $("pins").replaceChildren(...pins.map((pin) => this.#item(pin)));
    $("elevation-field").hidden = !pins.length;
  }

  #item(pin) {
    const item = document.createElement("li"), place = document.createElement("span");
    const name = Object.assign(document.createElement("input"), { value: pin.name, maxLength: 40, spellcheck: false, title: "Click to rename" });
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
    place.textContent = `${degrees(pin.lat, "N", "S")}, ${degrees(pin.lon, "E", "W")}`;
    const remove = Object.assign(document.createElement("button"), { type: "button", className: "remove", title: "Remove this pin", textContent: "\u00d7" });
    remove.setAttribute("aria-label", `Remove ${pin.name}`);
    remove.addEventListener("click", () => this.onChange(this.getPins().filter((other) => other !== pin)));
    item.append(name, place, remove);
    return item;
  }
}
