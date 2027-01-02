// The CelesTrak groups shown in the panel while the list is empty. One click brings in a whole group.

const $ = (id) => document.getElementById(id);

export class GroupList {
  #current = null; // the last group asked for; only that one is added

  isLoading = false;

  /** loadGroup(id) returns records. onLoad(records) receives those of the group that was chosen. onChange() tells that isLoading may be another. */
  constructor({ groups, loadGroup, onLoad, onChange }) {
    Object.assign(this, { groups, loadGroup, onLoad, onChange });
    this.buttons = new Map(Object.entries(groups).map(([id, name]) => {
      const button = Object.assign(document.createElement("button"), { type: "button", textContent: name });
      button.addEventListener("click", () => this.#load(id));
      return [id, button];
    }));
    $("group-buttons").append(...this.buttons.values());
    $("group-retry").addEventListener("click", () => this.#load(this.#current));
  }

  /** Hiding the groups also drops a download that has not finished. */
  show(isShown) {
    $("groups").hidden = !isShown;
    if (!isShown) this.#mark(null, "");
  }

  async #load(id) {
    if (id === this.#current && $("group-retry").hidden) return; // already on its way
    this.#mark(id, `Downloading ${this.groups[id]} from CelesTrak`);
    try {
      const records = await this.loadGroup(id);
      if (this.#current === id) this.onLoad(records);
    } catch (error) {
      if (this.#current === id) this.#mark(id, `${error.message} You can still add your own TLE.`, true);
    }
  }

  #mark(id, message, failed = false) {
    this.#current = id;
    for (const [each, button] of this.buttons) button.setAttribute("aria-pressed", each === id);
    $("group-message").textContent = message;
    $("group-message").classList.toggle("failed", failed);
    $("group-retry").hidden = !failed;
    this.isLoading = id !== null && !failed;
    this.onChange();
  }
}
