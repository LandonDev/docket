/**
 * The `out/` a release was built with, taken from the release itself (docs/agents/windows-build.md "The release").
 * Every publish packs its Mac app's `out/` as `temp-code-out-1.0.N.tar.gz` with a `.sha256` beside it
 * (scripts/release-pack-out.sh) and uploads both to its draft while the app is still being signed: plain JavaScript,
 * from the release's own commit. The box makes the Windows files from it, as the Mac's own pass does from the same
 * folder, so the app is built once a release.
 *
 * Not the code-only update's pack (scripts/lib/codePack.ts), though that one lies on the box already: it is built
 * from the commit BEFORE the bump, and the app compiles release.json and package.json's version in, so an app made
 * from it would give the last release's number.
 *
 * Taken only when it is whole and this commit's: the sha256 GitHub holds and the one uploaded beside it are the
 * file's, its manifest names the version, the commit and this tree's bun.lock, and it holds plain files alone.
 */
import { createHash } from 'node:crypto'
import { cpSync, createWriteStream, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { execFileSync } from 'node:child_process'
import { Github, sha256Of, UploadError, type Asset, type UploadDeps } from './releaseUpload'

export const outAsset = (version: string): string => `temp-code-out-${version}.tar.gz`
const REQUIRED = ['main/index.js', 'main/boot.js', 'main/gateway.js', 'preload/index.js', 'renderer/index.html', 'hosted'] as const

export interface OutAsk {
  repo: string
  /** v1.0.N, published or still a draft */
  tag: string
  /** the release's commit */
  sha: string
  /** the tree at that commit: its `out/` is replaced */
  root: string
  /** how long a draft that does not hold the files yet, or is not there yet, is looked at again */
  waitMs: number
  everyMs?: number
}

/** The release's `out/` laid into `root`. Throws an UploadError that says why, and then `root` is as it was. */
export async function bringOut(ask: OutAsk, deps: UploadDeps = {}): Promise<void> {
  const gh = new Github(ask.repo, deps)
  const name = outAsset(ask.tag.replace(/^v/, ''))
  const until = Date.now() + ask.waitMs
  let found: { tar: Asset; sum: Asset } | null = null
  while (!(found = await look(gh, ask.tag, name))) {
    if (Date.now() >= until) throw new UploadError(`${ask.tag} holds no ${name}${ask.waitMs ? ` after ${Math.round(ask.waitMs / 60_000)} min` : ''}`)
    await (deps.sleep ?? ((ms) => new Promise<void>((done) => setTimeout(done, ms))))(ask.everyMs ?? 10_000)
  }
  const dir = mkdtempSync(join(tmpdir(), 'tc-release-out-'))
  try {
    const file = join(dir, name)
    await save(gh, found.sum, `${file}.sha256`)
    await save(gh, found.tar, file)
    const sha256 = await sha256Of(file)
    const said = /^([0-9a-f]{64})\s/.exec(readFileSync(`${file}.sha256`, 'utf8'))?.[1]
    if (said !== sha256) throw new UploadError(`${name} is sha256 ${sha256.slice(0, 12)}, not ${said?.slice(0, 12) ?? 'what its .sha256 file names'}`)
    if (found.tar.digest && found.tar.digest.toLowerCase() !== `sha256:${sha256}`) throw new UploadError(`${name} is not the file GitHub holds`)
    const into = join(dir, 'x')
    mkdirSync(into)
    try {
      execFileSync('tar', ['-xzf', file, '-C', into, './out', './build-manifest.json'], { stdio: 'ignore' })
    } catch {
      throw new UploadError(`${name} does not unpack to an out/ and a build-manifest.json`)
    }
    const wrong = outProblem(into, ask)
    if (wrong) throw new UploadError(`${name}: ${wrong}`)
    rmSync(join(ask.root, 'out'), { recursive: true, force: true })
    cpSync(join(into, 'out'), join(ask.root, 'out'), { recursive: true })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** Both files, once both are up. Null while they may still come; a published release without them never gets them. */
async function look(gh: Github, tag: string, name: string): Promise<{ tar: Asset; sum: Asset } | null> {
  for (const release of await gh.named(tag)) {
    const assets = (await gh.assets(release)).filter((a) => a.state !== 'starter')
    const tar = assets.find((a) => a.name === name)
    const sum = assets.find((a) => a.name === `${name}.sha256`)
    if (tar && sum) return { tar, sum }
    if (!release.draft) throw new UploadError(`${tag} is published without its ${name}`)
  }
  return null
}

async function save(gh: Github, asset: Asset, file: string): Promise<void> {
  for (let n = 1; ; n++) {
    try {
      await pipeline(Readable.fromWeb((await gh.bytes(asset)) as never), createWriteStream(file))
      if (lstatSync(file).size !== asset.size) throw new Error(`${lstatSync(file).size} bytes of ${asset.size}`)
      return
    } catch (err) {
      if (n >= 3) throw new UploadError(`${asset.name} could not be downloaded: ${err instanceof Error ? err.message : String(err)}`)
      await gh.wait(n)
    }
  }
}

/** Why what lies in `dir` is not this commit's `out/`, or null. */
export function outProblem(dir: string, ask: Pick<OutAsk, 'tag' | 'sha' | 'root'>): string | null {
  let manifest: { version?: unknown; sha?: unknown; lockfile?: { sha256?: unknown } }
  try {
    manifest = JSON.parse(readFileSync(join(dir, 'build-manifest.json'), 'utf8')) as typeof manifest
  } catch {
    return 'its manifest cannot be read'
  }
  if (`v${String(manifest.version)}` !== ask.tag) return `it is ${String(manifest.version)}, not ${ask.tag.slice(1)}`
  if (manifest.sha !== ask.sha) return `it was built from ${String(manifest.sha).slice(0, 10)}, not ${ask.sha.slice(0, 10)}`
  if (manifest.lockfile?.sha256 !== createHash('sha256').update(readFileSync(join(ask.root, 'bun.lock'))).digest('hex')) return 'it was built on another bun.lock'
  for (const path of REQUIRED) if (!existsSync(join(dir, 'out', path))) return `it holds no out/${path}`
  const odd = (at: string): string | null => {
    for (const entry of readdirSync(join(dir, at), { withFileTypes: true })) {
      const path = `${at}/${entry.name}`
      if (entry.isDirectory()) {
        const under = odd(path)
        if (under) return under
      } else if (!entry.isFile()) return path
    }
    return null
  }
  const link = odd('out')
  return link ? `${link} is not a plain file` : null
}
