import { useSyncExternalStore } from "react";

/** One value and who hears it change: a pane, a file or a tab of this screen outlives the part that draws it. */
export class Store<T extends object> {
  private readonly ears = new Set<() => void>();
  constructor(private value: T) {}
  get now(): T {
    return this.value;
  }
  set(patch: Partial<T>): void {
    this.value = { ...this.value, ...patch };
    for (const tell of [...this.ears]) tell();
  }
  readonly hear = (tell: () => void): (() => void) => {
    this.ears.add(tell);
    return () => void this.ears.delete(tell);
  };
  readonly read = (): T => this.value;
}
export const useStore = <T extends object>(store: Store<T>): T => useSyncExternalStore(store.hear, store.read, store.read);
