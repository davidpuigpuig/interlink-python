// On a narrow screen the left panel hangs from the bar at the top, over the globe. A tap on the bar opens and closes it.

const $ = (id) => document.getElementById(id);
const narrow = matchMedia("(max-width: 1000px)"); // the same width as in style.css

export const isNarrow = () => narrow.matches;

/** On a wide screen the panel is always in view, and this changes nothing that can be seen. */
export function openPanel(isOpen) {
  document.body.classList.toggle("has-panel", isOpen);
  $("open-panel").setAttribute("aria-expanded", isOpen);
}

const isPanelOpen = () => document.body.classList.contains("has-panel");

/** After something that is seen on the globe, asked for further down the page. */
export function showGlobe() {
  if (isNarrow()) scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
}

export function setUpPanel() {
  $("open-panel").addEventListener("click", () => openPanel(!isPanelOpen()));
  $("shade").addEventListener("click", () => openPanel(false));
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !isNarrow() || !isPanelOpen() || document.querySelector("dialog[open]")) return;
    openPanel(false);
    $("open-panel").focus();
  });
}
