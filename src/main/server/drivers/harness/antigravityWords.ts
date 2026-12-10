/**
 * The words an Antigravity thread's error rows carry, and nothing else: the
 * driver writes them (drivers/antigravity.ts) and the host's verdict reads
 * them (failureKind.ts). No import, so the classifier does not load a driver.
 */

/** No Google account is signed in for the thread's profile. */
export const AGY_SIGNED_OUT = 'Antigravity is not signed in on this computer'
/** The installed agy answered `initialize` with a protocol no fixture here covers. */
export const AGY_PROTOCOL_UNKNOWN = 'speaks an ACP protocol this Docket does not know'
/** Google answered 503 or UNAVAILABLE for the model. */
export const AGY_NO_CAPACITY = 'Google has no capacity for this model right now'
/** Google refused the request a reply was being written into (400 INVALID_ARGUMENT): on 2026-12-10 it cut replies
 *  that were writing several tool calls at once, and came back each time the thread tried the same step. */
export const AGY_REQUEST_REFUSED = "Google refused this turn's request"
/** The row of a turn Google refused, when the thread goes on in a fresh agy session from its own history. */
export const AGY_FRESH_SESSION = `${AGY_REQUEST_REFUSED} (400). A fresh Antigravity session goes on from this thread's history.`
/** Why the fresh session's first turn exists, in the registry's continue nudge ("The previous turn was cut off by …"). */
export const AGY_FRESH_REASON =
  "Google refusing the reply with a 400 (INVALID_ARGUMENT) while it was being written, so this is a fresh Antigravity session and the conversation so far is replayed above. Make one tool call per reply and keep each call's arguments short"
/** The signed-in account is not offered the thread's model. */
export const modelRefusal = (model: string): string => `Antigravity model ${model} is not available for this Google account`
export const AGY_MODEL_REFUSED = /^Antigravity model .+ is not available for this Google account/

/** A limit's words with the time agy said it lifts, where it said one. */
export const withReset = (message: string, resetsAt: number | null): string => (resetsAt === null ? message : `${message} (resets ${new Date(resetsAt).toISOString()})`)

/** The reset time `withReset` wrote into a row's words, or null. */
export function resetIn(message: string): number | null {
  const at = Date.parse(/\(resets (\d{4}-\d\d-\d\dT[\d:.]+Z)\)/.exec(message)?.[1] ?? '')
  return Number.isFinite(at) ? at : null
}
