/**
 * A thread named by the id its host knows it under, opened from a page that has no open handler of its own (a
 * computer's Load section in Settings). App registers its own on mount (`onOpenHostThread`, the one lib/trayOpen.ts
 * serves the menu bar and the Masters page with), so a press here opens what a click on its row opens.
 */
let opener: ((threadId: string, hostId: string) => void) | null = null;

export function setHostThreadOpener(next: ((threadId: string, hostId: string) => void) | null): void {
  opener = next;
}

export function openHostThread(threadId: string, hostId: string): void {
  opener?.(threadId, hostId);
}
