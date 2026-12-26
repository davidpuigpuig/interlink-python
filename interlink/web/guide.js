// The guide over the 3D view, one topic at a time. The texts and drawings are in index.html.

const $ = (id) => document.getElementById(id);

export function setUpGuide() {
  const pages = $("guide-pages");
  const topics = [...$("guide").querySelectorAll("[data-topic]")];
  const pageOf = (topic) => $(`guide-${topic.dataset.topic}`);
  let current;

  const mark = (wanted) => {
    current = wanted;
    for (const topic of topics) {
      topic.setAttribute("aria-pressed", topic === wanted);
      pageOf(topic).inert = topic !== wanted;
    }
    wanted.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
  };
  const goTo = (topic, behavior) => pages.scrollTo({ left: topics.indexOf(topic) * pages.clientWidth, behavior });

  const setOpen = (isOpen) => {
    $("guide").hidden = !isOpen;
    $("open-guide").hidden = isOpen;
    $("open-guide").setAttribute("aria-expanded", isOpen);
    $(isOpen ? "guide-close" : "open-guide").focus();
    if (isOpen) goTo(current, "instant"); // a hidden element can lose its scroll position
  };

  for (const topic of topics) {
    pageOf(topic).querySelector("h3").textContent = topic.textContent;
    topic.addEventListener("click", () => {
      pageOf(topic).querySelector(".text").scrollTop = 0;
      const isBeside = Math.abs(topics.indexOf(topic) - topics.indexOf(current)) === 1;
      goTo(topic, isBeside ? "auto" : "instant"); // auto: style.css decides if it slides
    });
  }
  // The position decides the topic, so a finger and a button end the same way.
  pages.addEventListener("scroll", () => {
    const nearest = topics[Math.round(pages.scrollLeft / pages.clientWidth)];
    if (nearest && nearest !== current) mark(nearest);
  });
  mark(topics[0]);

  $("open-guide").addEventListener("click", () => setOpen(true));
  $("guide-close").addEventListener("click", () => setOpen(false));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !$("guide").hidden && !event.target.closest("input, dialog")) setOpen(false);
  });
}
