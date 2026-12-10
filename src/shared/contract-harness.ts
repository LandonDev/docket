import { z } from 'zod'

// Harness config sync (docs/box.md "Harness config: newest file wins, through the box"):
// the giver and each of his own computers send the user's Claude Code, Codex and
// Muse config (commands, agents, hooks, settings, plugins, two keys of ~/.claude.json)
// to the box over the peer link, and take from it what another computer wrote.
// `harness.manifest`, `.file`, `.commit`, `.pull` and `.pull.file` are what one
// host's main process asks of another; `harness.status`, `.sync`, `.take` and
// `.settings.set` are the Settings → Sync page's. All admin. relPaths are
// relative to HOME and checked against the sync set at each end; none names a
// host path. A key of ~/.claude.json travels as `.claude.json#<key>`.

/** Raw bytes per `harness.file` frame. Frames are JSON over the socket (HTTP bodies stop at 1 MB). */
export const HARNESS_CHUNK_BYTES = 2 * 1024 * 1024
/** base64 of the largest chunk, with room. */
const MAX_CHUNK_B64 = Math.ceil((4 * 1024 * 1024) / 3) * 4 + 16

export const HarnessEntrySchema = z.object({
  relPath: z.string().min(1).max(1024),
  size: z.number().int().min(0),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  mode: z.number().int().min(0).max(0o7777),
  mtime: z.number(),
  /** The box's hash of this file the sender was last in step with (taken from the box, or sent and taken there). */
  base: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  /** The file is as it was when the sender was last in step with `base`: nothing new of its own. */
  same: z.boolean().optional()
})
export type HarnessEntry = z.infer<typeof HarnessEntrySchema>

/** The two keys of ~/.claude.json that cross; the schema drops any other. Absent: leave the receiver's alone this round. */
export const HarnessClaudeJsonSchema = z.object({
  enabledPlugins: z.unknown().optional(),
  mcpServers: z.unknown().optional()
})
export type HarnessClaudeJson = z.infer<typeof HarnessClaudeJsonSchema>

export const HarnessManifestParamsSchema = z.object({
  /** The sender's environment id. */
  from: z.string().min(1),
  /** The sender's home directory: what the receiver's path translation maps from. */
  home: z.string().min(1).max(1024),
  generation: z.string().min(1).max(100),
  entries: z.array(HarnessEntrySchema).max(50_000),
  claudeJson: HarnessClaudeJsonSchema.optional(),
  /** The sender's work root: with its home, what a far computer's translation maps from (remote/peerHomes.ts). */
  workRoot: z.string().min(1).max(1024).optional(),
  /** Per key of `claudeJson` (and a key it dropped), the base it was in step with and whether it is unchanged since. */
  claudeMeta: z.record(z.string(), z.object({ base: z.string().regex(/^[0-9a-f]{64}$/).optional(), same: z.boolean().optional() })).optional(),
  /** When ~/.claude.json last changed on the sender: a key's time when two computers changed it. */
  claudeAt: z.number().optional(),
  /** Files (and `.claude.json#<key>`s) the sender took or sent and has since deleted, each with the base it deleted. */
  gone: z.array(z.object({ relPath: z.string().min(1).max(1024), base: z.string().regex(/^[0-9a-f]{64}$/) })).max(50_000).optional()
})
export type HarnessManifestParams = z.infer<typeof HarnessManifestParamsSchema>

export const HarnessFileParamsSchema = z.object({
  generation: z.string().min(1).max(100),
  relPath: z.string().min(1).max(1024),
  chunkIndex: z.number().int().min(0),
  chunks: z.number().int().min(1).max(64),
  dataBase64: z.string().max(MAX_CHUNK_B64)
})
export type HarnessFileParams = z.infer<typeof HarnessFileParamsSchema>

/** → what the receiver needs sent, and what it will delete on commit. */
export interface HarnessManifestAnswer {
  need: string[]
  remove: string[]
  /** Entries the receiver refused (outside the set, a secret, a bad path); they never land. */
  refused: number
  /** Entries the box holds newer from another computer: the sender takes those on its pull. Absent from an older box. */
  behind?: string[]
}

