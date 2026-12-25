import { protocol } from 'electron'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fenced } from './assets'
import { mimeFor } from './mime'
import { outFile } from './server/appRoot'
import { lifeosAddress, withLifeosConnect } from '@shared/pagePolicy'

/**
 * `tempcode-app://renderer/` serves the built renderer (out/renderer) in the
 * packaged app instead of `file://`. Chromium keeps a V8 code cache only for
 * http(s), chrome and embedder schemes registered with `codeCache: true`
 * (content/browser/renderer_host/code_cache_host_impl.cc); `file:` gets no
 * cache key, so every launch compiled the 8 MB index bundle from source. The
 * scheme is privileged in assets.ts (registerSchemes) and handled here.
 */
export const APP_SCHEME = 'tempcode-app'
export const APP_HOST = 'renderer'

export function appIndexUrl(): string {
  return `${APP_SCHEME}://${APP_HOST}/index.html`
}

/** The built renderer, out/renderer. */
export function rendererRoot(): string {
  return outFile('renderer')
}

/** A file under `root` for an app-scheme URL, or null: wrong scheme or host,
 *  an empty path, or a path that escapes the root. */
export function resolveAppPath(url: string, root: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== `${APP_SCHEME}:` || parsed.host !== APP_HOST) return null
  return fenced(resolve(root), parsed.pathname)
}

export { mimeFor }

/** The page itself, its policy filled once per boot: the first paint asks for it before anything else. */
let indexHtml: { path: string; lifeos: string; html: string } | null = null

/** The page lets main read its JavaScript call stack while it runs: what a window that stops answering was doing
 *  (windowRescue.ts `stackOf`; Chromium gives no stack to a document without this policy). */
export const CALL_STACKS = { 'Document-Policy': 'include-js-call-stacks-in-crash-reports' }

/** A hashed chunk under assets/ never changes under its name. */
const IMMUTABLE = 'public, max-age=31536000, immutable'

/** Each file read straight from disk: `net.fetch` of a file URL cost 95 to 225 ms for index.html on a Mac at launch
 *  (2026-12-10), a second request through Chromium's loader for every file. */
export async function handleAppRequest(request: Request, root = rendererRoot()): Promise<Response> {
  const path = resolveAppPath(request.url, root)
  if (!path) return new Response('not found', { status: 404 })
  try {
    // The page itself: its policy lets it fetch from the LifeOS this host talks to (pagePolicy.ts).
    if (/[\\/]index\.html$/.test(path)) {
      const lifeos = lifeosAddress().url
      if (indexHtml?.path !== path || indexHtml.lifeos !== lifeos) indexHtml = { path, lifeos, html: withLifeosConnect(await readFile(path, 'utf8'), lifeos) }
      return new Response(indexHtml.html, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', ...CALL_STACKS } })
    }
    const body = await readFile(path)
    const headers: Record<string, string> = {}
    const mime = mimeFor(path)
    if (mime) headers['Content-Type'] = mime
    if (/[\\/]assets[\\/]/.test(path)) headers['Cache-Control'] = IMMUTABLE
    return new Response(body, { status: 200, headers })
  } catch {
    return new Response('not found', { status: 404 })
  }
}

/** The default session only: the hidden preview window's partition keeps
 *  just the asset scheme (htmlPreview.ts). */
export function registerAppProtocol(): void {
  protocol.handle(APP_SCHEME, (request) => handleAppRequest(request))
}
