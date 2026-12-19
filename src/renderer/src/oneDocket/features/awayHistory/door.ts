// Pages lists Away history and the view lives in this feature's slot, so the
// press crosses here. Pages lists the row only while a view is mounted to
// answer it (`awayHistoryMounted`).
const doors = new Set<() => void>();

export function openAwayHistory() {
  for (const open of doors) open();
}

export const awayHistoryMounted = (): boolean => doors.size > 0;

export function onAwayHistoryDoor(open: () => void) {
  doors.add(open);
  return () => void doors.delete(open);
}
