/**
 * What scripts/ios-look-guard.test.ts skips while "The phone wears the desktop's look" is being built
 * (.temp-code/plan-uYt7k25ayOsm.md, "The pieces and their files"). Each surface piece owns the lines of
 * its row: when its screens meet the standard it deletes them, and the guard then holds those files
 * too. A path ending in `/` is a folder, one ending in `*` a prefix, anything else one file; all are
 * relative to ios/TempCode.
 *
 * `EXCEPTIONS` are the places that keep a pattern the guard refuses on purpose, each with its reason,
 * and stay after the build.
 */
export type Pending = { path: string; piece: string }
export type Exception = { path: string; rule: string; reason: string }

const row = (piece: string, paths: string[]): Pending[] => paths.map((path) => ({ path, piece }))

export const PENDING: Pending[] = [
]

export const EXCEPTIONS: Exception[] = [
  {
    path: 'Sources/Design/LookGallery.swift',
    rule: 'bordered',
    reason: "the gallery's System page draws the system's bordered buttons beside the kit's, for the proof to compare",
  },
  {
    path: 'Sources/Design/LookGallery.swift',
    rule: 'colour',
    reason: "the gallery's System page writes the app's accent colour by name, to show what the neutral accent does",
  },
  {
    path: 'Sources/Design/Bones.swift',
    rule: 'redacted',
    reason: "the bones' own placeholder for text outside a text step: the one place a sample is redacted",
  },
  {
    path: 'Activity/CaptureControls.swift',
    rule: 'symbol',
    reason: "Control Center draws its controls with SF Symbols alone (the standard's rule 8)",
  },
  {
    path: 'Sources/Push/ActivityGallery.swift',
    rule: 'glass',
    reason: "the DEBUG gallery stands in for the lock screen, whose Live Activity sits on the system's own material (the standard's rule 11)",
  },
]
