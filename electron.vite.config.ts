import { dirname, resolve } from 'path'
import { lifeosAddress, withLifeosConnect } from './src/shared/pagePolicy'
import { spawn, type ChildProcess } from 'child_process'
import { mkdirSync, writeFileSync } from 'fs'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import type { InlineConfig, Plugin, PluginOption } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { directIconImports } from './scripts/lib/iconImports'
import { buildTcComputer } from './scripts/lib/tcComputerBuild'
import { BUILD_HEAP_ENV, BUILD_ONE_ENV, buildHold, buildOne } from './scripts/lib/buildHeap'
import { keptCompiler } from './scripts/lib/compilerCache'
import { buildAppshotHelper } from './scripts/lib/appshotBuild'
import { buildHead, bundleMapText, moduleName, onlyParts, partSources, partsAsked, writeCodeBase } from './scripts/lib/buildParts'
import { asciiOutput } from './scripts/lib/asciiOutput'
import { badJsxTags } from './scripts/lib/badJsxTags'
import { serversService } from './scripts/lib/serversServiceBuild'

/** Measurement builds (scripts/measure-react-compiler.ts): the profiling
 *  reconciler makes <Profiler> report in production mode and keeps the dev
 *  facade (`window.__app`) installed. */
const profiling = process.env.TEMP_CODE_PROFILE === '1'

/** The renderer compiles through the React Compiler (kept after the measured
 *  trial of 2026-10-19, plan 70GqTBkrP0qv: 34% less root render time on a
 *  60 s synthetic stream). `infer` compiles every function the compiler
 *  recognises as a component or hook; `panicThreshold: 'none'` skips one it
 *  cannot handle instead of failing the build (124 of 834 today, tallied by
 *  scripts/react-compiler-tally.ts). */
const reactCompiler = [
  'babel-plugin-react-compiler',
  { target: '19', compilationMode: 'infer', panicThreshold: 'none' }
]

/** React, with the compiler's work on each file kept between builds (scripts/lib/compilerCache.ts). */
function reactCompiled(): PluginOption[] {
  const babel = { plugins: [reactCompiler] }
  return keptCompiler(react({ babel }), babel, resolve('.'))
}

/** The parts this process builds: a whole build's child has one, build:changed names some, and null is all. */
const parts = ((one) => (one ? [one] : partsAsked(process.env)))(buildOne())

/** Compiles the Appshots native helper into resources/ (scripts/lib/appshotBuild.ts). */
function appshotHelper(): Plugin {
  return {
    name: 'appshot-helper',
    buildStart() {
      buildAppshotHelper(resolve('.'))
    }
  }
}

/** Builds the computer-use service; watch mode leaves the cold build in the background. */
function tcComputer(): Plugin {
  const root = resolve('.')
  return {
    name: 'tc-computer',
    buildStart() {
      buildTcComputer({
        root,
        background: this.meta.watchMode,
        require: process.env.TEMP_CODE_REQUIRE_NATIVE === '1'
      })
    }
  }
}

/** Writes out/bundle-map.json after the renderer build: every chunk with its
 *  size, what it imports statically and dynamically, and the rendered size of
 *  every module in it. scripts/bundle-map.ts reads it (the report), and
 *  scripts/check-bundle-size.ts gates on it. Not under out/renderer, so the
 *  packaged app never ships it. `bytes` is the minified chunk's; a module's
 *  size and `badTags` are read before the minifier, whose renames would hide
 *  `jsx("current")` from the React Compiler guard (scripts/lib/badJsxTags.ts). */
export function bundleMap(path = resolve('out/bundle-map.json')): Plugin {
  const tags = new Map<string, string[]>()
  return {
    name: 'temp-code-bundle-map',
    apply: 'build',
    renderStart() {
      tags.clear()
    },
    renderChunk: {
      order: 'pre',
      handler(code, chunk) {
        // fileName still holds its hash placeholder here; generateBundle finds it as preliminaryFileName.
        tags.set(chunk.fileName, badJsxTags(code))
        return null
      }
    },
    generateBundle(_options, bundle) {
      const chunks: Record<string, unknown> = {}
      for (const [file, out] of Object.entries(bundle)) {
        if (out.type !== 'chunk') {
          chunks[file] = { type: 'asset', bytes: Buffer.byteLength(out.source as string | Uint8Array) }
          continue
        }
        const modules: Record<string, number> = {}
        for (const [id, m] of Object.entries(out.modules)) modules[moduleName(id, resolve('.'))] = m.renderedLength
        chunks[file] = {
          type: 'chunk',
          entry: out.isEntry,
          bytes: Buffer.byteLength(out.code),
          imports: out.imports,
          dynamicImports: out.dynamicImports,
          modules,
          badTags: tags.get(out.preliminaryFileName) ?? []
        }
      }
      mkdirSync(dirname(path), { recursive: true })
      // The commit a build was made from, and whether its tracked files matched it: the renderer soak
      // (scripts/measure-renderer-soak.ts --gate) runs out/ only when this is HEAD with a clean tree.
      writeFileSync(path, bundleMapText(chunks, buildHead()))
    }
  }
}

