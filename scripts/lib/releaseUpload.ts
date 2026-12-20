/**
 * Files onto a published GitHub release, one at a time (docs/agents/windows-build.md "The upload"). `gh release
 * upload` sends several files in one go and gives up on the first 408 or 503, which lost the Windows files of three
 * of four releases in December 2026. Here each file:
 *
 *   1. is hashed (sha256) and measured before it leaves;
 *   2. is skipped when the release already holds that name at that size and hash;
 *   3. goes up alone; a 408, a 429, a 5xx or a dropped connection is tried again after a wait that doubles
 *      (2 s, 4 s, 8 s … to a minute), six tries a file, any half-sent file of that name removed first;
 *   4. is read back: the size and the sha256 GitHub holds must be the file's, else it is removed and sent again.
 *
 * With `recentMs`, a file of another pass (not sent by this run) that went up less than that long ago is never
 * removed: that pass may still be uploading (the Mac's own Windows pass overlapping the box's), so the run stops.
 *
 * The feed file goes last, after every file it names is there and checked, so no install reads a feed whose
 * installer is missing. Any other answer (401, 403, 404, 422 that is not "already there") fails at once with
 * GitHub's own words: trying again would not change it.
 *
 * `api` is GitHub's by default; a proof points it at a stand-in on loopback (scripts/releaseUpload.test.ts).
 */
import { createHash } from 'node:crypto'
import { createReadStream, openAsBlob, statSync } from 'node:fs'
import { basename } from 'node:path'

export const GITHUB_API = 'https://api.github.com'
export const UPLOAD_TRIES = 6

export interface UploadDeps {
  api?: string
  /** the bearer token; a stand-in needs none */
  token?: string | null
  fetch?: typeof fetch
  sleep?: (ms: number) => Promise<void>
  log?: (line: string) => void
  /** tries a file (default UPLOAD_TRIES) */
  tries?: number
  /** the wait before try `n + 1`, in ms */
  backoffMs?: (n: number) => number
}

interface Asset {
  id: number
  name: string
  size: number
  state?: string
  /** "sha256:<hex>", on GitHub since 2025; absent on an older answer */
  digest?: string | null
  /** when the file was added to the release, ISO 8601 */
  created_at?: string
}

interface Release {
  id: number
  tag_name: string
  draft: boolean
  upload_url: string
  assets: Asset[]
}

export interface Uploaded {
  name: string
  size: number
  sha256: string
  /** how many times it was sent; 0 when the release already held it */
  tries: number
}

/** Why an upload stopped, in one line. */
export class UploadError extends Error {}

const backoff = (n: number): number => Math.min(60_000, 2_000 * 2 ** (n - 1))
/** Worth another try: the request timed out, was throttled, or the server failed. */
export const retriable = (status: number): boolean => status === 408 || status === 429 || status >= 500

export function sha256Of(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    createReadStream(file)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')))
  })
}

