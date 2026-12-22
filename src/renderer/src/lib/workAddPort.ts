/**
 * How a page of Work's adds a workspace where the rail and its + menu are not
 * mounted: the layout's own new-workspace dialog (work/today/open.ts
 * `openAddWorkspace`). Null while the rail stands. In a file of its own: the
 * first paint reads lib/workSwitch.ts, and nothing in it needs this.
 */
let add: (() => void) | null = null;

export const workAddPort = {
  get: (): (() => void) | null => add,
  /** Returns its off, which clears only its own claim. */
  claim(open: () => void): () => void {
    add = open;
    return () => void (add === open && (add = null));
  },
};
