import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, matchesGlob, resolve } from 'node:path'
import { load } from 'js-yaml'
import { describe, expect, it } from 'vitest'
import {
  packagesIn,
  binaryKind,
  lockIntegrity,
  packedAppProblems,
  asarEntry,
  asarIndex,
  asarIndexEnd,
  installedVersionPs,
  moduleDirsIn,
  RUN_FROM_DISK,
  strandedModules,
  parseFeed,
  platformOfPackage,
  STAGE_DIR,
  tarballUrl,
  WIN_CLI_PACKAGE,
  WIN_CONFIG,
  winBuilderConfig,
  winFeedProblems,
  winFilesProblems,
  winReleaseFiles,
  type PackedApp
} from './lib/winRelease'

const REPO = resolve(__dirname, '..')
const read = (file: string): string => readFileSync(resolve(REPO, file), 'utf8')

/** A PE header: MZ, the PE offset at 0x3c, then "PE\0\0" and the machine. */
function pe(machine: number): Uint8Array {
  const head = new Uint8Array(0x100)
  head.set([0x4d, 0x5a])
  head[0x3c] = 0x80
  head.set([0x50, 0x45, 0, 0, machine & 0xff, machine >> 8], 0x80)
  return head
}
const MACH_O = new Uint8Array([0xcf, 0xfa, 0xed, 0xfe, 0, 0, 0, 0])
const ELF = new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0])

const good: PackedApp = {
  packed: true,
  archivedOnly: [],
  modules: [],
  packages: ['@anthropic-ai/claude-agent-sdk', WIN_CLI_PACKAGE, '@muse-code/sdk', 'node-pty'],
  cliHead: pe(0x8664),
  cliVersion: '0.3.280',
  sdkVersion: '0.3.280',
  sdkWants: '0.3.280',
  muse: {},
  ptyPrebuild: true,
  foreignBinaries: [],
  serviceHead: pe(0x8664)
}

describe('the Windows release file list', () => {
  it('is the installer, its blockmap, the zip and the feed file', () => {
    expect(winReleaseFiles('1.0.412')).toEqual({
      installer: 'temp-code-1.0.412-setup.exe',
      blockmap: 'temp-code-1.0.412-setup.exe.blockmap',
      zip: 'Docket-1.0.412-win-x64.zip',
      feed: 'latest.yml'
    })
  })

  it('names what electron-builder.yml makes', () => {
    const config = load(read('electron-builder.yml')) as {
      productName: string
      win: { artifactName: string; target: { target: string; arch: string }[] }
      nsis: { artifactName: string }
    }
    const name = (JSON.parse(read('package.json')) as { name: string }).name
    const fill = (pattern: string, ext: string): string =>
      pattern
        .replace('${productName}', config.productName)
        .replace('${name}', name)
        .replace('${version}', '1.0.412')
        .replace('${arch}', 'x64')
        .replace('${ext}', ext)
    const files = winReleaseFiles('1.0.412')
    expect(fill(config.nsis.artifactName, 'exe')).toBe(files.installer)
    expect(fill(config.win.artifactName, 'zip')).toBe(files.zip)
    expect(config.win.target).toEqual([
      { target: 'nsis', arch: 'x64' },
      { target: 'zip', arch: 'x64' }
    ])
  })

  it('is what release-publish-win.sh uploads, latest.yml after the installer', () => {
    const script = read('scripts/release-publish-win.sh')
    const files = winReleaseFiles('$VERSION')
    for (const name of Object.values(files)) expect(script).toContain(`"$DIST/${name}"`)
    // One call of the uploader: latest.yml is its --feed, which it sends after every other file and checks
    // (scripts/lib/releaseUpload.ts; the order and the retries are proved in scripts/releaseUpload.test.ts).
    const put = script.indexOf('bun scripts/release-upload.ts put ')
    const call = script.slice(put, script.indexOf('2>"$WHY"', put))
    expect(call).toContain('--feed "$DIST/latest.yml"')
    for (const name of [files.installer, files.blockmap, files.zip]) expect(call).toContain(`"$DIST/${name}"`)
    expect(script).not.toContain('gh release upload')
  })

  it('refuses a missing or empty file and a feed that names another build', () => {
    const files = winReleaseFiles('1.0.412')
    const present = {
      [files.installer]: { size: 900, sha512: 'abc' },
      [files.blockmap]: { size: 10 },
      [files.zip]: { size: 950 },
      [files.feed]: { size: 300 }
    }
    const feed = `version: 1.0.412\nfiles:\n  - url: ${files.installer}\n    sha512: abc\n    size: 900\npath: ${files.installer}\nsha512: abc\nreleaseDate: '2026-11-19T00:00:00.000Z'\n`
    expect(winFilesProblems('1.0.412', present, feed)).toEqual([])
    expect(winFilesProblems('1.0.412', { ...present, [files.zip]: undefined }, feed)).toEqual([`${files.zip} is missing`])
    expect(winFilesProblems('1.0.412', { ...present, [files.blockmap]: { size: 0 } }, feed)).toEqual([`${files.blockmap} is empty`])
    expect(winFilesProblems('1.0.413', {}, null)).toHaveLength(4)
    expect(winFilesProblems('1.0.412', present, feed.replace('version: 1.0.412', 'version: 1.0.411'))).toEqual(['latest.yml says version 1.0.411, not 1.0.412'])
    expect(winFilesProblems('1.0.412', { ...present, [files.installer]: { size: 901, sha512: 'xyz' } }, feed)).toEqual([
      'latest.yml gives the installer 900 bytes; it has 901',
      'latest.yml carries another checksum than the installer has'
    ])
    expect(parseFeed(feed)).toEqual({ version: '1.0.412', path: files.installer, sha512: 'abc', size: 900 })
  })
})