/** One row of the box's ledger, as a pull reads it: who wrote the file last, when, and from which home. */
export interface HarnessPullRow {
  relPath: string
  /** The writer's hash of the bytes (the box keeps them as sent); for a deletion, the version deleted. */
  src: string
  size: number
  mode: number
  /** The writer's time of the file; a deletion's is when the box heard it. */
  at: number
  /** The computer that wrote it, and its name for words. */
  from: string
  fromName: string
  /** The writer's home and work root then: what the taker's translation maps from. */
  home: string
  workRoot?: string
  deleted?: boolean
  /** A key of ~/.claude.json (`.claude.json#<key>`): its value as sent. */
  value?: unknown
}

export interface HarnessPullAnswer {
  /** The box's ledger: a new epoch means read it whole again. */
  epoch: string
  seq: number
  rows: HarnessPullRow[]
}

/** The box tells each other computer that sends harness config that a file changed: it pulls. */
export interface HarnessNudgePush {
  push: 'harness.nudge'
  from: string
}

export interface HarnessCommitAnswer {
  /** Files in the manifest that landed or were already current. */
  files: number
  written: number
  deleted: number
  /** Whether the receiver's ~/.claude.json changed. */
  claudeJson: boolean
}

/** One saved environment, as the pane shows it. */
export interface HarnessEnvironmentStatus {
  id: string
  name: string
  connected: boolean
  running: boolean
  /** Files in the last manifest the host committed, null before the first. */
  files: number | null
  /** Those files per set label (harnessSet.ts), every label present; null before the first sync or from an older sender. */
  sets: Record<string, number> | null
  syncedAt: number | null
  lastAttemptAt: number | null
  error: string | null
  /** On the giver: files another computer wrote, waiting for his press (Take), and who wrote them; absent from an older host. */
  held?: { files: number; from: string[] }
}

export interface HarnessSyncStatus {
  enabled: boolean
  /** Files the sender left out (over the size budget, a symlink out of reach). */
  skipped: number
  environments: HarnessEnvironmentStatus[]
  /** The map in force (the setting, else the shipped history-map.json), Mac
   *  path → box path: the renderer pairs the same project across hosts with
   *  it and opens a box file's Mac copy through it (lib/openInEditor.ts). */
  pathMap: { roots: Record<string, string>; prefixes: Record<string, string> }
}

const request = <M extends string, P extends z.ZodType>(method: M, params: P) =>
  z.object({ id: z.string(), method: z.literal(method), params })

export const HarnessRequestSchemas = [
  request('harness.manifest', HarnessManifestParamsSchema),
  request('harness.file', HarnessFileParamsSchema),
  request('harness.commit', z.object({ generation: z.string().min(1).max(100) })),
  /** → HarnessPullAnswer: the box's rows changed since `since` (all of them under another epoch). */
  request(
    'harness.pull',
    z.object({ from: z.string().min(1), epoch: z.string().max(100).optional(), since: z.number().int().min(0) })
  ),
  /** → {chunks, dataBase64}: one chunk of a file the box keeps as sent, by its hash. */
  request('harness.pull.file', z.object({ src: z.string().regex(/^[0-9a-f]{64}$/), chunkIndex: z.number().int().min(0) })),
  /** → HarnessSyncStatus once the files held for his press on the giver landed (one host, or every one). */
  request('harness.take', z.object({ environmentId: z.string().optional() }).optional()),
  /** → HarnessSyncStatus. */
  request('harness.status', z.object({}).optional()),
  /** → HarnessSyncStatus once the sync (one host, or every one) finished. */
  request('harness.sync', z.object({ environmentId: z.string().optional() }).optional()),
  /** → HarnessSyncStatus. `pathMap` null puts back the shipped map. */
  request(
    'harness.settings.set',
    z.object({
      enabled: z.boolean().optional(),
      pathMap: z.object({ roots: z.record(z.string(), z.string()).optional(), prefixes: z.record(z.string(), z.string()).optional() }).nullable().optional()
    })
  )
] as const
