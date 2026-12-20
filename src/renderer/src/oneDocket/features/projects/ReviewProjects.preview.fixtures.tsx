// ReviewProjectsPreview: the Review projects sheet (ReviewSheet.tsx).

/** The first element that answers, once the render that makes it has landed (a menu's body is a lazy chunk). */
async function found<T extends Element>(find: () => T | null | undefined): Promise<T> {
  for (let waited = 0; waited < 3000; waited += 20) {
    const element = find();
    if (element) return element;
    await new Promise((done) => setTimeout(done, 20));
  }
  throw new Error("The preview's control never appeared");
}

/** Open a project's ⋯ and press one of its rows, as he would. */
async function pick(container: HTMLElement, project: string, row: string): Promise<Document> {
  const page = container.ownerDocument;
  (await found(() => page.querySelector<HTMLButtonElement>(`button[aria-label="Edit ${project}"]`))).click();
  (await found(() => [...page.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent?.trim() === row))).click();
  await found(() => page.querySelector("[data-review-dialog]"));
  return page;
}

export default [
  { name: "proposed", props: { scene: "proposed" } },
  {
    name: "earlier-all",
    props: { scene: "proposed" },
    prepare: async (container: HTMLElement) => {
      const page = container.ownerDocument;
      (await found(() => [...page.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Show 4 more"))).click();
    },
  },
  // A staged edit and an Apply the host refused: Undo at the footer's start, the host's line over it.
  { name: "staged", props: { scene: "staged" } },
  { name: "saved", props: { scene: "saved" } },
  { name: "read-only", props: { scene: "readOnly" } },
  { name: "loading", props: { scene: "loading" } },
  { name: "failed", props: { scene: "failed" } },
  { name: "empty", props: { scene: "empty" } },
  { name: "lifeos-unavailable", props: { scene: "lifeos" } },
  {
    name: "move-out",
    props: { scene: "dialog" },
    prepare: async (container: HTMLElement) => {
      const page = await pick(container, "Spring maps", "Move out…");
      // The third member, from LifeOS: the new project takes its name.
      (await found(() => page.querySelectorAll<HTMLElement>("[data-review-dialog] [role=checkbox]")[2])).click();
    },
  },
  {
    // Its first ticked member came from a merge: the dialog restores that project in place of naming a new one.
    name: "move-out-restores",
    props: { scene: "dialog" },
    prepare: async (container: HTMLElement) => {
      const page = await pick(container, "Spring maps", "Move out…");
      (await found(() => page.querySelectorAll<HTMLElement>("[data-review-dialog] [role=checkbox]")[1])).click();
    },
  },
  {
    name: "stop-making",
    props: { scene: "dialog" },
    prepare: async (container: HTMLElement) => {
      const page = container.ownerDocument;
      (await found(() => page.querySelector<HTMLButtonElement>('button[aria-label="Edit Weather pages"]'))).click();
      (await found(() => [...page.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent?.trim() === "Stop making it…"))).click();
      await found(() => page.querySelector('[role="alertdialog"]'));
    },
  },
  {
    name: "merge",
    props: { scene: "dialog" },
    prepare: async (container: HTMLElement) => {
      const page = await pick(container, "Glossary", "Merge into…");
      (await found(() => page.querySelectorAll<HTMLElement>("[data-review-dialog] [role=radio]")[1])).click();
    },
  },
];
