/**
 * Whether Capture's aim is live or its sheet is on screen (src/main/aim/session.ts sets it). While it is, computer
 * use posts no key and no pointer event anywhere (policy.ts `refusedTarget`): a thread's posted ⌘ ⌘, clicks, words
 * and Return would otherwise aim, mark, write and send as him, since the sheet is Docket's and the app in front
 * stays the one he marks. A module of its own, with no import, so the policy reads it without the aim's code.
 */
let live = false

export function setAimLive(on: boolean): void {
  live = on
}

export function aimLive(): boolean {
  return live
}
