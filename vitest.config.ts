import { configDefaults, defineConfig } from 'vitest/config'
import { availableParallelism } from 'node:os'
import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { importsAhead } from './scripts/lib/importsAhead'

// Root vitest: the transplanted renderer tests (src/renderer/src/**) and
// the server's unit tests (src/main/**). Two projects:
//   node — every *.test.ts(x); the renderer tests bring their own DOM/bridge
//          mocks and several replace `window` or `localStorage` wholesale,
//          which a jsdom window would refuse.
//   dom  — *.dom.test.tsx only: jsdom, the polyfills in test/domSetup.ts,
//          and the heavy editor/terminal packages aliased to stubs so a
//          component can mount without pulling xterm or CodeMirror.
const renderer = resolve(__dirname, 'src/renderer/src')
const stub = (name: string): string => resolve(renderer, 'test/stubs', name)
const storageSetup = resolve(renderer, 'test/storageSetup.ts')
// The guards row's runs: the runner is heard between two tests (scripts/lib/testTurns.ts).
const turns = process.env.TEMP_CODE_TEST_TURNS === '1' ? [resolve(__dirname, 'scripts/lib/testTurns.ts')] : []
const modelSetup = resolve(__dirname, 'src/main/server/drivers/modelSetup.ts')

// A worktree links node_modules from the main checkout; vite refuses a file past that link ("Denied ID" on a font's
// ?url) unless its real folder is allowed.
const modules = realpathSync(resolve(__dirname, 'node_modules'))

export default defineConfig({
  esbuild: { jsx: 'automatic' },
  plugins: [importsAhead()],
  server: { fs: { allow: [__dirname, modules] } },
  resolve: {
    alias: {
      '@server/shared': resolve(__dirname, 'src/shared'),
      '@shared': resolve(__dirname, 'src/shared'),
      '@renderer': renderer,
      '@aliax': resolve(renderer, 'aliax')
    }
  },
  test: {
    passWithNoTests: true,
    // Every run's temp files go in one folder of its own, removed at the end.
    globalSetup: [resolve(__dirname, 'scripts/lib/testRunFolder.ts')],
    // The release train runs all 4,300 tests in parallel lanes beside the
    // build and the Swift packages on the Mac; tests that take a second alone
    // run four to six under that load, and the 5 s default failed the train
    // three times in one night on three different files. 20 s is a hang, not
    // a slow test.
    testTimeout: 20_000,
    hookTimeout: 20_000,
    // One bounded forks pool. The box shares one pids budget (cgroup v2
    // counts threads) across every thread's test runs, and the default pool
    // (a fork per core, 31 on the box) could not spawn its workers under the
    // cap and died before its first line of output (2026-10-27). Four forks
    // on Linux; the Mac keeps half its cores, beside the train's other lanes.
    pool: 'forks',
    maxWorkers: process.platform === 'linux' ? 4 : Math.max(2, Math.floor(availableParallelism() / 2)),
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          environment: 'node',
          include: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'scripts/**/*.test.ts'],
          exclude: [...configDefaults.exclude, '**/*.dom.test.tsx'],
          setupFiles: [...turns, storageSetup, modelSetup]
        }
      },
      {
        extends: true,
        resolve: {
          alias: [
            { find: '@xterm/xterm/css/xterm.css', replacement: stub('empty.css') },
            { find: '@xterm/xterm', replacement: stub('xterm.ts') },
            { find: /^@codemirror\/.*/, replacement: stub('codemirror.ts') },
            { find: /^streamdown(\/.*)?$/, replacement: stub('streamdown.tsx') },
            { find: /^monaco-editor(\/.*)?$/, replacement: stub('monaco.ts') }
          ]
        },
        test: {
          name: 'dom',
          environment: 'jsdom',
          include: ['src/**/*.dom.test.tsx'],
          setupFiles: [...turns, storageSetup, modelSetup, resolve(renderer, 'test/domSetup.ts')]
        }
      }
    ]
  }
})
