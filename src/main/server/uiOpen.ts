/**
 * What `ui.open` hands to this computer's windows (lane N6, shared/copyThere.ts): the main process sets it once its
 * windows can open things (tray.ts brings one forward, as a press on a master does). Unset on a computer with no
 * window, the box: there `ui.open` is refused in words.
 */
export interface UiOpener {
  thread(sessionId: string, hostId: string): void
  file(path: string): void
}

export const uiOpener: { current: UiOpener | null } = { current: null }
