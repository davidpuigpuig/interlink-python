// The numbers that float up where a message arrives, as points do in a game: how long it took and, after a race, the difference.

const LANDING_MS = 450; // while the message fades into its destination

export class Arrivals {
  constructor(root) {
    this.root = root;
    this.landed = new Map(); // {at, line} of each message that has arrived. The first is the fastest
    root.addEventListener("animationend", ({ target }) => { if (target === root) root.replaceChildren(); }); // they have faded
  }

  /** Whether there is a time on the screen. */
  get areShown() { return this.root.childElementCount > 0; }

  has(message) { return this.landed.has(message); }

  /** How far a message has faded into its destination: from 0, still whole, to 1. */
  landing(message) {
    const landed = this.landed.get(message);
    return landed ? Math.min((performance.now() - landed.at) / LANDING_MS, 1) : 0;
  }

  /** Let the time of a message float up. The first one goes higher, to leave room for another below. */
  land(message, { text, color }) {
    const line = Object.assign(document.createElement("p"), { textContent: text });
    line.style.color = color;
    this.landed.set(message, { at: performance.now(), line });
    this.root.append(line);
  }

  /** They have all arrived. After a race, say the difference beside each time: both are the same when gap is null. Then everything fades. */
  finish({ isRace, gap }) {
    [...this.landed.values()].forEach(({ line }, n) => {
      if (!isRace) return;
      const difference = document.createElement("span");
      difference.textContent = gap === null ? "Tie" : `${n ? "+" : "\u2212"}${gap}`;
      difference.className = gap === null ? "" : n ? "slower" : "faster";
      line.append(difference);
    });
    this.root.classList.toggle("race", isRace);
    this.root.classList.add("done");
  }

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
