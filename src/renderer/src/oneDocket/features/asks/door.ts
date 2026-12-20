// Pages lists Asks and the page lives in this feature's slot, so the press crosses here. Pages lists the row only
// while a page is mounted to answer it (`asksMounted`).
const doors = new Set<() => void>();

export function openAsks() {
  for (const open of doors) open();
}

export const asksMounted = (): boolean => doors.size > 0;

export function onAsksDoor(open: () => void) {
  doors.add(open);
  return () => void doors.delete(open);
}