describe('the staged Claude CLI', () => {
  it('is the package the installed SDK asks for, with a checksum in bun.lock', () => {
    const sdk = JSON.parse(read('node_modules/@anthropic-ai/claude-agent-sdk/package.json')) as { optionalDependencies: Record<string, string> }
    const wants = sdk.optionalDependencies[WIN_CLI_PACKAGE]
    expect(wants).toMatch(/^\d+\.\d+\.\d+$/)
    expect(lockIntegrity(read('bun.lock'), WIN_CLI_PACKAGE, wants)).toMatch(/^sha512-[A-Za-z0-9+/]+=*$/)
    expect(tarballUrl(WIN_CLI_PACKAGE, wants)).toBe(`https://registry.npmjs.org/@anthropic-ai/claude-agent-sdk-win32-x64/-/claude-agent-sdk-win32-x64-${wants}.tgz`)
  })

  it('reads one checksum per package version and none for a stranger', () => {
    const lock = [
      '    "@a/cli-win32-x64": ["@a/cli-win32-x64@1.2.3", "", { "os": "win32", "cpu": "x64" }, "sha512-AAAA+/=="],',
      '    "@a/cli-win32-arm64": ["@a/cli-win32-arm64@1.2.3", "", { "os": "win32", "cpu": "arm64" }, "sha512-BBBB=="],'
    ].join('\n')
    expect(lockIntegrity(lock, '@a/cli-win32-x64', '1.2.3')).toBe('sha512-AAAA+/==')
    expect(lockIntegrity(lock, '@a/cli-win32-arm64', '1.2.3')).toBe('sha512-BBBB==')
    expect(lockIntegrity(lock, '@a/cli-win32-x64', '9.9.9')).toBeNull()
  })

  it('is laid into the Windows pack alone: the Mac build never sees the stage', () => {
    const config = load(read('electron-builder.yml')) as {
      files: unknown[]
      extends?: unknown
      mac: { files?: unknown; target: unknown }
      win: { files?: unknown; signtoolOptions: { sign: string } }
      nsis: { oneClick: boolean; perMachine: boolean; include: string }
    }
    const win = load(read(WIN_CONFIG)) as { extends: string; files: (string | { from: string; to: string })[] }
    // The Windows config is the Mac's plus file rules, the archive and its fuses, and nothing else.
    expect(Object.keys(win).sort()).toEqual(['asar', 'asarUnpack', 'electronFuses', 'extends', 'files'])
    expect(win.extends).toBe('./electron-builder.yml')
    expect(win.files).toContainEqual({ from: STAGE_DIR, to: 'node_modules' })
    // Every other rule is an exclusion: a platform's string patterns must only ever take away.
    for (const rule of win.files) if (typeof rule === 'string') expect(rule.startsWith('!')).toBe(true)
    // The main config names no stage and no platform file rules: a string under `win.files` would
    // become a second file set and undo the exclusions above it.
    expect(JSON.stringify(config.files)).not.toContain('win-stage')
    expect(config.extends).toBeUndefined()
    expect(config.mac.files).toBeUndefined()
    expect(config.win.files).toBeUndefined()
    // The Mac's targets are what they were: a zip and a dmg for Apple silicon.
    expect(config.mac.target).toEqual([
      { target: 'zip', arch: 'arm64' },
      { target: 'dmg', arch: 'arm64' }
    ])
    // Per user, one click, no admin; the folder is named by the include; the sign hook is there and signs nothing.
    expect(config.nsis).toMatchObject({ oneClick: true, perMachine: false, include: 'build/installer.nsh' })
    expect(read(config.nsis.include)).toContain('${PRODUCT_FILENAME}')
    expect(config.win.signtoolOptions.sign).toBe('./build/sign-win.mjs')
  })

  it("the Windows rules take out another platform's binaries by name", () => {
    const win = load(read(WIN_CONFIG)) as { files: (string | object)[] }
    const rules = win.files.filter((rule): rule is string => typeof rule === 'string').join('\n')
    expect(rules).toContain('*-{darwin,linux}-{x64,arm64}')
    expect(rules).toContain('claude-agent-sdk-win32-*')
    expect(rules).toContain('resources/native/{appshot-helper,tc-computer,tc-computer.stamp}')
  })

  it('the signing hook is empty: it resolves and touches nothing', async () => {
    const hook = (await import('../build/sign-win.mjs')) as { default: (configuration: { path: string }) => Promise<void> }
    await expect(hook.default({ path: '/nonexistent/TempCode.exe' })).resolves.toBeUndefined()
  })
})

