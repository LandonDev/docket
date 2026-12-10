/**
 * Whether a key is a managed computer's, as the box's bindings say (index.ts sets it): read where a picture names no
 * holder and so is never a managed window's (the VM's still, work/winvm/still.ts; shared/video/watchRule.ts). A leaf,
 * so the main entry reaches no Work module through it.
 */
let managed: (keyId: string) => boolean = () => false

export function configureManagedKey(fn: (keyId: string) => boolean): void {
  managed = fn
}

export const isManagedKey = (keyId: string): boolean => managed(keyId)

/**
 * Why this key may not Take over a computer (`computer.drive`, `work.browser.drive`), or null. A managed computer's
 * window drives nothing, whatever caps its key holds: a Take over stops the threads that hold the machine, and they
 * may be another sector's.
 */
export function driveRefusal(keyId: string | null | undefined): string | null {
  return keyId && isManagedKey(keyId) ? "forbidden: a managed computer's window does not take over a computer" : null
}
