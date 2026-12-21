/** Wait for a selector inside the page the preview draws. */
const shown = async (root: HTMLElement, selector: string) => {
  for (let i = 0; i < 40 && !root.ownerDocument.querySelector(selector); i++) await new Promise(r => setTimeout(r, 25));
};

/** The menu, opened through the control. */
const menu = async (root: HTMLElement) => {
  await shown(root, "[data-worktree-control]");
  root.ownerDocument.querySelector<HTMLButtonElement>("[data-worktree-control]")?.click();
  await shown(root, "[data-menu-row='create']");
};

/** The form, opened through the menu's last row; `type` fills its branch. */
const form = (type?: string) => async (root: HTMLElement) => {
  await menu(root);
  root.ownerDocument.querySelector<HTMLElement>("[data-menu-row='create']")?.click();
  await shown(root, "[role='dialog'] input");
  const input = root.ownerDocument.querySelector<HTMLInputElement>("[role='dialog'] input");
  if (!input || !type) return;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, type);
  input.dispatchEvent(new Event("input", { bubbles: true }));
};

/** The form's start list, opened. */
const start = async (root: HTMLElement) => {
  await form()(root);
  root.ownerDocument.querySelector<HTMLElement>("[role='dialog'] [aria-label='Start from']")?.click();
  await shown(root, "[role='option']");
};

export default [
  { name: "The repo's folder", props: { scene: "folder" } },
  { name: "Reading the folder's branch", props: { scene: "loading" } },
  { name: "In a worktree he made before", props: { scene: "worktree" } },
  { name: "A new worktree, named", props: { scene: "new" } },
  { name: "A new worktree, branch left to Docket", props: { scene: "unnamed" } },
  { name: "A narrow row: the glyph alone", props: { scene: "narrow" } },
  { name: "Menu", props: { scene: "folder" }, prepare: menu },
  { name: "Menu, in a worktree", props: { scene: "worktree" }, prepare: menu },
  { name: "Menu, a new worktree picked", props: { scene: "new" }, prepare: menu },
  { name: "Menu, many worktrees", props: { scene: "many" }, prepare: menu },
  { name: "New worktree", props: { scene: "folder" }, prepare: form() },
  { name: "New worktree, picking the start", props: { scene: "folder" }, prepare: start },
  { name: "New worktree, the start in a repo of many branches", props: { scene: "branches" }, prepare: start },
  { name: "New worktree, a branch that exists", props: { scene: "folder" }, prepare: form("spring-plan") },
  { name: "New worktree, a branch with a worktree", props: { scene: "folder" }, prepare: form("raised-beds") },
  { name: "New worktree, the folder's branch", props: { scene: "folder" }, prepare: form("main") },
];
