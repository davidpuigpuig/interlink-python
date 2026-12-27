// Pages side by side in the space of one, with a tab for each. A swipe or a tab goes from one to another, and the mark behind
// the tabs moves with the finger. The look and the scrolling are in style.css: .swipe-tabs and .swipe-pages.

const $ = (id) => document.getElementById(id);

/** tabs holds a button for each page, in order, with the id of its page in aria-controls. pages is the element that scrolls.
 *  isOn() says whether the pages are side by side now, since a wide screen can show them all. onMove() runs as they move. */
export function setUpSwipeTabs(tabs, pages, { isOn, onMove = () => {} }) {
  const buttons = [...tabs.children], chosen = document.createElement("span"); // the mark
  const mark = () => {
    const current = Math.round(swiped(pages));
    buttons.forEach((button, i) => {
      button.setAttribute("aria-pressed", i === current);
      $(button.getAttribute("aria-controls")).inert = isOn() && i !== current;
    });
  };
  buttons.forEach((button, i) => button.addEventListener("click", () => pages.scrollTo({ left: i * pages.clientWidth }))); // style.css decides if it slides
  pages.addEventListener("scroll", ({ target }) => {
    if (target !== pages) return;
    if (buttons[Math.round(swiped(pages))].ariaPressed !== "true") mark();
    onMove();
  });
  addEventListener("resize", mark);
  tabs.append(chosen);
  moveWithPages(pages, chosen, `translateX(${100 * (buttons.length - 1)}%)`);
  mark();
}

/** How far the pages have moved: 0 on the first, 1 on the second, and between them while a finger moves them. */
export function swiped(pages) {
  const last = pages.children.length - 1;
  return pages.clientWidth ? Math.min(Math.max(pages.scrollLeft / pages.clientWidth, 0), last) : 0;
}

/** Move an element as the pages move, from its place on the first to `transform` on the last. The browser does it together with
 *  the scroll, so it keeps up with the finger even when drawing the globe takes long. One without ScrollTimeline does it after each scroll. */
export function moveWithPages(pages, element, transform) {
  const frames = { transform: ["translate(0)", transform] }; // nothing else, or the browser would no longer do it with the scroll
  if ("ScrollTimeline" in window) {
    element.animate(frames, { fill: "both", timeline: new ScrollTimeline({ source: pages, axis: "x" }) });
    return;
  }
  const animation = element.animate(frames, { fill: "both", duration: 1 }), last = pages.children.length - 1;
  const follow = () => (animation.currentTime = swiped(pages) / last);
  animation.pause();
  pages.addEventListener("scroll", follow);
  addEventListener("resize", follow);
}
