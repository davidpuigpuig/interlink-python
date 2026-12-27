// On a narrow screen, the timeline and the From and To panel share the space under the globe, side by side, and the globe gives
// or takes room as a finger goes from one to the other. On a wide screen none of this can be seen.

import { moveWithPages, setUpSwipeTabs, swiped } from "./swipe-tabs.js";
import { isNarrow } from "./top-panel.js";

const $ = (id) => document.getElementById(id);
const ENDS_SHARE = 0.46; // of the space under the bar, for From and To, which scrolls. The timeline takes what it needs
const beside = matchMedia("(max-width: 1000px) and (max-height: 500px)"); // as in style.css: the deck is beside the globe

/** Tell style.css how much of the deck shows on the timeline, --low, and how much it rises for From and To, --rise.
 *  Returns the space the deck takes from the globe on the right and at the bottom now, in pixels. */
export function fitDeck() {
  const isUnder = !$("timeline").hidden && !beside.matches;
  const low = isUnder ? $("deck-tabs").offsetHeight + $("timeline").offsetHeight : 0;
  const rise = isUnder ? Math.max(0, Math.round(ENDS_SHARE * $("stage").clientHeight) - low) : 0;
  $("mini-time").inert = swiped($("deck-pages")) < 0.5; // under the deck, or on its way there
  document.body.style.setProperty("--low", `${low}px`);
  document.body.style.setProperty("--rise", `${rise}px`);
  return { right: beside.matches ? $("deck").offsetWidth : 0, bottom: low + rise * swiped($("deck-pages")) };
}

/** Scroll the From and To panel to one of its elements, to see what comes after it. */
export function showInDeck(element) {
  if (isNarrow()) element.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
}

/** onFit() runs when the space for the globe changes. */
export function setUpDeck(onFit) {
  setUpSwipeTabs($("deck-tabs"), $("deck-pages"), { isOn: isNarrow, onMove: onFit });
  for (const id of ["deck", "tabs"]) moveWithPages($("deck-pages"), $(id), "translateY(calc(-1 * var(--rise, 0px)))");
  moveWithPages($("deck-pages"), $("mini-time"), "translateY(calc(-1 * var(--rise, 0px) - 54px))"); // its height and the space under the tabs
  $("inspector").addEventListener("focusin", ({ target }) => {
    if (isNarrow() && target.matches("[role=combobox]")) target.closest(".end").scrollIntoView({ block: "start" }); // room for its list, above the keyboard
  });
}
