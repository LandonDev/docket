/** What a tab holds beyond its place in the layout: a file with words he has not saved. Asked before the tab closes. */
export interface TabHold {
  /** false: he keeps it open */
  mayClose(): Promise<boolean>;
  drop(): void;
}
const holds = new Map<string, TabHold>();
export const holdTab = (tabId: string, hold: TabHold): void => void holds.set(tabId, hold);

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
