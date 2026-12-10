import { extname } from 'node:path'

/** Module scripts and workers need a JavaScript type; a file:// fetch would
 *  sniff one, but spelling it keeps the renderer's loads deterministic.
 *  appScheme.ts (tempcode-app://) and /ui (remote/ui.ts) use it. */
const MIME: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.wav': 'audio/wav'
}

export function mimeFor(path: string): string | undefined {
  return MIME[extname(path).toLowerCase()]
}
