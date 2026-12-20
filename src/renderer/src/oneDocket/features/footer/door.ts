import { useSyncExternalStore } from "react";

// Pages lists All chats and the picker lives in the status line, so the press crosses here. Pages lists the row
// only while a picker is mounted to answer it (`useAllChatsMounted`): on a thread's route, where it has a chat to
// start from. The picker mounts after Pages has drawn, so Pages listens.
const doors = new Set<() => void>();
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((listener) => listener());

export function openAllChats() {
  for (const open of doors) open();
}

export const allChatsMounted = (): boolean => doors.size > 0;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Whether a picker answers the door now, redrawn when one mounts or goes. */
export const useAllChatsMounted = (): boolean => useSyncExternalStore(subscribe, allChatsMounted, allChatsMounted);

export function onAllChatsDoor(open: () => void) {
  doors.add(open);
  tell();
  return () => {
    doors.delete(open);
    tell();
  };
}
