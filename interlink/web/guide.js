// The guide over the 3D view, one topic at a time. The texts and drawings are in index.html.

const $ = (id) => document.getElementById(id);

function setOpen(isOpen) {
  $("guide").hidden = !isOpen;
  $("open-guide").hidden = isOpen;
  $("open-guide").setAttribute("aria-expanded", isOpen);
  $(isOpen ? "guide-close" : "open-guide").focus();
}

export function setUpGuide() {
  const topics = [...$("guide").querySelectorAll("[data-topic]")];
  const show = (wanted) => {
    for (const topic of topics) {
      topic.setAttribute("aria-pressed", topic === wanted);
      $(`guide-${topic.dataset.topic}`).hidden = topic !== wanted;
    }
    $("guide-topic").textContent = wanted.textContent;
    $("guide-text").scrollTop = 0;
    wanted.scrollIntoView({ block: "nearest", inline: "nearest" });
  };
  topics.forEach((topic) => topic.addEventListener("click", () => show(topic)));
  show(topics[0]);
  $("open-guide").addEventListener("click", () => setOpen(true));
  $("guide-close").addEventListener("click", () => setOpen(false));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !$("guide").hidden && !event.target.closest("input, dialog")) setOpen(false);
  });
}
