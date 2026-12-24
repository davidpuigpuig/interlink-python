// Asks before a removal that would be slow to undo by hand.

const CONFIRM_FROM = 10; // satellites. Fewer go at once

/** Resolves to whether the removal should go ahead. */
export function confirmRemoval(count) {
  if (count < CONFIRM_FROM) return Promise.resolve(true);
  const dialog = document.getElementById("confirm-removal"), satellites = `${count.toLocaleString("en")} satellites`;
  document.getElementById("confirm-title").textContent = `Remove ${satellites}?`;
  document.getElementById("confirm-yes").textContent = `Remove ${satellites}`;
  dialog.returnValue = ""; // Escape leaves the last answer in place
  dialog.showModal();
  return new Promise((resolve) => dialog.addEventListener("close", () => resolve(dialog.returnValue === "remove"), { once: true }));
}
