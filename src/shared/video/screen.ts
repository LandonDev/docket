import { APP_NAME, OS_APP_NAME } from '../appName'
import type { VideoRefusal } from '../contract-video'

/**
 * A computer's whole display as video (docs/agents/live-video.md "A whole screen"): one key a machine, any platform,
 * `screen:<envId>`, never a thread. A leaf that imports only the app's names (and a type): the renderer's tiles and the
 * hosts read it alike.
 */

const PREFIX = 'screen:'

export const screenKey = (envId: string): string => `${PREFIX}${envId}`

/** The computer a screen key names, or null for any other key. */
export const screenEnvOf = (key: string | null | undefined): string | null => (key?.startsWith(PREFIX) && key.length > PREFIX.length ? key.slice(PREFIX.length) : null)

/**
 * The long edge a whole screen crosses a link at: 1,920 unless he asks for 2,560 (Sharper). Both keep the picture
 * under the H.264 hardware decode cap of 4096×2304, whatever the display.
 */
export const SCREEN_EDGE = 1_920
export const SCREEN_SHARP_EDGE = 2_560

/** The edge a screen's stream is asked at, never past Sharper's. */
export const screenEdge = (asked: number): number => Math.min(asked, SCREEN_SHARP_EDGE)

/**
 * What a computer says when it tried to capture its screen and could not: sent as `refused: …`, not as one of the
 * wire's reasons, so an older window or phone reads it as a stream that stopped, with its Retry.
 */
export const SCREEN_FAILED = 'The screen capture did not start'

/** Why a whole screen is not shown: the wire's reasons, and `failed` for a capture that did not start (`SCREEN_FAILED`). */
export type ScreenRefusal = VideoRefusal | 'failed'

/** Why a Take over of a whole screen is refused, in words the picture shows (the watched computer says them). */
export const screenDriveRefusal = {
  locked: (name: string): string => `${name} is locked. Its screen can't be unlocked from the picture.`,
  here: (name: string): string =>
    `You're using ${name} right now. Try again after 2 idle minutes, or turn on Allow Take over while I'm using it in Settings on ${name}.`,
  watch: (name: string): string => `${name} doesn't let this computer watch its screen.`,
  unsupported: (name: string): string => `${name} can't be driven from the picture. Update ${APP_NAME} there.`
} as const

/** A computer's in-use refusal, in this release's words and in those of the releases before it. */
const IN_USE = /^You're using .+ right now\./

/**
 * A refused Take over's reason as the stage bar's line says it, where the computer's name is the title above it: the
 * in-use refusal as what frees it and the switch that skips the wait (an older computer's words read the same way), any
 * other reason as the computer said it, without its last full stop.
 */
export function screenDriveLine(reason: string): string {
  if (IN_USE.test(reason)) return `In use. Try again after 2 idle minutes, or allow Take over in Settings there`
  return reason.trim().replace(/\.$/, '')
}

/**
 * Why a whole screen shows no picture when the computer said no to `video.open`: the plate's title and its one line,
 * what to do there. A screen has no 4 fps picture to give way to, so the refusal is said.
 */
export function screenRefusedWords(reason: ScreenRefusal, name: string): { title: string; line?: string } {
  switch (reason) {
    case 'unsupported':
      return { title: `${name} can't show its screen`, line: `Update ${APP_NAME} there` }
    case 'failed':
      return { title: `${name} can't show its screen`, line: SCREEN_FAILED }
    case 'permission':
      return { title: `Screen Recording is off on ${name}`, line: `Turn it on for ${OS_APP_NAME} in System Settings there` }
    case 'off':
    case 'refused':
      return { title: `${name} doesn't let this computer watch its screen`, line: `Change it on ${name}, in Settings, Computer use` }
    default:
      // the box's own refusals (no engine, its one display busy) never answer a screen; said plainly all the same
      return { title: `${name} can't show its screen` }
  }
}
