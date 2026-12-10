/**
 * The two settings of live video (docs/agents/live-video.md "Settings"),
 * each a row in the host's settings table.
 */

/** The box's browser runs headed on its private display so its picture is video. On unless turned off; read when the browser starts. */
export const BROWSER_VIDEO_SETTING = 'work.browser.video'
/**
 * A Mac's or a PC's own windows may be watched from another host of his; only that machine's own desktop sets it. Left
 * unset it is on for a viewer on his own admin-paired desktop (F-default-allow.md row 24), never on a given computer
 * and never for a phone's or another lesser key; turned on, any viewer `mayWatch` admits; turned off, none.
 */
export const VIDEO_REMOTE_SETTING = 'computer.video.remote'

export const browserVideoOn = (value: string | null | undefined): boolean => value !== '0'
/** Whether this machine's windows go to a viewer: `owner` when the viewer's key is his own desktop's (remote/ownerReads.ts `ownerReader`), `given` when this machine is a given computer. */
export const videoRemoteOn = (value: string | null | undefined, o: { owner?: boolean; given?: boolean } = {}): boolean =>
  value === '1' || (value == null && !!o.owner && !o.given)
/** What the switch shows: on when turned on, or unset on a machine that is not a given computer. */
export const videoRemoteShown = (value: string | null | undefined, given = false): boolean => value === '1' || (value == null && !given)

/**
 * His Take over of this computer's whole screen from another of his (docs/agents/live-video.md "A whole screen") is
 * refused while he uses it, unless he turned this on here. Only this computer's own desktop sets it.
 */
export const SCREEN_TAKEOVER_SETTING = 'computer.screen.takeover'
export const screenTakeoverWhileHere = (value: string | null | undefined): boolean => value === '1'
