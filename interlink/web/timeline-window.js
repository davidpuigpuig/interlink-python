// The window with the large timeline: one row for every simulated satellite, ticked or not, seen from the first of the pair.
// Only the rows in view exist: names are a few reused labels, and bars are drawn on a canvas that stays in place.

import { EDGE, drawRows, rowsHit } from "./charts.js";
import { TimeRuler } from "./time-ruler.js";

const ROW_HEIGHT = 28;
const $ = (id) => document.getElementById(id);
const number = (value) => value.toLocaleString("en");

export class TimelineWindow {
  /** isShown(record) says if a satellite is ticked. onSelect(records, isShown) and onRemove(records) change the working list,
   *  and onPick(row) puts a satellite in To. view and ruling are those of TimeRuler. */
  constructor({ isShown, onSelect, onRemove, onPick, view, ruling }) {
    Object.assign(this, { isShown, view, rows: [], labels: [], ruler: new TimeRuler($("big-ruler"), view, ruling) });
    const records = () => this.rows.map((row) => row.record);
    $("rows-all").addEventListener("click", () => onSelect(records(), true));
    $("rows-none").addEventListener("click", () => onSelect(records(), false));
    $("rows-keep").addEventListener("click", () => onRemove(records().filter((record) => !isShown(record))));
    $("rows-remove").addEventListener("click", () => onRemove(records().filter(isShown)));
    $("big-names").addEventListener("change", ({ target }) => onSelect([this.rows[target.dataset.row].record], target.checked));
    $("big-names").addEventListener("click", ({ target }) => {
      const button = target.closest("button");
      if (button) onPick(this.rows[button.dataset.row]);
    });
    $("big-bars").addEventListener("click", (event) => {
      const { row, progress } = rowsHit($("big-bars"), event, { scroll: $("big-rows").scrollTop, rowHeight: ROW_HEIGHT, labelWidth: 0 });
      ruling.onSeek(view.from + progress * view.span);
      if (this.rows[row] && isShown(this.rows[row].record)) onPick(this.rows[row]);
    });
    $("big-rows").addEventListener("scroll", () => this.#placeNames());
    $("big-rows").style.setProperty("--edge", `${EDGE}px`);
    new ResizeObserver(() => { if (this.isOpen) this.#placeNames(); }).observe($("big-rows"));
    $("timeline-close").addEventListener("click", () => $("timeline-window").close());
    $("timeline-window").addEventListener("click", (event) => { if (event.target === $("timeline-window")) $("timeline-window").close(); });
  }

  get isOpen() { return $("timeline-window").open; }

  open(view) {
    $("timeline-window").showModal();
    $("big-rows").scrollTop = 0;
    this.update(view);
  }

  /** first is the name of the satellite that looks and chosen the index of the one in To. rows are {index, record, name, spans, seconds}, in order. */
  update({ first, chosen, rows, duration, startMs }) {
    Object.assign(this, { chosen, rows, duration, startMs });
    const shown = rows.filter((row) => this.isShown(row.record)).length;
    $("timeline-title").textContent = `What ${first} sees`;
    $("rows-count").textContent = `${number(shown)} of ${number(rows.length)} selected`;
    $("rows-all").disabled = shown === rows.length;
    $("rows-none").disabled = $("rows-remove").disabled = shown === 0;
    $("rows-keep").disabled = shown === 0 || shown === rows.length;
    $("rows-empty").hidden = rows.length > 0;
    $("big-rows").hidden = !rows.length;
    $("big-space").style.height = `${rows.length * ROW_HEIGHT}px`;
    this.#placeNames();
  }

  /** Draw the bars at a time. path is the mark on the time bar, inspected is the index of the pair's second satellite, inRoute the set of those carrying the message. */
  draw(time, clock, path, inspected, inRoute) {
    if (!this.rows.length) return;
    $("big-clock").textContent = clock;
    this.ruler.draw(time, this.startMs, path);
    const rowAt = (n) => {
      const { index, record, spans } = this.rows[n], isShown = this.isShown(record);
      return { spans, selected: isShown && index === inspected, inRoute: inRoute.has(index), faded: !isShown };
    };
    const layout = { count: this.rows.length, rowAt, height: this.#height(), scroll: $("big-rows").scrollTop, rowHeight: ROW_HEIGHT, labelWidth: 0 };
    drawRows($("big-bars"), layout, this.view, time);
  }

  #height() { return Math.min(this.rows.length * ROW_HEIGHT, $("big-rows").clientHeight - $("big-ruler").offsetHeight); }

  #placeNames() {
    const { scrollTop } = $("big-rows"), height = this.#height(), first = Math.floor(scrollTop / ROW_HEIGHT);
    const count = Math.max(0, Math.min(Math.ceil(height / ROW_HEIGHT) + 1, this.rows.length - first));
    while (this.labels.length < count) this.labels.push(this.#label());
    if ($("big-names").children.length !== count) $("big-names").replaceChildren(...this.labels.slice(0, count).map(({ item }) => item));
    $("big-names").style.height = `${height}px`;
    for (let n = 0; n < count; n++) {
      const { item, box, button, name, share } = this.labels[n], row = this.rows[first + n], isShown = this.isShown(row.record);
      item.style.top = `${n * ROW_HEIGHT - (scrollTop % ROW_HEIGHT)}px`;
      box.dataset.row = button.dataset.row = first + n;
      box.checked = isShown;
      box.setAttribute("aria-label", `Show ${row.name}`);
      button.setAttribute("aria-pressed", isShown && row.index === this.chosen);
      button.title = `Put ${row.name} in To`;
      name.textContent = row.name;
      share.textContent = `${((100 * row.seconds) / this.duration).toFixed(1)}%`;
    }
  }

  #label() {
    const [item, label, button, name, to, share] = ["div", "label", "button", "span", "span", "span"].map((tag) => document.createElement(tag));
    const box = Object.assign(document.createElement("input"), { type: "checkbox" });
    item.style.height = `${ROW_HEIGHT}px`;
    button.type = "button";
    name.className = "name";
    Object.assign(to, { className: "to", textContent: "To" });
    share.className = "share";
    label.append(box);
    button.append(name, to, share);
    item.append(label, button);
    return { item, box, button, name, share };
  }
}
