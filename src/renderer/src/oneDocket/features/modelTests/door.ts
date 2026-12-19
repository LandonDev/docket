// Pages and the frame's menu list Models, and the page lives in this
// feature's slot, so the press crosses here. They list the row only while a
// view is mounted to answer it (`modelTestsMounted`).
const doors = new Set<() => void>();

export function openModelTests() {
  for (const open of doors) open();
}

export const modelTestsMounted = (): boolean => doors.size > 0;

export function onModelTestsDoor(open: () => void) {
  doors.add(open);
  return () => void doors.delete(open);
}
