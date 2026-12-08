import { NOT_STARTED_HERE, refusedLine } from '../../src/shared/codeUpdate'

/**
 * The words the packaged proof (scripts/e2e-code-update.ts) waits for, taken from the app's own functions so they
 * cannot drift from what he sees. From 052535ac2 (2026-11-26) the notice read "This update did not start last
 * time." while the proof still waited for "did not start here", and "the same commit is not taken twice" failed
 * on every release until 2026-12-08.
 */

/** The notice a commit that did not start here gets when it is offered again. */
export const REFUSED_AGAIN_NOTICE = refusedLine(NOT_STARTED_HERE)
