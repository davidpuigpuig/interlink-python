// Turns the camera around the globe with the mouse or the fingers.
//
// OrbitControls turns a fixed share of what is left at each pointer event and at each frame. So a slow screen or a slow mouse made the
// globe trail behind the hand, and a mouse out of step with the screen made it advance unevenly. Here the events only say how far to
// turn, and each frame turns the share that belongs to the time it lasts.

import { OrbitControls } from "three/addons/controls/OrbitControls.js";

const HELD_MS = 40; // how far behind the hand the globe goes while it is dragged
const COAST_MS = 1000; // from letting go until it stands still
const SLOWEST = 2e-5; // radians per ms, about 3 pixels per second. Let go more slowly than this, it stops at once
const NONE = -1; // the state of OrbitControls when no button or finger is down

// Once released, the speed goes down to nothing as (1 - t / COAST_MS)², with no jump at either end.
const speedLeft = (ms) => (1 - ms / COAST_MS) ** 2;
const travelled = (ms) => (COAST_MS / 3) * (1 - (1 - ms / COAST_MS) ** 3); // the sum of speedLeft until then

export class GlobeControls extends OrbitControls {
  #held = null; // { theta, phi }: the speed of the last frame while it is dragged, in radians per ms
  #coast = null; // { theta, phi, elapsed }: the speed it was released with, and how long ago

  constructor(camera, element) {
    super(camera, element);
    this.enableDamping = true;
    this.enablePan = false;
  }

  /** Whether the globe is dragged or goes on turning after it was released, also before the frame in which that starts. */
  get isTurning() { return this.#held !== null || this.#coast !== null; }

  /** OrbitControls calls it at each event. Only advance() moves the camera. */
  update() {}

  /** Once per frame, with the milliseconds since the one before. */
  advance(elapsed) {
    const isHeld = this.state !== NONE, left = this._sphericalDelta; // what is left to turn
    if (isHeld && this.#coast) { // grabbed while it turned: it goes on from that speed
      const ms = HELD_MS * speedLeft(this.#coast.elapsed);
      left.theta += this.#coast.theta * ms;
      left.phi += this.#coast.phi * ms;
      this.#coast = null;
    }
    if (!isHeld && this.#held) { // released: it goes on from the speed of the last frame, and what was left is part of that
      if (Math.hypot(this.#held.theta, this.#held.phi) > SLOWEST) this.#coast = { ...this.#held, elapsed: 0 };
      this.#held = null;
      left.theta = left.phi = 0;
    }
    if (this.#coast) this.#moveCoast(elapsed);
    this.dampingFactor = isHeld ? 1 - Math.exp(-elapsed / HELD_MS) : 1;
    if (isHeld && elapsed > 0) this.#held = { theta: (left.theta * this.dampingFactor) / elapsed, phi: (left.phi * this.dampingFactor) / elapsed };
    super.update();
  }

  #moveCoast(elapsed) {
    const coast = this.#coast, before = coast.elapsed, ms = travelled((coast.elapsed = Math.min(before + elapsed, COAST_MS))) - travelled(before);
    this._sphericalDelta.theta += coast.theta * ms;
    this._sphericalDelta.phi += coast.phi * ms;
    if (coast.elapsed === COAST_MS) this.#coast = null;
  }
}
