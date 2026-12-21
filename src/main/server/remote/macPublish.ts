import { execFile, execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { ServerPush } from '@shared/contract'
import {
  alreadyRunning,
  noSigningIdentity,
  PUBLISH_DEADLINE_MS,
  PUBLISH_OFFER,
  PublishCallerSchema,
  PublishStartParamsSchema,
  PublishStopParamsSchema,
  isPublishPeerMethod,
  type PublishCallParams,
  type PublishPeerMethod,
  type PublishRun,
  type PublishStartArgs
} from '@shared/contract-publish'
import { PhaseTracker, formatDuration } from '@shared/releasePhases'
import type { Publisher } from '../hostJobs'
import { servePeerCall, type LinkRequest } from './peerCalls'

export interface MacPublishDeps {
  environmentId: string
  environments: () => { id: string; name: string }[]
  link: (id: string) => LinkRequest | null
  hostName: () => string
  publisher: Publisher
  git?: (args: string[], cwd: string) => Promise<string>
  /** Whether this Mac can sign, asked now (`canSignLater`); a test's answer */
  canSign?: () => Promise<boolean | undefined> | boolean | undefined
  /** This Mac just refused a publish for want of a signing identity (`SigningWatch.said`) */
  cannotSign?: () => void
  log?: (line: string) => void
}

/** The Mac half of the publish offer; the box has already cut and pushed the release. */
export class MacPublish {
  private active = false
  /** the version the job holding the slot publishes */
  private activeVersion: string | null = null
  private connection = -1

  constructor(private readonly deps: MacPublishDeps) {}

  onPeerPush(envId: string, push: ServerPush): boolean {
    if (push.push !== 'peer.call' || !isPublishPeerMethod(push.method)) return false
    const request = this.deps.link(envId)
    if (!request) return true
    void servePeerCall(
      push,
      envId,
      (method, params, ctx) =>
        this.handle(method as PublishPeerMethod, params as PublishCallParams, ctx),
      request,
      this.deps.log
    )
    return true
  }

  async handle(
    method: PublishPeerMethod,
    params: PublishCallParams,
    ctx: { from: string; deadlineAt: number; progress?: (chunk: string) => void }
  ): Promise<PublishRun | { stopped: true }> {
    if (!this.deps.environments().some((env) => env.id === ctx.from))
      throw new Error('this Mac does not know that host')
    const caller = PublishCallerSchema.parse(params?.caller)
    if (caller.environmentId !== ctx.from)
      throw new Error('the call names another host as its caller')
    const publisher = this.deps.publisher
    if (method === 'publish.stop') {
      PublishStopParamsSchema.parse(params)
      publisher.stop()
      return { stopped: true }
    }
    const { args } = PublishStartParamsSchema.parse(params)
    return this.run(args, ctx)
  }

  /** The job itself, for a peer's call or this Mac's own batch (LocalPublish): ask the Keychain
   *  for a signing identity, fetch the branch by its exact ref into the release checkout's
   *  repository, hold the release's commit to that branch and to the version asked for, then
   *  publish from a clean tree of that commit (Publisher.publish, `at`) with every line to
   *  `progress`, and answer when the Publisher's log says done. The checkout's own branch and
   *  files are never moved and decide nothing: it may be behind, and hold files that are his. */
  async run(
    args: PublishStartArgs,
    ctx: { deadlineAt: number; progress?: (chunk: string) => void }
  ): Promise<PublishRun> {
    const publisher = this.deps.publisher
    // Hold this slot through the fetch, so a second peer cannot start beneath a job.
    if (this.active || publisher.log.status.phase === 'running')
      throw new Error(alreadyRunning(this.active ? this.activeVersion : publisher.log.status.target))
    this.active = true
    this.activeVersion = args.version
    try {
      const cwd = publisher.checkout()
      if (!hasReleaseCheckout(cwd))
        throw new Error(`On ${this.deps.hostName()}, ${cwd} is not a checkout of temp-code.`)
      // Asked now, of the Keychain, without holding the process: what this Mac said when it linked may be old.
      if ((await (this.deps.canSign ?? canSignLater)()) === false) {
        // The box strikes this Mac from the choice on that answer: the watch takes it as said, so the next look
        // that finds an identity registers again (a read that failed only this once does not keep the Mac out).
        this.deps.cannotSign?.()
        throw new Error(noSigningIdentity(this.deps.hostName()))
      }
      if (!isBranchName(args.branch)) throw new Error(`"${args.branch}" is not a branch name`)
      const git = (argv: string[]): Promise<string> =>
        this.deps.git ? this.deps.git(argv, cwd) : publisher.git(argv, cwd)
      const tip = `refs/remotes/origin/${args.branch}`
      await git(['fetch', '-q', '--no-tags', 'origin', `+refs/heads/${args.branch}:${tip}`])
      const onBranch = await git(['merge-base', '--is-ancestor', args.sha, tip]).then(
        () => true,
        () => false
      )
      if (!onBranch)
        throw new Error(`the release's commit ${args.sha.slice(0, 7)} is not on origin's ${args.branch}, as this Mac fetched it`)
      const version: unknown = (
        JSON.parse(await git(['show', `${args.sha}:package.json`])) as { version?: unknown }
      ).version
      if (version !== args.version)
        throw new Error(`the release's commit ${args.sha.slice(0, 7)} is at ${String(version)}, not ${args.version}`)

      if (Date.now() >= ctx.deadlineAt) throw new Error('the publish deadline passed')

      let off = (): void => {}
      let timer: NodeJS.Timeout | undefined
      try {
        return await new Promise<PublishRun>((resolve, reject) => {
          const finish = (): void => {
            const { status, text } = publisher.log.snapshot()
            if (status.phase !== 'done') return
            const lines = text.split(/\r?\n/).map((line) => line.trim())
            const last = lines
              .filter(
                (line) => line && !/^== (?:release |exited |stopped \(|stop requested$)/.test(line)
              )
              .at(-1)
              ?.replace(/^ERROR: /, '')
            const phases = new PhaseTracker()
            for (const line of lines) phases.feed(line)
            const took = phases.totalMs !== null ? ` in ${formatDuration(phases.totalMs)}` : ''
            resolve({
              ok: status.exit === 0,
              exit: status.exit,
              version: phases.version ?? args.version,
              text:
                status.exit === 0
                  ? `Published ${phases.version ?? args.version}${took}`
                  : last || `Publish exited ${status.exit ?? 'without a status'}`
            })
          }
          off = publisher.log.subscribe(this.connection--, (push) => {
            if (push.append) ctx.progress?.(push.append)
            if (push.status.phase === 'done') finish()
          })
          timer = setTimeout(
            () => reject(new Error('the publish deadline passed')),
            Math.max(0, ctx.deadlineAt - Date.now())
          )
          timer.unref()
          void Promise.resolve()
            .then(() => publisher.publish(args.notes, { train: false, at: { sha: args.sha, version: args.version } }))
            .then(finish, reject)
        })
      } finally {
        off()
        clearTimeout(timer)
      }
    } finally {
      this.active = false
      this.activeVersion = null
    }
  }
}

export const hasReleaseCheckout = (cwd: string): boolean => existsSync(join(cwd, '.git'))

/** A branch name as a refspec may carry it: no option, no second ref, no path out of refs/heads. */
export const isBranchName = (name: string): boolean =>
  /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/.test(name) && !name.includes('..') && !name.includes('//') && !name.endsWith('/') && !name.endsWith('.lock')

/** `security find-identity -v -p codesigning`'s list names a Developer ID Application identity. */
export const hasSigningIdentity = (listed: string): boolean => /"Developer ID Application: [^"]+"/.test(listed)

/** How long one answer of the Keychain is repeated: a link that opens to three hosts at once asks once. */
export const SIGNING_ANSWER_MS = 10_000

type RunSecurity = (cmd: string, args: string[]) => string
const runSecurity: RunSecurity = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', timeout: 5_000, stdio: ['ignore', 'pipe', 'ignore'] })

let answered: { at: number; can: boolean } | null = null
/**
 * Whether this Mac can sign a release: what `security find-identity -v -p codesigning` lists now, as
 * release-publish.sh looks for it (identities by name; no key is read). Never asked once and kept for the life of
 * the process: a certificate is added or expires without the app restarting. Three askers:
 *   - `SigningWatch` asks every few minutes through `canSignLater`, which holds nothing up, and its latest answer is
 *     what peer.register says, so the box never asks a Mac that cannot sign (remote/macChoice.ts `canPublish`);
 *   - `MacPublish.run` asks through `canSignLater` before each publish starts here;
 *   - this, the same question in line, answers a registration made before the watch's first answer (one answer is
 *     repeated for `SIGNING_ANSWER_MS`).
 * A question that fails is `false`, not a guess: a Mac whose identities cannot be listed is not known to sign.
 * Undefined off a Mac only.
 */
export function canSign(platform: NodeJS.Platform = process.platform, run: RunSecurity = runSecurity, now: number = Date.now()): boolean | undefined {
  if (platform !== 'darwin') return undefined
  if (answered && now - answered.at < SIGNING_ANSWER_MS && now >= answered.at) return answered.can
  let can = false
  try {
    can = hasSigningIdentity(run('security', ['find-identity', '-v', '-p', 'codesigning']))
  } catch {
    can = false
  }
  answered = { at: now, can }
  return can
}

/** The kept answer dropped: the next `canSign` asks the Keychain. */
export const forgetSigningAnswer = (): void => void (answered = null)

/**
 * The same question without holding the process: what the watch asks, every few minutes, of a tool that may be slow
 * (a Keychain being unlocked). Its answer is kept as `canSign`'s is, so the registration that follows a change asks
 * nothing twice.
 */
export function canSignLater(platform: NodeJS.Platform = process.platform): Promise<boolean | undefined> {
  if (platform !== 'darwin') return Promise.resolve(undefined)
  return new Promise((resolve) => {
    execFile('security', ['find-identity', '-v', '-p', 'codesigning'], { encoding: 'utf8', timeout: 5_000 }, (err, stdout) => {
      const can = !err && hasSigningIdentity(String(stdout))
      answered = { at: Date.now(), can }
      resolve(can)
    })
  })
}

/** How often a running Mac asks its Keychain again. */
export const SIGNING_WATCH_MS = 5 * 60_000

/**
 * The Mac's signing answer, watched: asked every `SIGNING_WATCH_MS`, and when it differs from the last one `changed`
 * runs (index.ts registers again on every link, so the box's choice follows the Keychain within minutes rather
 * than at the next relink). Off a Mac it never starts.
 */
export class SigningWatch {
  private timer: NodeJS.Timeout | null = null
  private last: boolean | undefined
  private asking = false

  constructor(private readonly deps: { ask?: () => Promise<boolean | undefined> | boolean | undefined; changed: (can: boolean) => void; everyMs?: number }) {}

  /** One look: the first answer is only kept; a later one that differs is said. */
  private async look(first: boolean): Promise<void> {
    if (this.asking) return
    this.asking = true
    try {
      const now = await (this.deps.ask ?? canSignLater)()
      if (now === undefined) return this.stop()
      if (!first && now !== this.last && this.timer) this.deps.changed(now)
      this.last = now
    } catch {
      // not known this time: asked again at the next turn
    } finally {
      this.asking = false
    }
  }

  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => void this.look(false), this.deps.everyMs ?? SIGNING_WATCH_MS)
    this.timer.unref?.()
    void this.look(true)
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  /** The latest answer; undefined before the first one, and off a Mac. */
  known(): boolean | undefined {
    return this.last
  }

  /** An answer given outside the watch's own looks (a publish refused for want of an identity): the next look is
   *  compared with it, so a Mac the box struck from the choice registers again once its Keychain lists one. */
  said(can: boolean): void {
    if (this.timer) this.last = can
  }
}