class Github {
  constructor(
    private readonly repo: string,
    private readonly deps: UploadDeps
  ) {}

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return {
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'release-upload',
      ...(this.deps.token ? { authorization: `Bearer ${this.deps.token}` } : {}),
      ...extra
    }
  }

  private get api(): string {
    return `${this.deps.api ?? GITHUB_API}/repos/${this.repo}`
  }

  /** One API call, a retriable answer tried again; the response, whatever its status otherwise. */
  async call(method: string, path: string, body?: unknown): Promise<Response> {
    const tries = this.deps.tries ?? UPLOAD_TRIES
    for (let n = 1; ; n++) {
      let res: Response | null = null
      let why = ''
      try {
        res = await (this.deps.fetch ?? fetch)(`${this.api}${path}`, {
          method,
          headers: this.headers(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          signal: AbortSignal.timeout(30_000)
        })
        if (!retriable(res.status)) return res
        why = `answered ${res.status}`
      } catch (err) {
        why = err instanceof Error ? err.message : String(err)
      }
      if (n >= tries) throw new UploadError(`GitHub ${method} ${path} ${why} ${tries} times`)
      await res?.arrayBuffer().catch(() => undefined)
      await this.wait(n)
    }
  }

  wait(n: number): Promise<void> {
    const ms = (this.deps.backoffMs ?? backoff)(n)
    return (this.deps.sleep ?? ((t) => new Promise<void>((done) => setTimeout(done, t))))(ms)
  }

  async json<T>(method: string, path: string, what: string, body?: unknown): Promise<T> {
    const res = await this.call(method, path, body)
    if (!res.ok) throw new UploadError(`${what}: GitHub answered ${res.status}${await said(res)}`)
    return (await res.json()) as T
  }

  /** The release a tag names; a draft has no public tag, and reads as not published. */
  async release(tag: string): Promise<Release> {
    const res = await this.call('GET', `/releases/tags/${encodeURIComponent(tag)}`)
    if (res.status === 404) throw new UploadError(`${tag} is not a published release`)
    if (!res.ok) throw new UploadError(`${tag} could not be read: GitHub answered ${res.status}${await said(res)}`)
    const release = (await res.json()) as Release
    if (release.draft) throw new UploadError(`${tag} is not a published release`)
    return release
  }

  assets(release: Release): Promise<Asset[]> {
    return this.json<Asset[]>('GET', `/releases/${release.id}/assets?per_page=100`, `the files of ${release.tag_name} could not be listed`)
  }

  async remove(asset: Asset): Promise<void> {
    const res = await this.call('DELETE', `/releases/assets/${asset.id}`)
    if (!res.ok && res.status !== 404) throw new UploadError(`${asset.name} could not be removed: GitHub answered ${res.status}${await said(res)}`)
  }

  /** The sha256 of what GitHub holds: its own digest, else the file read back and hashed. */
  async held(asset: Asset): Promise<string | null> {
    const digest = /^sha256:([0-9a-f]{64})$/i.exec(asset.digest ?? '')?.[1]
    if (digest) return digest.toLowerCase()
    try {
      const res = await (this.deps.fetch ?? fetch)(`${this.api}/releases/assets/${asset.id}`, {
        headers: this.headers({ accept: 'application/octet-stream' }),
        redirect: 'follow',
        signal: AbortSignal.timeout(20 * 60_000)
      })
      if (!res.ok || !res.body) return null
      const hash = createHash('sha256')
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) hash.update(chunk)
      return hash.digest('hex')
    } catch {
      return null
    }
  }

  /** One send of one file; the asset GitHub made, or the status it answered (0: the connection dropped). */
  async send(release: Release, name: string, file: string): Promise<Asset | { status: number; why: string }> {
    const url = `${release.upload_url.replace(/\{.*$/, '')}?name=${encodeURIComponent(name)}`
    try {
      const res = await (this.deps.fetch ?? fetch)(url, {
        method: 'POST',
        headers: this.headers({ 'content-type': 'application/octet-stream' }),
        body: await openAsBlob(file),
        signal: AbortSignal.timeout(30 * 60_000)
      })
      if (res.status === 201) return (await res.json()) as Asset
      return { status: res.status, why: `GitHub answered ${res.status}${await said(res)}` }
    } catch (err) {
      return { status: 0, why: err instanceof Error ? err.message : String(err) }
    }
  }

  async latest(): Promise<{ id: number; tag_name: string } | null> {
    const res = await this.call('GET', '/releases/latest').catch(() => null)
    return res?.ok ? ((await res.json()) as { id: number; tag_name: string }) : null
  }

  async makeLatest(id: number, tag: string): Promise<void> {
    await this.json('PATCH', `/releases/${id}`, `Latest could not be put back on ${tag}`, { make_latest: 'true' })
  }
}

/** GitHub's own words for a refusal, when it gave any: ": Validation Failed (already_exists)". */
async function said(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { message?: string; errors?: { code?: string }[] }
    const codes = (body.errors ?? []).map((e) => e.code).filter(Boolean)
    return body.message ? `: ${body.message}${codes.length ? ` (${codes.join(', ')})` : ''}` : ''
  } catch {
    return ''
  }
}

/** A published release, or why it is not one. */
export async function publishedRelease(repo: string, tag: string, deps: UploadDeps = {}): Promise<{ id: number }> {
  return new Github(repo, deps).release(tag)
}

/**
 * `files` onto the release `tag` names, in the order given, then `last` (the feed file), each alone and checked.
 * Throws an UploadError that names the file and what GitHub said.
 */