/** Writes out/code-base.json after the main build: the base stamp of the tree
 *  the build was made from (scripts/lib/codeBase.ts). The packaged boot.js
 *  reads it as the bundle's own, and a code-only update is taken only when
 *  its manifest names the same (docs/agents/code-only-updates.md). A tree
 *  with no git writes none, and such a build takes no code-only update. */
function codeBaseStamp(): Plugin {
  return {
    name: 'temp-code-code-base',
    apply: 'build',
    closeBundle() {
      writeCodeBase(resolve('.'))
    }
  }
}

/** The main bundle's entries (the comment on `main.build` below says what each is). */
export const MAIN_INPUTS = {
  index: resolve('src/main/index.ts'),
  boot: resolve('src/main/boot.ts'),
  gateway: resolve('src/main/gatewayProcess.ts'),
  statsWorker: resolve('src/main/aliax/stats/statsWorker.ts'),
  execBroker: resolve('src/main/execBrokerProcess.ts'),
  addonHost: resolve('src/main/addonHostProcess.ts'),
  workService: resolve('src/main/workServiceProcess.ts'),
  resourceWorker: resolve('src/main/server/work/resources/resourceWorker.ts'),
  sheetWorker: resolve('src/main/server/work/sheets/worker.ts'),
  memoryWalkWorker: resolve('src/main/server/remote/memoryWalkWorker.ts')
}

/** Main and preload are minified to ASCII (T3 Code #50119). V8 holds a script's source for as long as it runs, as
 *  one byte a character only when every character is Latin-1: one non-ASCII character anywhere (a curly quote in a
 *  comment kept by a string, a `…` in a message) made the whole 6.6 MB index.js two bytes a character. Names are
 *  kept, so stacks in stalls.log and `err.name` read as before; the source maps stay beside the bundle and never
 *  ship (electron-builder.yml, codePack.ts), and nothing turns them on at run time, which would hold them in memory.
 *  A function whose text is run elsewhere (`fn.toString()` into a worker, shotWorker.ts) must hold no inner named
 *  function: keepNames wraps one in a `__name` call the other side lacks. esbuild leaves a regex literal as written,
 *  so asciiOutput (scripts/lib/asciiOutput.ts) escapes what is left once the minifier is done. */
export const MAIN_ESBUILD = { keepNames: true, charset: 'ascii' } as const
export const MAIN_BUILD = { minify: 'esbuild', sourcemap: true } as const

/** The renderer is minified to ASCII as main is (electron-vite leaves it unminified unless told): 2026-12-10 its entry
 *  closure went from 4,046 to 1,912 kB and its assets from 104.7 to 70.7 MB, and V8's parse and compile of a launch, /ui's
 *  transfer and app.asar shrink with them. No names kept: they cost 144 kB of the entry, and nothing in the renderer
 *  reads a function's name (its errors set `name` by hand). The bundleMap plugin reads the JSX tags before the minifier. */
export const RENDERER_ESBUILD = { keepNames: false, charset: 'ascii' } as const
export const RENDERER_BUILD = { minify: 'esbuild' } as const

/** The hosted pages (src/hosted): what the Work service serves to a browser
 *  that is not the app, such as a guest's or the phone's web view. A closed
 *  list: each is `src/hosted/<name>/index.html`, `index` the folder's own. */
export const HOSTED_PAGES = ['index', 'item', 'guest', 'form', 'meet'] as const

/** Where the Work service serves out/hosted, and so every hosted page's asset base. */
export const HOSTED_BASE = '/w/hosted/'

/** The hosted pages' own build: its own root, chunks and base, so nothing of
 *  the app's window (its CSP, its boot script, its chunks) reaches a page a
 *  guest loads, and no hosted module enters the window's first paint. */
