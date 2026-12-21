import { id, record, refKey, threadKey, threadRef, workspaceRef, type ThreadRef } from "../navigation/routes";
import { owners, type ActivitySnapshot, type CatalogSnapshot, type Providers, type Slots, type Store } from ".";

const methods = { catalog: "resolveTarget", activity: "setInterest", catalogSync: "apply", results: "set" } as const;
const empty = (): Providers => ({ catalog: null, activity: null, catalogSync: null, results: null });
export type Features = Providers & { slots: Slots };
export const initial = (): Features => ({ ...empty(), slots: {} });
type Loaders = Record<string, () => Promise<unknown>>;

const project = (p: unknown) => record(p) && workspaceRef(p) && id(p.projectId);
const list = (v: unknown): v is unknown[] => Array.isArray(v) && v.length <= 100000;
export function isCatalog(s: unknown): s is CatalogSnapshot {
  return (
    record(s) &&
    s.version === 1 &&
    (s.revision === null || Number.isSafeInteger(s.revision)) &&
    list(s.hosts) &&
    list(s.links) &&
    list(s.aliases) &&
    list(s.projects) &&
    list(s.workspaces) &&
    (s.repos === undefined || list(s.repos)) &&
    [...s.workspaces, ...(s.repos ?? [])].every(
      (w) =>
        record(w) &&
        id(w.label) &&
        list(w.key) &&
        id(w.key[0]) &&
        w.key.every(id) &&
        list(w.copies) &&
        w.copies.every(workspaceRef) &&
        (w.job === null || workspaceRef(w.job)) &&
        list(w.repoKeys) &&
        list(w.projectKeys) &&
        id(w.state),
    ) &&
    s.projects.every((p) => record(p) && list(p.key) && list(p.copies) && p.copies.every(project))
  );
}
/** Cache validated immutable ActivityRow objects so 32ms activity ticks only validate newly created rows. */
const validActivityRows = new WeakSet<object>();

function isValidActivityRow(row: unknown): boolean {
  if (!record(row)) return false;
  if (validActivityRows.has(row)) return true;
  const ok =
    threadRef(row.ref) &&
    (row.workspace === null || workspaceRef(row.workspace)) &&
    (row.project === null || project(row.project)) &&
    (row.master === null || threadRef(row.master)) &&
    "linkFrom" in row &&
    "forecast" in row;
  if (ok) validActivityRows.add(row);
  return ok;
}

export function isActivity(s: unknown): s is ActivitySnapshot {
  return (
    record(s) &&
    s.version === 1 &&
    Number.isSafeInteger(s.revision) &&
    list(s.hosts) &&
    list(s.rows) &&
    s.rows.every(isValidActivityRow)
  );
}

export function joinActivity(catalog: CatalogSnapshot, activity: ActivitySnapshot) {
  const workspaces = new Map(
    [...(catalog.repos ?? []), ...catalog.workspaces].flatMap((w) => w.copies.map((c) => [refKey(c), w] as const)),
  );
  const projects = new Map(
    catalog.projects.flatMap((p) => p.copies.map((c) => [JSON.stringify([c.host, c.workspaceId, c.projectId]), p] as const)),
  );
  return activity.rows.map((row) => ({
    row,
    workspace: row.workspace && workspaces.get(refKey(row.workspace)),
    project: row.project && projects.get(JSON.stringify([row.project.host, row.project.workspaceId, row.project.projectId])),
  }));
}

export function readSnapshot<T>(store: Store<T> | null) {
  try {
    return store?.getSnapshot();
  } catch {
    return undefined;
  }
}

function release(fn: () => void) {
  try {
    fn();
  } catch {
    /* One extension cannot prevent the others from closing. */
  }
}

/** Each entry settles independently. Never run a late connect after switch-off. */
export function loadFeatures(loaders: Loaders, publish: (state: Features) => void): () => void {
  let state = initial();
  let live = true;
  const dispose: (() => void)[] = [];
  const seen = new Set<string>();
  for (const [path, load] of Object.entries(loaders)) {
    const name = /^\.\.\/features\/([^/]+)\/entry\.ts$/.exec(path)?.[1];
    if (!name || seen.has(name) || !(Object.hasOwn(methods, name) || Object.hasOwn(owners, name))) continue;
    seen.add(name);
    void (async () => {
      const mod = await load();
      const entry = record(mod) && mod.default;
      if (!live || !record(entry) || entry.version !== 1 || entry.id !== name) return;
      if (Object.hasOwn(owners, name)) {
        const allowed: readonly string[] = owners[name as keyof typeof owners];
        if (
          !record(entry.slots) ||
          !Object.entries(entry.slots).every(
            ([key, value]) => allowed.includes(key) && typeof value === "function" && !Object.hasOwn(state.slots, key),
          )
        )
          return;
        state = { ...state, slots: { ...state.slots, ...entry.slots } };
      } else {
        if (typeof entry.connect !== "function") return;
        const key = name as keyof Providers;
        const store: unknown = entry.connect();
        if (!record(store) || typeof store.dispose !== "function") return;
        const close = () => (store as unknown as Store).dispose();
        if (![store.subscribe, store.getSnapshot, store[methods[key]]].every((fn) => typeof fn === "function")) {
          release(close);
          return;
        }
        let off: (() => void) | undefined;
        let stopped = false;
        const stop = () => {
          if (stopped) return;
          stopped = true;
          if (off) release(off);
          release(close);
        };
        const update = () => {
          if (!live || stopped) return;
          try {
            const snapshot = (store as unknown as Store).getSnapshot();
            if ((key === "catalog" && !isCatalog(snapshot)) || (key === "activity" && !isActivity(snapshot))) throw Error();
            state = { ...state, [key]: store };
          } catch {
            // Keep listening. A later valid snapshot can restore this provider.
            state = { ...state, [key]: null };
          }
          publish(state);
        };
        dispose.push(stop);
        try {
          off = (store as unknown as Store).subscribe(update);
          if (typeof off !== "function") throw Error();
          if (stopped) release(off);
          else update();
        } catch {
          stop();
        }
        return;
      }
      publish(state);
    })().catch(() => {
      /* Native controls stay in place. */
    });
  }
  return () => {
    live = false;
    for (const close of dispose) close();
  };
}

export function visibleThreads() {
  const groups = new Set<readonly ThreadRef[]>();
  let activity: Providers["activity"] = null;
  let last = "";
  function update() {
    if (!activity) return;
    const union = new Map<string, ThreadRef>();
    for (const refs of groups) for (const ref of refs) if (threadRef(ref)) union.set(threadKey(ref), ref);
    const key = JSON.stringify([...union.keys()].sort());
    if (key === last) return;
    last = key;
    release(() => activity?.setInterest([...union.values()]));
  }
  return {
    use(store: Providers["activity"]) {
      activity = store;
      last = "";
      update();
    },
    interest(refs: readonly ThreadRef[]) {
      const group = [...refs];
      groups.add(group);
      update();
      return () => {
        groups.delete(group);
        update();
      };
    },
  };
}