export async function uploadFiles(
  opts: {
    repo: string
    tag: string
    files: readonly string[]
    last?: readonly string[]
    /** Another pass's file (not sent by this run) added to the release less than this long ago is never removed:
     *  that pass may still be uploading, so this one stops. Unset, any file may be replaced. */
    recentMs?: number
  },
  deps: UploadDeps = {}
): Promise<Uploaded[]> {
  const gh = new Github(opts.repo, deps)
  const log = deps.log ?? (() => {})
  const tries = deps.tries ?? UPLOAD_TRIES
  const release = await gh.release(opts.tag)
  const done: Uploaded[] = []
  /** what this run sent: its own files, and the names it tried (a timed-out try leaves a part of that name) */
  const mine = new Set<number>()
  const tried = new Set<string>()
  const remove = async (asset: Asset): Promise<void> => {
    if (opts.recentMs !== undefined && !mine.has(asset.id) && !(asset.state === 'starter' && tried.has(asset.name))) {
      const at = Date.parse(asset.created_at ?? '')
      const ago = Number.isFinite(at) ? Date.now() - at : 0
      if (ago < opts.recentMs)
        throw new UploadError(`${asset.name} was added to the release ${Math.max(0, Math.round(ago / 1000))} s ago by another pass, which may still be uploading: stopped, and nothing of that pass removed`)
    }
    await gh.remove(asset)
  }
  // A feed file already on the release names files of another build: while one of them is replaced, that feed would
  // offer an installer whose checksum no longer matches. So it goes first, and up again last.
  const feedNames = new Set((opts.last ?? []).map((f) => basename(f)))
  const before = await gh.assets(release)
  const feedHeld = before.filter((a) => feedNames.has(a.name))
  if (feedHeld.length) {
    let replacing = false
    for (const file of opts.files) {
      const there = before.find((a) => a.name === basename(file))
      if (!there || there.size !== statSync(file).size || (await gh.held(there)) !== (await sha256Of(file))) {
        replacing = true
        break
      }
    }
    if (replacing)
      for (const asset of feedHeld) {
        await remove(asset)
        log(`${asset.name}: removed first, since a file it names is sent again; it goes up last`)
      }
  }
  for (const file of [...opts.files, ...(opts.last ?? [])]) {
    const name = basename(file)
    const size = statSync(file).size
    const sha256 = await sha256Of(file)
    for (let n = 1; ; n++) {
      // What the release holds under this name now: a whole copy is kept, anything else (a file half sent by a try
      // that timed out, an older build's) is removed, since GitHub refuses a second file of one name.
      const there = (await gh.assets(release)).find((a) => a.name === name)
      if (there && there.size === size && there.state !== 'starter' && (await gh.held(there)) === sha256) {
        log(`${name}: already there (${size} bytes, sha256 ${sha256.slice(0, 12)})`)
        done.push({ name, size, sha256, tries: n - 1 })
        break
      }
      if (there) await remove(there)
      tried.add(name)
      const sent = await gh.send(release, name, file)
      let why: string
      if ('id' in sent) {
        mine.add(sent.id)
        const held = sent.size === size ? await gh.held(sent) : null
        if (sent.size === size && held === sha256) {
          log(`${name}: uploaded and checked (${size} bytes, sha256 ${sha256.slice(0, 12)}${n > 1 ? `, try ${n}` : ''})`)
          done.push({ name, size, sha256, tries: n })
          break
        }
        why = sent.size !== size ? `GitHub holds ${sent.size} bytes of ${size}` : held ? `GitHub holds sha256 ${held.slice(0, 12)}, not ${sha256.slice(0, 12)}` : 'what GitHub holds could not be read back'
      } else {
        // "already_exists" is a try before this one that got through after all, or left a part: looked at again above.
        const again = sent.status === 0 || retriable(sent.status) || (sent.status === 422 && /already_exists/.test(sent.why))
        if (!again) throw new UploadError(`the upload of ${name} failed: ${sent.why}`)
        why = sent.status === 0 ? `the connection dropped (${sent.why})` : sent.why
      }
      if (n >= tries) throw new UploadError(`the upload of ${name} failed ${tries} times: ${why}`)
      log(`${name}: ${why}; trying again (try ${n + 1} of ${tries})`)
      await gh.wait(n)
    }
  }
  return done
}

/** The release GitHub calls Latest now, or null when it cannot be read. */
export async function latestRelease(repo: string, deps: UploadDeps = {}): Promise<{ id: number; tag_name: string } | null> {
  return new Github(repo, deps).latest()
}

/** Put Latest back on the release it was on: adding files must not move it (an older release took it on 2026-11-23). */
export async function keepLatest(repo: string, before: { id: number; tag_name: string } | null, deps: UploadDeps = {}): Promise<string | null> {
  if (!before) return null
  const after = await latestRelease(repo, deps)
  if (!after || after.tag_name === before.tag_name) return null
  await new Github(repo, deps).makeLatest(before.id, before.tag_name)
  return `Latest moved to ${after.tag_name}; put back on ${before.tag_name}`
}
