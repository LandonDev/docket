/**
 * The key of his own that starts an aim (docs/agents/capture.md "Triggers"):
 * an Electron global shortcut, which needs no macOS grant, unlike the double
 * ⌘. None is set at first. A new key is held before the old one is let go,
 * so a key another app holds leaves his old one in place.
 */

export interface Shortcuts {
  register(accelerator: string, callback: () => void): boolean
  unregister(accelerator: string): void
}

export interface KeyState {
  key: string | null
  held: boolean
  error: string | null
}

export class KeyHold {
  private heldKey: string | null = null
  private error: string | null = null

  constructor(
    private readonly shortcuts: Shortcuts,
    private readonly fire: () => void
  ) {}

  /** Hold `want`, or none. Answers whether it is so: false leaves the key before it held. */
  set(want: string | null): boolean {
    this.error = null
    if (want === this.heldKey) return true
    if (want === null) {
      if (this.heldKey) this.shortcuts.unregister(this.heldKey)
      this.heldKey = null
      return true
    }
    let ok = false
    try {
      ok = this.shortcuts.register(want, this.fire)
      if (!ok) this.error = 'Another app holds that key'
    } catch {
      this.error = 'Not a key this computer can hold'
    }
    if (!ok) return false
    if (this.heldKey) this.shortcuts.unregister(this.heldKey)
    this.heldKey = want
    return true
  }

  state(saved: string | null): KeyState {
    return { key: saved, held: this.heldKey !== null && this.heldKey === saved, error: this.error }
  }

  release(): void {
    if (this.heldKey) this.shortcuts.unregister(this.heldKey)
    this.heldKey = null
  }
}
