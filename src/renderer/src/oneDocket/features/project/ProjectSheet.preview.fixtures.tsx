/** Wait for a selector inside the page the preview draws. */
const shown = async (root: HTMLElement, selector: string) => {
  for (let i = 0; i < 40 && !root.ownerDocument.querySelector(selector); i++) await new Promise(r => setTimeout(r, 25));
};

/** The step editor, opened through the sheet's own Edit. */
const edit = async (root: HTMLElement) => {
  await shown(root, "[data-project-sheet] button");
  [...root.ownerDocument.querySelectorAll<HTMLButtonElement>("[data-project-sheet] button")].find(each => each.textContent === "Edit")?.click();
  await shown(root, "[data-project-steps-editor]");
};

export default [
  { name: "Loading", props: { scene: "loading" } },
  { name: "Failed", props: { scene: "failed" } },
  { name: "Repo and ship steps", props: { scene: "steps" } },
  { name: "No repo, no steps", props: { scene: "none" } },
  { name: "Editing ship steps", props: { scene: "steps" }, prepare: edit },
];
