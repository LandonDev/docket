// Pages lists All chats and the picker lives in the status line, so the press crosses here. Pages lists the row
// only while a picker is mounted to answer it (`allChatsMounted`): on a thread's route, where it has a chat to start from.
const doors = new Set<() => void>();

export function openAllChats() {
  for (const open of doors) open();
}

export const allChatsMounted = (): boolean => doors.size > 0;

export function onAllChatsDoor(open: () => void) {
  doors.add(open);
  return () => void doors.delete(open);
}
