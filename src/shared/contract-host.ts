import { z } from 'zod'

// Deploy and publish from the app (docs/box.md "Updating" → "Deploy from the
// app"; CLAUDE.md "Releases"). Two jobs, one per host kind, each pressed by
// the user in Settings → Hosts and streamed back as a log:
//
//  - `deploy` on the box: `host.deploy {ref}` drops the ref into the
//    root-owned trigger directory (`/run/temp-code/deploy/request`), where
//    temp-code-deploy.path starts box-update as root; the app only writes
//    the request and reads the log and exit files. Admin: the Mac calls it
//    over the box's link.
//  - `publish` on the Mac: `host.publish {notes}` runs the local train
//    (`bun scripts/release.ts --notes-file <tmp>`) and `bun run release:publish` in the
//    checkout the `release.checkout` setting names. Local only: it signs and
//    uploads from this machine's Keychain, and no key ever reaches it.
//
// `host.log {job}` answers the whole log so far and subscribes the calling
// socket to `host-log` pushes until it closes; after the box restarts into
// the new build (dropping the link), the renderer calls it again and gets
// the log from the start.

/** Log tail in UTF-16 code units, shared by the host and renderer. */
export const HOST_LOG_CAP = 512 * 1024

export const HOST_JOBS = ['deploy', 'publish'] as const
export type HostJob = (typeof HOST_JOBS)[number]
export const HostJobSchema = z.enum(HOST_JOBS)

/** What the trigger accepts: master or a published tag. The runner on the box checks the same. */
export const DEPLOY_REF = /^(master|v1\.0\.\d+)$/
/** A deploy of master bound to one commit (a batch's: the one its release pushed), `master@<sha>`: a host older than
 *  it refuses the ref before anything is built, and one that knows it builds that commit or nothing. */
export const DEPLOY_BOUND_REF = /^master@([0-9a-f]{40})$/
/** How he brings the box's installed deploy helpers (runner, box-update and its library) up to the repo's, as root,
 *  once: stages 85 and 87. A deploy never installs them. */
export const DEPLOY_HELPERS_HINT = 'bash scripts/box/apply.sh --from 85 --through 87'
export const DeployRefSchema = z.string().refine((r) => DEPLOY_REF.test(r) || DEPLOY_BOUND_REF.test(r), 'master or a v1.0.N tag only')

/** Where a job is: nothing yet since boot, the request dropped and not yet
 *  picked up, running, or finished with its exit status. */
export type HostJobPhase = 'idle' | 'pending' | 'running' | 'done'

export interface HostJobStatus {
  job: HostJob
  phase: HostJobPhase
  /** The ref (deploy) or the version (publish) the run is for. */
  target: string | null
  startedAt: number | null
  finishedAt: number | null
  /** The exit status once done; 0 is success. */
  exit: number | null
  /** The deploy job cannot be stopped once the trigger has it; the publish job can. */
  stoppable: boolean
  /** The deploy's own id, given with its request: a follower closes only on its own. Null for a run this host cannot
   *  name (none it requested); absent from a host older than 2026-12-07, whose followers match any. */
  id?: string | null
  /** Deploy: the commit box-update said it built ("SOURCE: … at <sha>"), kept as a fact of the run from the whole log
   *  on disk (never a bounded tail), so a follower after a restart or a long build still reads it. */
  built?: string
}

/** → `host.deployStatus`: the box's side of the button. */
export interface DeployStatus extends HostJobStatus {
  job: 'deploy'
  /** The trigger directory exists and this process can write a request there. */
  installed: boolean
  /** What to run once when it is not: the install line the refusal names too. */
  installHint: string
  /** The version this host runs now (its package.json). */
  version: string
  /** Once done: the log's last line, which a follower that missed the stream (a restart, a dropped link) still reads. */
  last?: string
  /** The answer to a deploy asked bound to a commit (`master@<sha>`) that this box could not bind: which part of it is
   *  older than the commit check. It deploys the branch as it is when fetched, and the asker checks what went live. */
  unbound?: string
}

/** → `host.publishStatus`: the Mac's side of the button. */
export interface PublishStatus extends HostJobStatus {
  job: 'publish'
  /** The `release.checkout` setting, expanded. */
  checkout: string
  /** The checkout is a git repository the status could be read from; the other fields are null when not. */
  readable: boolean
  branch: string | null
  dirty: boolean
  /** package.json's 1.0.N at HEAD. */
  version: string | null
  /** package.json's 1.0.N at origin/master (what the box deploys), else HEAD's. */
  masterVersion: string | null
  /** The newest v1.0.* tag in the checkout: the last version published. */
  publishedVersion: string | null
  /** Commit subjects since that tag, newest first, each cut to its first clause. */
  commits: string[]
  /** The one-line notes the field is prefilled with. */
  notes: string
  /** Why a publish would be refused right now, or null. */
  refusal: string | null
}

export type HostLogPush = {
  push: 'host-log'
  job: HostJob
  /** Text to append; absent on a status-only push. */
  append?: string
  /** The log started over (a new run): drop what was shown before appending. */
  reset?: boolean
  status: HostJobStatus
}

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
const request = <M extends string, P extends z.ZodType>(method: M, params: P) =>
  z.object({ id: z.string(), method: z.literal(method), params })

export const HostRequestSchemas = [
  /** → DeployStatus. Admin: the box's, read over its link. */
  request('host.deployStatus', z.object({}).optional()),
  /** → DeployStatus once the request is dropped. Refuses a run in progress or a missing trigger. */
  request(
    'host.deploy',
    z.object({
      ref: DeployRefSchema,
      /** the deploy's own id (HostJobStatus.id); the host makes one when absent */
      id: z.string().min(1).max(64).optional(),
      /** restart without the drain (his skip for an urgent deploy): running turns are cut, as before the drain */
      now: z.boolean().optional()
    })
  ),
  /** → PublishStatus. Local only. */
  request('host.publishStatus', z.object({}).optional()),
  /** → PublishStatus once the scripts are running. Refuses a dirty tree, a branch other than master, a published version, or a run in progress. */
  request('host.publish', z.object({ notes: z.string().min(1).max(2000) })),
  /** → PublishStatus; kills the running scripts (the whole process group). */
  request('host.publishStop', z.object({}).optional()),
  /** → PublishStatus; sets `release.checkout` (empty puts back the default). */
  request('host.releaseCheckout.set', z.object({ checkout: z.string().max(1024) })),
  /** → { text, status }: the log so far, and this socket hears `host-log` for the job from now on. */
  request('host.log', z.object({ job: HostJobSchema }))
] as const