export function hostedBuildConfig(outDir: string = resolve('out/hosted')): InlineConfig {
  return {
    configFile: false,
    root: resolve('src/hosted'),
    base: HOSTED_BASE,
    logLevel: 'warn',
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src'),
        '@shared': resolve('src/shared')
      }
    },
    plugins: [directIconImports(), reactCompiled(), tailwindcss(), partSources('renderer')],
    build: {
      outDir,
      emptyOutDir: true,
      rollupOptions: {
        input: Object.fromEntries(HOSTED_PAGES.map((page) => [page, resolve('src/hosted', page === 'index' ? 'index.html' : `${page}/index.html`)]))
      }
    }
  }
}

/** Builds the hosted pages into out/hosted in a process of their own (Vite's
 *  CLI on scripts/hosted.vite.config.ts): with the renderer in one process they
 *  ran past node's heap. */
function buildHosted(outDir?: string): ChildProcess {
  const args = [resolve('node_modules/vite/bin/vite.js'), 'build', '--config', resolve('scripts/hosted.vite.config.ts')]
  return spawn(process.execPath, args, { stdio: 'inherit', env: { ...process.env, TEMP_CODE_HOSTED_OUT: outDir ?? '', [BUILD_ONE_ENV]: '' } })
}

/** The hosted pages, once the renderer's bundle is written, for a build in one
 *  process (bun's). The parent of a build starts them itself when the
 *  renderer's process has exited (`buildHold` below): it still holds its
 *  memory at closeBundle, and the two together came to 7.9 of the 8 GiB a
 *  tool call may hold (docs/box.md "The memory cap"). */
export function hostedPages(outDir?: string): Plugin {
  return {
    name: 'temp-code-hosted-pages',
    apply: 'build',
    closeBundle() {
      if (process.env[BUILD_HEAP_ENV]) return
      const child = buildHosted(outDir)
      return new Promise<void>((done, fail) => {
        child.on('error', fail)
        child.on('exit', (code, signal) => (code === 0 ? done() : fail(new Error(`the hosted pages' build failed (${signal ?? `exit ${code}`})`))))
      })
    }
  }
}

/** The process a caller starts runs one of these for each part, in turn, and builds nothing itself (scripts/lib/buildHeap.ts).
 *  Each of them, and a build of some parts alone (TEMP_CODE_BUILD_PARTS, scripts/build-changed.ts), leaves the other
 *  parts out of the config. */
