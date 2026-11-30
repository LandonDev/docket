/** What a descendant row of a thread carries of its record (`SessionMeta.working`). */
export interface RecordRow {
  id: string;
  working?: { things: readonly unknown[] } | null;
}

/**
 * A child of this thread, at any depth, has a record of what it is working on: the touches store is worth opening
 * (docs/agents/work-subagent-file.md "Watching"). Kept out of the first paint: a Work thread's canvas chunk asks it.
 */
export function hasRecord(rootId: string, childrenOf: (id: string) => readonly RecordRow[]): boolean {
  const todo = [rootId];
  for (let seen = 0; todo.length && seen < 512; seen++) {
    for (const child of childrenOf(todo.pop()!)) {
      if (child.working?.things.length) return true;
      todo.push(child.id);
    }
  }
  return false;
}