describe('the Windows pack', () => {
  it('builds from its own config file: the Windows config, the output and the commit', () => {
    expect(winBuilderConfig('/r/build/electron-builder.win.yml', '/r/dist', 'abc123')).toEqual({
      extends: '/r/build/electron-builder.win.yml',
      directories: { buildResources: 'build', output: '/r/dist' },
      extraMetadata: { tempcodeBuild: { sha: 'abc123' } }
    })
  })

  it('stages the CLI and builds tc-computer.exe before the one electron-builder call, then checks the app and the files', () => {
    const code = read('scripts/release-win.ts')
    const order = ["'cargo', 'xwin', '--version'", "win-stage.ts', 'stage'", "build-tc-computer-win.ts'", "'electron-builder', '--win', '--x64'", "'check-app'", 'winFeedProblems(', "'check-files'"].map((text) => {
      expect(code, text).toContain(text)
      return code.indexOf(text)
    })
    expect(order).toEqual([...order].sort((a, b) => a - b))
    // the config file says the whole build: no -c.* overrides beside it
    expect(code).not.toMatch(/'-c\./)
  })

  it("reads the packed app's feed config", () => {
    expect(winFeedProblems('provider: github\nowner: LandonDev\nrepo: docket\nupdaterCacheDirName: temp-code-updater\n')).toEqual([])
    expect(winFeedProblems('provider: github\r\nowner: LandonDev\r\nrepo: docket\r\n')).toEqual([])
    expect(winFeedProblems('provider: github\nowner: someone\nrepo: docket\n')).toEqual(["does not say 'owner: LandonDev'"])
    expect(winFeedProblems('provider: github\nowner: LandonDev\nrepo: temp-code\n')).toEqual(["does not say 'repo: docket'"])
    expect(winFeedProblems(null)).toHaveLength(1)
  })
})

describe('what kind of binary a file is', () => {
  it('tells a 64-bit Windows executable from an ARM one, a Mach-O and an ELF', () => {
    expect(binaryKind(pe(0x8664))).toBe('pe-x64')
    expect(binaryKind(pe(0xaa64))).toBe('pe-arm64')
    expect(binaryKind(pe(0x014c))).toBe('pe-other')
    expect(binaryKind(MACH_O)).toBe('mach-o')
    expect(binaryKind(ELF)).toBe('elf')
    expect(binaryKind(new Uint8Array([0x23, 0x21, 0x2f]))).toBe('other')
    expect(binaryKind(new Uint8Array())).toBe('other')
  })

  it('reads a package name for the platform it was built for', () => {
    expect(platformOfPackage('@anthropic-ai/claude-agent-sdk-darwin-arm64')).toBe('darwin')
    expect(platformOfPackage('@anthropic-ai/claude-agent-sdk-linux-x64-musl')).toBe('linux')
    expect(platformOfPackage(WIN_CLI_PACKAGE)).toBe('win32')
    expect(platformOfPackage('@anthropic-ai/claude-agent-sdk')).toBeNull()
    expect(platformOfPackage('node-pty')).toBeNull()
  })
})

describe('the release check on a packed Windows app', () => {
  it('passes an app with the win32 CLI the SDK asks for', () => {
    expect(packedAppProblems(good)).toEqual([])
  })

  it('fails without the CLI, which is what a build made on a Mac carries unless it is staged', () => {
    const problems = packedAppProblems({ ...good, cliHead: null, cliVersion: null, packages: ['@anthropic-ai/claude-agent-sdk', '@anthropic-ai/claude-agent-sdk-darwin-arm64'] })
    expect(problems[0]).toContain('claude.exe is missing')
    expect(problems).toContain('@anthropic-ai/claude-agent-sdk-darwin-arm64 is a darwin package in a Windows build')
  })

  it('fails on the wrong machine, the wrong version and a linux package beside it', () => {
    expect(packedAppProblems({ ...good, cliHead: MACH_O })[0]).toContain('not a 64-bit Windows executable (mach-o)')
    expect(packedAppProblems({ ...good, cliHead: pe(0xaa64) })[0]).toContain('pe-arm64')
    expect(packedAppProblems({ ...good, cliVersion: '0.3.279' })).toEqual(['the staged Claude CLI is 0.3.279; @anthropic-ai/claude-agent-sdk 0.3.280 wants 0.3.280'])
    expect(packedAppProblems({ ...good, packages: [...good.packages, '@anthropic-ai/claude-agent-sdk-linux-x64'] })).toEqual([
      '@anthropic-ai/claude-agent-sdk-linux-x64 is a linux package in a Windows build'
    ])
  })

  it("fails the day Muse's SDK ships a binary of its own, so someone stages it", () => {
    expect(packedAppProblems({ ...good, muse: { optionalDependencies: { '@muse-code/sdk-win32-x64': '1.0.0' } } })).toHaveLength(1)
    expect(packedAppProblems({ ...good, muse: { bin: { muse: 'bin/muse' } } })).toHaveLength(1)
    // An app that does not carry the SDK at all has nothing to stage.
    expect(packedAppProblems({ ...good, muse: null })).toEqual([])
  })

  it("fails without node-pty's Windows prebuild and with a Mac helper left in resources/native", () => {
    expect(packedAppProblems({ ...good, ptyPrebuild: false })).toEqual(['node-pty has no win32-x64 prebuild in the app'])
    expect(packedAppProblems({ ...good, foreignBinaries: ['resources/native/tc-computer'] })).toEqual(['resources/native/tc-computer is not a Windows binary'])
  })

  it('refuses an app without tc-computer.exe, or with one that is not x64 Windows', () => {
    expect(packedAppProblems({ ...good, serviceHead: null })).toEqual(['resources/native/tc-computer.exe is missing: run `bun scripts/build-tc-computer-win.ts` before the Windows pack'])
    expect(packedAppProblems({ ...good, serviceHead: MACH_O })).toEqual(['resources/native/tc-computer.exe is not a 64-bit Windows executable (mach-o)'])
  })

  it('the installed Muse SDK is plain JavaScript today', () => {
    const muse = JSON.parse(read('node_modules/@muse-code/sdk/package.json')) as { optionalDependencies?: Record<string, string>; bin?: unknown }
    expect(Object.keys(muse.optionalDependencies ?? {})).toEqual([])
    expect(muse.bin).toBeUndefined()
  })
})

describe('packagesIn', () => {
  it('lists nested packages too, so a platform binary a level down fails the check', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tc-packages-'))
    try {
      for (const p of ['node-pty', '@scope/a/node_modules/@anthropic-ai/claude-agent-sdk-darwin-arm64', '.bin']) mkdirSync(join(dir, p), { recursive: true })
      expect(packagesIn(dir).sort()).toEqual(['@anthropic-ai/claude-agent-sdk-darwin-arm64', '@scope/a', 'node-pty'])
      expect(packagesIn(join(dir, 'missing'))).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('the Windows app as one archive', () => {
  const win = load(read(WIN_CONFIG)) as { asar: boolean; asarUnpack: string[] }
  const unpackedByConfig = (path: string): boolean => win.asarUnpack.some((glob) => matchesGlob(path, glob))
  const json = (path: string): { dependencies?: Record<string, string>; optionalDependencies?: Record<string, string> } => JSON.parse(read(path))

  it('is packed on Windows alone: the Mac keeps its loose app', () => {
    expect(win.asar).toBe(true)
    expect((load(read('electron-builder.yml')) as { asar: boolean; asarUnpack?: unknown }).asar).toBe(false)
  })

  it('leaves beside the archive everything the OS starts, and the version the rig reads', () => {
    for (const path of [...RUN_FROM_DISK, 'package.json']) expect(unpackedByConfig(`${path}/x`) || unpackedByConfig(path), path).toBe(true)
  })

  it('names a file a from: set copies in by its source path, the path electron-builder matches asarUnpack against', () => {
    // The first Windows pack with asar left both of these in the archive, though their app paths matched.
    const from = (win as unknown as { files: Array<string | { from: string }> }).files.flatMap((f) => (typeof f === 'string' ? [] : [f.from]))
    const sources = [`${STAGE_DIR}/${WIN_CLI_PACKAGE}/claude.exe`, 'native/tc-computer-win/target/x86_64-pc-windows-msvc/release/tc-computer.exe']
    for (const source of sources) {
      expect(from.some((dir) => source.startsWith(`${dir}/`)), source).toBe(true)
      expect(unpackedByConfig(source), source).toBe(true)
    }
  })

  it('leaves every package vtsls requires beside it, as node resolves them from this checkout', () => {
    // The same walk the packed check makes, over the real node_modules: a new dependency of vtsls fails here first.
    const modules = moduleDirsIn('node_modules', (dir) => {
      try {
        return readdirSync(resolve(REPO, dir))
      } catch {
        return []
      }
    })
      .filter((dir) => existsSync(resolve(REPO, dir, 'package.json')))
      .map((dir) => {
        const pkg = json(join(dir, 'package.json'))
        return { dir, unpacked: unpackedByConfig(`${dir}/package.json`), deps: Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies }) }
      })
    expect(modules.find((m) => m.dir === 'node_modules/@vtsls/language-server')?.unpacked).toBe(true)
    expect(strandedModules(modules)).toEqual([])
  })

  it('names each package an unpacked one requires that was left in the archive, resolved as node does', () => {
    const modules = [
      { dir: 'node_modules/a', unpacked: true, deps: ['b', 'c', 'gone'] },
      { dir: 'node_modules/b', unpacked: false, deps: [] },
      { dir: 'node_modules/c', unpacked: true, deps: [] },
      { dir: 'node_modules/a/node_modules/c', unpacked: false, deps: [] },
      { dir: 'node_modules/packed', unpacked: false, deps: ['b'] }
    ]
    // a's own nested c wins over the top-level one; a missing package is not this rule's to judge; a packed package may require anything
    expect(strandedModules(modules)).toEqual(['a requires b', 'a requires c'])
  })

  it('fails a loose app, a program left in the archive and a stranded package', () => {
    expect(packedAppProblems({ ...good, packed: false })).toEqual([`the app is not packed as app.asar: set \`asar: true\` in ${WIN_CONFIG}`])
    expect(packedAppProblems({ ...good, archivedOnly: ['resources/native/tc-computer.exe'] })[0]).toContain('resources/native/tc-computer.exe is only inside app.asar')
    expect(packedAppProblems({ ...good, modules: [{ dir: 'node_modules/@vtsls/language-server', unpacked: true, deps: ['typescript'] }, { dir: 'node_modules/typescript', unpacked: false, deps: [] }] })).toEqual([
      `@vtsls/language-server requires typescript, which is only inside app.asar: add it to asarUnpack in ${WIN_CONFIG}`
    ])
  })

  it("reads an archive's index and finds an entry by its path", () => {
    const index = { files: { 'package.json': { size: 9, offset: '0' }, node_modules: { files: { 'node-pty': { files: {}, unpacked: true } } } } }
    const text = new TextEncoder().encode(JSON.stringify(index))
    const padded = (text.length + 3) & ~3
    const head = new Uint8Array(16 + padded)
    const view = new DataView(head.buffer)
    // the pickle electron's asar writes: [4][header pickle size] then [payload size][string length][json]
    view.setUint32(0, 4, true)
    view.setUint32(4, 8 + padded, true)
    view.setUint32(8, 4 + padded, true)
    view.setUint32(12, text.length, true)
    head.set(text, 16)
    expect(asarIndexEnd(head.subarray(0, 8))).toBe(head.length)
    const root = asarIndex(head)
    expect(asarEntry(root, 'package.json')).toEqual({ size: 9, offset: '0' })
    expect(asarEntry(root, 'node_modules/node-pty')?.unpacked).toBe(true)
    expect(asarEntry(root, 'node_modules/missing/package.json')).toBeNull()
  })

  it("reads an install's version beside the archive, else in an older install's loose app", () => {
    const script = installedVersionPs('C:\\Programs\\Docket')
    expect(script).toContain("'C:\\Programs\\Docket\\resources\\app.asar.unpacked\\package.json'")
    expect(script).toContain("'C:\\Programs\\Docket\\resources\\app\\package.json'")
  })
})
