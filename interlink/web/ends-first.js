// In a list, the ones in From and To go first, each with a label, and a button under them hides all the others.

const HIDE_BUTTON = Symbol("the row of the button");

/** The items with those of `ends` first, From before To. The rest keep their order. */
export function endsFirst(items, ends) {
  const first = ends.filter((end) => items.includes(end));
  return first.length ? [...first, ...items.filter((item) => !first.includes(item))] : items;
}

/** The label of an item in From or To, or nothing for the rest. */
export function endLabel(item, ends) {
  const at = ends.indexOf(item);
  return at < 0 ? [] : [Object.assign(document.createElement("span"), { className: `end-label ${"ab"[at]}`, textContent: ["From", "To"][at] })];
}

export class OthersButton {
  /** isShown(item) says if an item is ticked, and onShow(items, isShown) ticks or unticks some. */
  constructor({ isShown, onShow }) {
    Object.assign(this, { isShown, onShow, others: [], lastHidden: [] });
    this.button = Object.assign(document.createElement("button"), { type: "button", className: "quiet" });
    this.button.addEventListener("click", () => this.#toggle());
    this.row = Object.assign(document.createElement("li"), { className: "others" });
    this.row.append(this.button);
  }

  /** The rows of a list: the ends, the button and the rest. Without ends or without others there is no button. */
  rows(items, ends) {
    const sorted = endsFirst(items, ends), count = ends.filter((end) => items.includes(end)).length;
    this.others = count ? sorted.slice(count) : [];
    this.update();
    return this.others.length ? [...sorted.slice(0, count), HIDE_BUTTON, ...this.others] : sorted;
  }

  /** The element of a row, where toElement(item) gives those of the items. */
  element(row, toElement) { return row === HIDE_BUTTON ? this.row : toElement(row); }

  /** Say what the button does now. Call it when a tick changes. */
  update() { this.button.textContent = this.others.some(this.isShown) ? "Hide the others" : "Show the others"; }

  /** Hide the others or, when they all are hidden, bring back those that the button hid. */
  #toggle() {
    const shown = this.others.filter(this.isShown);
    if (shown.length) {
      this.lastHidden = shown;
      this.onShow(shown, false);
      return;
    }
    const others = new Set(this.others), back = this.lastHidden.filter((item) => others.has(item));
    this.onShow(back.length ? back : this.others, true);
  }
}
