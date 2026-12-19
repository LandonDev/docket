// Pages lists Away history and the view lives in this feature's slot, so the
// press crosses here. With no slot mounted the press does nothing.
const doors = new Set<() => void>();

export function openAwayHistory() {
  for (const open of doors) open();
}

export function onAwayHistoryDoor(open: () => void) {
  doors.add(open);
  return () => void doors.delete(open);
}