export default buildHold(parts, () => buildHosted()) ?? defineConfig(onlyParts({
  main: {
    plugins: [externalizeDepsPlugin({ exclude: ['aliax-core', '@muse-code/sdk', 'work-kit'] }), appshotHelper(), tcComputer(), codeBaseStamp(), serversService(), asciiOutput(), partSources('main')],
    resolve: {
      alias: {
        '@shared': resolve('src/shared')
      }
    },
    // Seven entries: boot.js (package.json `main`) enables Node's compile
    // cache and requires index.js, the real bundle, through it; boot.ts
    // shares no module with index.ts. gateway.js is the gateway's utility
    // process (gatewaySpawn.ts forks it); the modules it shares with
    // index.js (the gateway core, aliax-core) land in chunks/, which both
    // require, so neither copy of them can drift from the other.
    // statsWorker.js is the stats worker thread (statsService.ts starts it):
    // the stats index and bundle run there, never on main's loop.
    // execBroker.js is the exec broker's utility process (execBrokerSpawn.ts
    // forks it): every helper child forks from it, never from main.
    // addonHost.js is the add-on host's utility process (addonHostSpawn.ts
    // forks it): every downstream MCP client runs there, never in main or
    // the gateway, so an add-on's fault cuts no provider stream.
    // workService.js is the Work service's utility process (docs/agents/work.md):
    // live documents and sheets, guest links and the hosted pages are served
    // there, never in main. A stub until Work's service is built.
    // sheetWorker.js is the sheet worker's utility process (work/sheets/spawnWorker.ts
    // forks it, found beside the main bundle at run time): an opened workbook is
    // read, patched and recalculated there, and IronCalc's native code loads only there.
    // serversServiceProcess.js, the Servers service, is no input here: it is one file with nothing beside it, made by
    // the serversService plugin (scripts/lib/serversServiceBuild.ts).
    // memoryWalkWorker.js is memory sync's worker thread (remote/memoryWalk.ts starts it): the walk of
    // the host's memory files, their reads and digests run there, never on main's loop.
    esbuild: MAIN_ESBUILD,
    build: {
      ...MAIN_BUILD,
      rollupOptions: {
        input: MAIN_INPUTS
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin(), asciiOutput(), partSources('preload')],
    // capture.js is the capture window's own bridge (src/main/capture.ts), nothing of the main window's; aim.js the marks sheet's (src/main/aim).
    // livePasskey.js is a live Office guest's session preload (src/main/officeLive.ts): no bridge, a passkey ask refused.
    // lookLive.js is a live look's session preload (src/main/lookLive.ts): its scroll and what stands at a point, told to the view.
    esbuild: MAIN_ESBUILD,
    build: { ...MAIN_BUILD, rollupOptions: { input: { index: resolve('src/preload/index.ts'), capture: resolve('src/preload/capture.ts'), aim: resolve('src/preload/aim.ts'), livePasskey: resolve('src/preload/livePasskey.ts'), lookLive: resolve('src/preload/lookLive.ts') } } }
  },
  renderer: {
    resolve: {
      alias: {
        ...(profiling ? { 'react-dom/client': 'react-dom/profiling' } : {}),
        '@renderer': resolve('src/renderer/src'),
        // The Aliax pages (Accounts, Stats) ported verbatim keep their `@/`
        // imports under this root, so a future re-port stays a copy.
        '@aliax': resolve('src/renderer/src/aliax'),
        // The transplanted renderer imports server types as
        // `@server/shared/*` (the donor layout); they live in src/shared.
        '@server/shared': resolve('src/shared'),
        '@shared': resolve('src/shared'),
        // micromark decodes `&amp;` through this package. Its browser build asks the document, which a
        // worker has none of; its plain build carries a 30 kB table of names. Our own file asks the
        // document in the window and takes the table from the parse worker (lib/markdown.worker.ts),
        // so the first paint carries no table.
        'decode-named-character-reference': resolve('src/renderer/src/lib/decodeNamed.ts'),
        // remark-gfm reads and writes GFM; the window only reads it. The writing half pulled mdast-util-to-markdown
        // into the first paint (lib/remarkGfmRead.ts, its test holds the trees equal).
        'remark-gfm': resolve('src/renderer/src/lib/remarkGfmRead.ts'),
        // rehype-raw parses every markdown block's tree a second time through parse5, HTML in it or not, and
        // pulled parse5 and its table of entities (333 kB) into the first paint. Our own file skips a block
        // with no HTML, takes the parser from the parse worker's bundle, and loads it in the window as a
        // chunk when a streaming block holds HTML (lib/rehypeRawLazy.ts, its test holds the markup equal).
        'rehype-raw': resolve('src/renderer/src/lib/rehypeRawLazy.ts'),
        // motion/react is framer-motion re-exported, but it binds `motion` to a local const, so a lazy
        // chunk's `motion.*` (work-kit's combobox) kept the whole component, layout projection and drag,
        // in the module the first paint loads. framer-motion exports it straight from its own module.
        'motion/react': 'framer-motion'
      }
    },
    define: { 'import.meta.env.TEMP_CODE_PROFILE': JSON.stringify(profiling ? '1' : '') },
    // The dev server's port, 5173 unless TEMP_CODE_RENDERER_PORT says otherwise (another
    // app's dev server on [::1]:5173 would answer `localhost:5173` in the window's place).
    ...(process.env.TEMP_CODE_RENDERER_PORT ? { server: { port: Number(process.env.TEMP_CODE_RENDERER_PORT), strictPort: true } } : {}),
    // Monaco's editor worker is a lazy chunk; iife workers cannot code-split. A worker's chunks are ASCII as the window's.
    worker: { format: 'es', plugins: () => [asciiOutput(), partSources('renderer')] },
    // capture.html is the capture window's own small page (src/main/capture.ts): nothing of it is in index's first paint.
    // aim.html is the marks sheet's (src/main/aim/panel.ts), One Docket's own entry.
    esbuild: RENDERER_ESBUILD,
    build: { ...RENDERER_BUILD, rollupOptions: { input: { index: resolve('src/renderer/index.html'), capture: resolve('src/renderer/capture.html'), aim: resolve('src/renderer/aim.html') } } },
    plugins: [
      directIconImports(),
      reactCompiled(),
      tailwindcss(),
      bundleMap(),
      hostedPages(),
      // The renderer's chunks are ASCII too, as main's: V8 holds a script with one character past Latin-1 two bytes a
      // character, and the window's entry held 2,468 (a `…` in a message, a `──` in a kept comment, a `→` in a regex).
      asciiOutput(),
      partSources('renderer'),
      // The dev server's page gets LifeOS in its policy as the packaged page does at run time
      // (src/shared/pagePolicy.ts); a build leaves index.html as written, for the scheme handler.
      { name: 'lifeos-connect', apply: 'serve' as const, transformIndexHtml: (html: string) => withLifeosConnect(html, lifeosAddress(process.env).url) }
    ]
  }
}, parts))
