import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { ServerPush } from '@shared/contract'
import {
  alreadyRunning,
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

  /** The job itself, for a peer's call or this Mac's own batch (LocalPublish): pull the
   *  branch in the release checkout, check the commit and the version, run release:publish
   *  with every line to `progress`, and answer when the Publisher's log says done. */
  async run(
    args: PublishStartArgs,
    ctx: { deadlineAt: number; progress?: (chunk: string) => void }
  ): Promise<PublishRun> {
    const publisher = this.deps.publisher
    // Hold this slot through the pull, so a second peer cannot move the checkout beneath a job.
    if (this.active || publisher.log.status.phase === 'running')
      throw new Error(alreadyRunning(this.active ? this.activeVersion : publisher.log.status.target))
    this.active = true
    this.activeVersion = args.version
    try {
      const cwd = publisher.checkout()
      if (!hasReleaseCheckout(cwd))
        throw new Error(`On ${this.deps.hostName()}, ${cwd} is not a checkout of temp-code.`)
      const git = (argv: string[]): Promise<string> =>
        this.deps.git ? this.deps.git(argv, cwd) : publisher.git(argv, cwd)
      await git(['fetch', 'origin'])
      await git(['pull', '--ff-only', 'origin', args.branch])
      const head = (await git(['rev-parse', 'HEAD'])).trim()
      if (head.toLowerCase() !== args.sha.toLowerCase())
        throw new Error(
          `the Mac's checkout is at ${head.slice(0, 7)} after the pull, not ${args.sha.slice(0, 7)}`
        )
      const version: unknown = (
        JSON.parse(await git(['show', 'HEAD:package.json'])) as { version?: unknown }
      ).version
      if (version !== args.version)
        throw new Error(`the Mac's checkout is at ${String(version)}, not ${args.version}`)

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
            .then(() => publisher.publish(args.notes, { train: false }))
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

/** `security find-identity -v -p codesigning`'s list names a Developer ID Application identity. */
export const hasSigningIdentity = (listed: string): boolean => /"Developer ID Application: [^"]+"/.test(listed)

let signing: boolean | undefined
/**
 * Whether this Mac can sign a release: a "Developer ID Application" identity is in its Keychain, as
 * release-publish.sh looks for one (`security find-identity -v -p codesigning`, which lists identities by name and
 * reads no key). Asked once per process and kept; said in peer.register so the box never asks a Mac that cannot sign
 * (remote/macChoice.ts `canPublish`). Undefined off a Mac, and when the question itself failed: not known.
 */
export function canSign(platform: NodeJS.Platform = process.platform, run: (cmd: string, args: string[]) => string = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', timeout: 5_000, stdio: ['ignore', 'pipe', 'ignore'] })): boolean | undefined {
  if (platform !== 'darwin') return undefined
  if (signing !== undefined) return signing
  try {
    signing = hasSigningIdentity(run('security', ['find-identity', '-v', '-p', 'codesigning']))
  } catch {
    return undefined
  }
  return signing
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
