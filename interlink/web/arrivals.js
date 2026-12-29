// The times that float up beside the destination when a message arrives, as points do in a game, with the result of a race.

const LANDING_MS = 450; // while the message fades into its destination

export class Arrivals {
  constructor(root) {
    this.root = root;
    this.landed = new Map(); // when each message arrived, on the page's clock
    root.addEventListener("animationend", ({ target }) => { if (target === root) root.replaceChildren(); }); // they have faded
  }

  /** Whether there is a time on the screen. */
  get areShown() { return this.root.childElementCount > 0; }

  has(message) { return this.landed.has(message); }

  /** How far a message has faded into its destination: from 0, still whole, to 1. */
  landing(message) {
    return this.has(message) ? Math.min((performance.now() - this.landed.get(message)) / LANDING_MS, 1) : 0;
  }

  /** On which side of the destination the times go, "left" or "right". */
  set side(side) { this.root.className = side; }

  /** Let the time of a message float up. The first one in a race goes higher, with room for
   *  the others below. title, time and gap can be empty. isLate: it comes a moment after the rest. */
  land(message, { title, time, gap, color, isLate }) {
    this.landed.set(message, performance.now());
    const line = document.createElement("p"), part = (tag, text) => Object.assign(document.createElement(tag), { textContent: text });
    line.style.color = color;
    line.classList.toggle("late", isLate);
    if (title) line.append(part("span", title));
    if (time) line.append(part("strong", time));
    if (gap) line.append(part("em", gap));
    this.root.append(line);
  }

  /** The other message of a tie: it arrives, and the first one has said it all. */
  landQuietly(message) { this.landed.set(message, performance.now()); }

  /** They have all arrived, so in a while everything fades. */
  finish() { this.root.classList.add("done"); }

  reset() {
    this.landed.clear();
    this.root.replaceChildren();
    this.root.className = "";
  }

  /** Follow the destination on the screen. */
  moveTo({ x, y, visible }) {
    this.root.hidden = !visible;
    this.root.style.transform = `translate(${x}px, ${y}px)`;
  }
}
