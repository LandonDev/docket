/**
 * One kind of thread, the setting's read (docs/agents/workspace-links.md). Zero-dependency: main and One Docket's
 * first paint both read it (re-exported by `./scope`).
 */

/** The jobs whose threads are never the one kind, whose switch is not offered and whose stored value is never read: in
 *  Purdue only his own press makes a project thread (main work/scope.ts, the `fromJob` start), and the kind would let a
 *  thread start one. A rule of the university's, kept by sector. */
export const ONE_KIND_WITHHELD: readonly string[] = ['purdue']

/** Whether one kind of thread is on in a job's settings: on unless he stored off. Settings that could not be read are the default. */
export const oneKindOn = (settings: { oneKind?: boolean } | null | undefined): boolean => settings?.oneKind !== false

/** `oneKindOn` for a job by its sector: never in a withheld one. */
export const oneKindFor = (sector: string | null | undefined, settings: { oneKind?: boolean } | null | undefined): boolean =>
  !ONE_KIND_WITHHELD.includes(sector ?? '') && oneKindOn(settings)

/** Whether a job's threads load only its own servers and the add-ons he granted it (`fenceServers`): his choice, else on for a job with its own rules (Purdue) alone. */
export const fencesServers = (settings: { fenceServers?: boolean }, sector: string | null | undefined): boolean =>
  settings.fenceServers ?? ONE_KIND_WITHHELD.includes(sector ?? '')
