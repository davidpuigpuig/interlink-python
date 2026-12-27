// A scrolling list that adds its items as the scroll nears the end, so it can hold thousands.

const BATCH = 200;
const NEAR_PX = 300;

export class GrowingList {
  /** toElement(item, position) returns the element of one item. */
  constructor(element, toElement) {
    Object.assign(this, { element, toElement, items: [] });
    element.addEventListener("scroll", () => {
      if (element.scrollTop + element.clientHeight > element.scrollHeight - NEAR_PX) this.grow();
    });
  }

  /** keepScroll stays at the same place, for when only a few items changed. The item that has the focus keeps it. */
  show(items, { keepScroll = false } = {}) {
    const { scrollTop, children } = this.element, count = keepScroll ? Math.max(BATCH, children.length) : BATCH;
    const focused = this.items[[...children].indexOf(document.activeElement?.closest("li"))];
    this.items = items;
    this.element.replaceChildren(...items.slice(0, count).map(this.toElement));
    this.element.scrollTop = keepScroll ? scrollTop : 0;
    if (focused) children[items.indexOf(focused)]?.querySelector("input, button")?.focus({ preventScroll: true });
  }

  grow() {
    const from = this.element.children.length;
    this.element.append(...this.items.slice(from, from + BATCH).map((item, n) => this.toElement(item, from + n)));
  }
}
