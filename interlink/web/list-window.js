// The window with the whole working list: search, filter, show or hide, and remove.

import { GrowingList } from "./growing-list.js";
import { endLabel, endsFirst } from "./ends-first.js";
import { catalogNumber, matching } from "./records.js";

const $ = (id) => document.getElementById(id);
const number = (value) => value.toLocaleString("en");

export class ListWindow {
  /** getList() returns {listed, selected, ends}, where ends are the ones in From and To, which go first. onSelect(records, isShown) and onRemove(records) apply a change to it.
   *  onRemove returns a promise, because it may ask first. */
  constructor({ getList, onSelect, onRemove }) {
    Object.assign(this, { getList, onSelect, onRemove });
    this.list = new GrowingList($("list-items"), (record) => this.#row(record));
    $("list-search").addEventListener("input", () => this.#show());
    $("list-filter").addEventListener("change", () => this.#show());
    $("list-show").addEventListener("click", () => this.#apply(() => onSelect(this.list.items, true)));
    $("list-hide").addEventListener("click", () => this.#apply(() => onSelect(this.list.items, false)));
    $("list-keep").addEventListener("click", () => this.#apply(() => onRemove(this.list.items.filter((record) => !getList().selected.has(record)))));
    $("list-remove").addEventListener("click", () => this.#apply(() => onRemove(this.list.items)));
    $("list-close").addEventListener("click", () => $("list-window").close());
    $("list-window").addEventListener("click", (event) => { if (event.target === $("list-window")) $("list-window").close(); });
  }

  open() {
    $("list-search").value = "";
    $("list-filter").value = "all";
    $("list-window").showModal();
    this.#show();
  }

  async #apply(change) {
    await change();
    this.#show({ keepScroll: true });
  }

  #show(options) {
    const { listed, selected, ends } = this.getList(), filter = $("list-filter").value;
    const matches = matching(endsFirst(listed, ends), $("list-search").value).filter((record) => filter === "all" || selected.has(record) === (filter === "shown"));
    this.list.show(matches, options);
    $("list-empty").hidden = matches.length > 0;
    this.#showCounts();
  }

  #showCounts() {
    const { listed, selected } = this.getList(), items = this.list.items, shown = items.filter((record) => selected.has(record)).length;
    $("list-count").textContent = `${number(selected.size)} of ${number(listed.length)} shown`;
    $("list-show").textContent = `Show ${number(items.length - shown)}`;
    $("list-hide").textContent = `Hide ${number(shown)}`;
    $("list-keep").textContent = `Keep shown ${number(shown)}`;
    $("list-keep").title = `Remove the ${number(items.length - shown)} hidden ones listed here`;
    $("list-remove").textContent = `Remove ${number(items.length)}`;
    $("list-show").disabled = shown === items.length;
    $("list-hide").disabled = shown === 0;
    $("list-keep").disabled = shown === 0 || shown === items.length;
    $("list-remove").disabled = items.length === 0;
  }

  #row(record) {
    const item = document.createElement("li"), label = document.createElement("label"), code = document.createElement("span");
    const box = Object.assign(document.createElement("input"), { type: "checkbox", checked: this.getList().selected.has(record) });
    box.addEventListener("change", () => { this.onSelect([record], box.checked); this.#showCounts(); });
    code.textContent = catalogNumber(record);
    label.append(box, record.name, ...endLabel(record, this.getList().ends), code);
    const remove = Object.assign(document.createElement("button"), { type: "button", textContent: "\u00d7", className: "remove", title: "Remove from the list" });
    remove.setAttribute("aria-label", `Remove ${record.name}`);
    remove.addEventListener("click", () => this.#apply(() => this.onRemove([record])));
    item.append(label, remove);
    return item;
  }
}