/** A Windows host never offers to publish (docs/agents/windows-host.md); the Mac, and a Linux instance standing in for it in a proof, do. */
export const macPublishOffers = (platform: NodeJS.Platform = process.platform): string[] =>
  platform === 'win32' ? [] : [PUBLISH_OFFER]

/**
 * The Mac's own batch publishing on the Mac (batch.ts `publish` dep when
 * the master thread lives here): the same job as a peer's call, no link.
 * The box's half, PeerPublish, has the same shape.
 */
export class LocalPublish {
  constructor(private readonly mac: Pick<MacPublish, 'run'>, private readonly deps: { stop: () => void; deadlineMs?: number }) {}

  resolveMac(): string {
    return 'this Mac'
  }

  start(
    _sessionId: string,
    args: PublishStartArgs,
    onLine: (line: string) => void
  ): { done: Promise<PublishRun>; stop: () => Promise<void> } {
    let partial = ''
    const done = this.mac
      .run(args, {
        deadlineAt: Date.now() + (this.deps.deadlineMs ?? PUBLISH_DEADLINE_MS),
        progress: (chunk) => {
          const lines = (partial + chunk).split('\n')
          partial = lines.pop() ?? ''
          for (const line of lines) onLine(line.replace(/\r$/, ''))
        }
      })
      .finally(() => {
        if (partial) onLine(partial.replace(/\r$/, ''))
      })
    return {
      done,
      stop: async () => this.deps.stop()
    }
  }
}
