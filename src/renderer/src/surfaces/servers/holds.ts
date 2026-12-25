import { beforeLeaving } from "../../lib/lastWord";

/** What a tab holds beyond its place in the layout: a file with words he has not saved. Asked before the tab closes, and before the window does. */
export interface TabHold {
  /** false: he keeps it open */
  mayClose(): Promise<boolean>;
  drop(): void;
}
const holds = new Map<string, TabHold>();
let asked = false;
export function holdTab(tabId: string, hold: TabHold): void {
  holds.set(tabId, hold);
  if (asked) return;
  asked = true;
  beforeLeaving(async () => {
    for (const one of [...holds.values()]) if (!(await one.mayClose())) return false;
    return true;
  });
}

/** Closes a tab once what it holds may go; at once where it holds nothing. */
export function letGo(tabId: string, close: () => void): void {
  const hold = holds.get(tabId);
  if (!hold) return close();
  void hold.mayClose().then((may) => {
    if (!may) return;
    holds.delete(tabId);
    hold.drop();
    close();
  });
}
