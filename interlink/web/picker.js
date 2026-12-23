// The window where satellites are chosen, from several sources in one go.

import { catalogNumber, matching, recordKey } from "./records.js";

const $ = (id) => document.getElementById(id);
const OWN = "own";
const SHOWN_LIMIT = 300;
const SPREAD = 50;

export class Picker {
  /** loadGroup(id) and parseTle(text) return records. onAdd(records) receives the choice when the user confirms it. */
  constructor({ groups, loadGroup, parseTle, onAdd }) {
    Object.assign(this, { groups, loadGroup, parseTle });
    this.records = new Map([[OWN, []]]); // source -> its records, once loaded
    this.chosen = new Map();             // key -> record, across all sources
    this.listed = new Set();             // keys already in the page's list
    this.source = Object.keys(groups)[0];
    this.#buildSources();

    $("picker-search").addEventListener("input", () => this.#showRecords());
    $("picker-all").addEventListener("click", () => this.#choose(this.#available()));
    $("picker-spread").addEventListener("click", () => this.#choose(this.#spread()));
    $("picker-none").addEventListener("click", () => { this.#matches().forEach((r) => this.chosen.delete(recordKey(r))); this.#showRecords(); });
    $("picker-retry").addEventListener("click", () => this.#open(this.source));
    $("picker-close").addEventListener("click", () => $("picker").close());
    $("picker").addEventListener("click", (event) => { if (event.target === $("picker")) $("picker").close(); });
    $("read-tle").addEventListener("click", () => this.#readTle($("tle").value));
    $("open-file").addEventListener("click", () => $("file").click());
    $("file").addEventListener("change", async () => {
      const file = $("file").files[0];
      if (!file) return;
      $("tle").value = await file.text();
      $("file").value = "";
      await this.#readTle($("tle").value);
    });
    $("picker-add").addEventListener("click", () => {
      $("picker").close();
      onAdd([...this.chosen.values()]);
    });
  }

  open(listedKeys) {
    this.listed = listedKeys;
    this.chosen.clear();
    $("picker").showModal();
    this.#open(this.source);
  }

  #buildSources() {
    this.buttons = new Map();
    for (const [id, name] of [...Object.entries(this.groups), [OWN, "Your own TLE"]]) {
      const button = document.createElement("button"), count = document.createElement("span");
      button.type = "button";
      button.append(name, count);
      button.addEventListener("click", () => { $("picker-search").value = ""; this.#open(id); });
      this.buttons.set(id, { button, count });
      (id === OWN ? $("picker-own") : $("picker-live")).append(button);
    }
  }

  async #open(source) {
    this.source = source;
    for (const [id, { button }] of this.buttons) button.setAttribute("aria-pressed", id === source);
    this.buttons.get(source).button.scrollIntoView({ block: "nearest", inline: "nearest" });
    $("own-tle").hidden = source !== OWN;
    this.#say("");
    this.#showRecords();
    if (this.records.has(source)) return;
    this.#say(`Downloading ${this.groups[source]} from CelesTrak`);
    try {
      this.records.set(source, await this.loadGroup(source));
      if (this.source === source) this.#say("");
    } catch (error) {
      if (this.source === source) this.#say(`${error.message} You can still add your own TLE.`, { failed: true });
    }
    if (this.source === source) this.#showRecords();
  }

  async #readTle(text) {
    try {
      const records = await this.parseTle(text);
      const known = new Map([...this.records.get(OWN), ...records].map((record) => [recordKey(record), record]));
      this.records.set(OWN, [...known.values()]);
      $("tle").value = "";
      this.#say("");
      this.#choose(records.filter((record) => !this.listed.has(recordKey(record))));
    } catch (error) {
      this.#say(error.message, { failed: true, retry: false });
    }
  }

  #say(message, { failed = false, retry = failed } = {}) {
    $("picker-message").textContent = message;
    $("picker-message").classList.toggle("failed", failed);
    $("picker-retry").hidden = !retry;
  }

  #matches() { return matching(this.records.get(this.source) ?? [], $("picker-search").value); }
  #available() { return this.#matches().filter((record) => !this.listed.has(recordKey(record))); }

  #spread() {
    const available = this.#available();
    return Array.from({ length: SPREAD }, (_, i) => available[Math.floor((i * available.length) / SPREAD)]);
  }

  #choose(records) {
    for (const record of records) this.chosen.set(recordKey(record), record);
    this.#showRecords();
  }

  #showRecords() {
    const matches = this.#matches(), available = this.#available().length, loaded = (this.records.get(this.source) ?? []).length > 0;
    $("picker-tools").hidden = !loaded;
    $("picker-all").hidden = available === 0 || available > SHOWN_LIMIT;
    $("picker-all").textContent = `Choose all ${available}`;
    $("picker-spread").hidden = available <= SPREAD;
    $("picker-spread").textContent = `Choose ${SPREAD} spread out`;
    $("picker-list").replaceChildren(...matches.slice(0, SHOWN_LIMIT).map((record) => this.#row(record)));
    $("picker-more").textContent = !loaded ? "" : !matches.length ? "No satellite matches this search."
      : matches.length > SHOWN_LIMIT ? `Showing ${SHOWN_LIMIT} of ${matches.length.toLocaleString("en")}. Search to see the others.` : "";
    this.#showCounts();
  }

  #row(record) {
    const key = recordKey(record), listed = this.listed.has(key);
    const item = document.createElement("li"), label = document.createElement("label"), number = document.createElement("span");
    const box = Object.assign(document.createElement("input"), { type: "checkbox", checked: listed || this.chosen.has(key), disabled: listed });
    box.addEventListener("change", () => { box.checked ? this.chosen.set(key, record) : this.chosen.delete(key); this.#showCounts(); });
    number.textContent = listed ? "In your list" : catalogNumber(record);
    label.append(box, record.name, number);
    item.append(label);
    return item;
  }

  #showCounts() {
    for (const [id, { count }] of this.buttons) {
      const chosen = (this.records.get(id) ?? []).filter((record) => this.chosen.has(recordKey(record))).length;
      count.textContent = chosen || "";
    }
    const total = this.chosen.size;
    $("picker-add").disabled = total === 0;
    $("picker-add").textContent = total === 0 ? "Add satellites" : `Add ${total.toLocaleString("en")} ${total === 1 ? "satellite" : "satellites"}`;
  }
}
