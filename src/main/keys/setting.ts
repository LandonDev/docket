import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

/**
 * His switch for sign-in with 1Password (Settings › Computer use, "Sign in with 1Password"): off by default. While it
 * is off no thread is listed `keys_list` or `browser_sign_in` and a call to either is refused. It is on only on a Mac:
 * the PC's Windows Hello broker is not built, and on the box (Linux) it stays off whatever the file says, until the
 * box's browser profiles are out of other threads' reach (docs/agents/browser.md "Sign in with 1Password"). Kept in
 * this computer's own data, written only from his window (src/main/browserViews.ts).
 */

export const signInAllowedOn = (platform: NodeJS.Platform): boolean => platform === 'darwin'

export class SignInSetting {
  private on: boolean | null = null

  constructor(
    private readonly file: string | null,
    private readonly platform: NodeJS.Platform = process.platform
  ) {}

  /** Whether sign-in is offered on this computer now. */
  enabled(): boolean {
    if (!signInAllowedOn(this.platform)) return false
    if (this.on === null) {
      try {
        this.on = !!this.file && existsSync(this.file) && (JSON.parse(readFileSync(this.file, 'utf8')) as { on?: unknown }).on === true
      } catch {
        this.on = false
      }
    }
    return this.on
  }

  /** His press: on or off. Off on a computer where it cannot be on, whatever is asked. */
  set(on: boolean): boolean {
    this.on = on && signInAllowedOn(this.platform)
    if (this.file) {
      mkdirSync(dirname(this.file), { recursive: true })
      writeFileSync(this.file, JSON.stringify({ on: this.on }))
    }
    return this.on
  }

  /** Whether this computer can have it at all: the row is drawn only where it can. */
  available(): boolean {
    return signInAllowedOn(this.platform)
  }
}
