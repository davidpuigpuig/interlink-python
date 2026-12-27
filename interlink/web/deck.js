// On a narrow screen, the timeline and the From and To panel share the space under the globe, side by side, and the globe gives
// or takes room as a finger goes from one to the other. On a wide screen none of this can be seen.

import { setUpSwipeTabs, swiped } from "./swipe-tabs.js";
import { isNarrow } from "./top-panel.js";

const $ = (id) => document.getElementById(id);
const ENDS_SHARE = 0.46; // of the space under the bar, for From and To, which scrolls. The timeline takes what it needs
const beside = matchMedia("(max-width: 1000px) and (max-height: 500px)"); // as in style.css: the deck is beside the globe

/** Give the deck its height. Returns the space it takes from the globe on the right and at the bottom, in pixels. */
export function fitDeck() {
  if ($("timeline").hidden) return { right: 0, bottom: 0 };
  const lowest = $("deck-tabs").offsetHeight + $("timeline").offsetHeight, highest = Math.max(lowest, ENDS_SHARE * $("stage").clientHeight);
  const height = Math.round(lowest + swiped($("deck-pages")) * (highest - lowest));
  $("deck").style.setProperty("--height", `${height}px`);
  return beside.matches ? { right: $("deck").offsetWidth, bottom: 0 } : { right: 0, bottom: height };
}

/** Scroll the From and To panel to one of its elements, to see what comes after it. */
export function showInDeck(element) {
  if (isNarrow()) element.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
}

/** onFit() runs when the space for the globe changes. */
export function setUpDeck(onFit) {
  setUpSwipeTabs($("deck-tabs"), $("deck-pages"), {
    isOn: isNarrow,
    onMove: () => {
      document.body.classList.add("has-swiped");
      onFit();
    },
  });
  $("inspector").addEventListener("focusin", ({ target }) => {
    if (isNarrow() && target.matches("[role=combobox]")) target.closest(".end").scrollIntoView({ block: "start" }); // room for its list, above the keyboard
  });
}
