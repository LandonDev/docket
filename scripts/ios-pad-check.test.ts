import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

// The iPad proof's new files, proven on hand-made worlds: scripts/ios-pad-check.sh (the preflight) under a fake
// xcrun and hinge, scripts/lib/ios-pad-set.sh sourced in bash, scripts/lib/pad_check.py over hand-made layout
// reports, and the checker's lengths held to DeskFrame.swift's.
const scripts = import.meta.dirname
const check = resolve(scripts, 'ios-pad-check.sh')
const setLib = resolve(scripts, 'lib', 'ios-pad-set.sh')
const checker = resolve(scripts, 'lib', 'pad_check.py')
const deskFrame = resolve(scripts, '..', 'ios', 'TempCodeClient', 'Sources', 'TempCodeClient', 'Shell', 'DeskFrame.swift')
const threadPose = resolve(scripts, '..', 'ios', 'TempCodeClient', 'Sources', 'TempCodeClient', 'Rendering', 'ThreadPose.swift')

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })
function scratch(prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

// ---- A fake Mac ----

const TYPES: Record<string, [string, string]> = {
  '13': ['iPad Pro 13-inch (M4)', 'com.apple.CoreSimulator.SimDeviceType.iPad-Pro-13-inch-M4-8GB'],
  '11': ['iPad Pro 11-inch (M4)', 'com.apple.CoreSimulator.SimDeviceType.iPad-Pro-11-inch-M4-8GB'],
  mini: ['iPad mini (A17 Pro)', 'com.apple.CoreSimulator.SimDeviceType.iPad-mini-A17-Pro']
}
const UDID: Record<string, string> = { '13': 'PAD-13-UDID', '11': 'PAD-11-UDID', mini: 'PAD-MINI-UDID' }

type World = {
  runtime?: string | null
  types?: string[]
  sims?: string[]
  hinge?: boolean
  xcodegen?: boolean
  /** hinge's posture after an orient: 'follow' takes the turn, 'stuck' stays portrait. */
  turn?: 'follow' | 'stuck'
}

/** An Xcode dir for the picker, a fake xcrun (a Python script reading world.json), hinge and xcodegen on PATH. */
function rig(w: World = {}) {
  const dir = scratch('tc-pad-check-')
  const apps = join(dir, 'Applications')
  mkdirSync(join(apps, 'Xcode.app', 'Contents', 'Developer'), { recursive: true })
  writeFileSync(join(apps, 'Xcode.app', 'Contents', 'version.plist'),
    '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleShortVersionString</key><string>27.1</string><key>ProductBuildVersion</key><string>27A9275</string></dict></plist>')
  const bin = join(dir, 'bin')
  const container = join(dir, 'container')
  mkdirSync(bin)
  mkdirSync(join(container, 'Documents'), { recursive: true })
  const runtime = w.runtime === undefined ? '27.0' : w.runtime
  writeFileSync(join(dir, 'world.json'), JSON.stringify({
    runtime, types: (w.types ?? ['13', '11', 'mini']).map((s) => TYPES[s]), sims: w.sims ?? ['13', '11', 'mini'],
    names: Object.fromEntries(Object.keys(UDID).map((s) => [`Docket Pad ${s}`, s])), udid: UDID, container
  }))
  const xcrun = join(bin, 'xcrun')
  writeFileSync(xcrun, `#!/usr/bin/env python3
import json, os, sys
here = ${JSON.stringify(dir)}
w = json.load(open(os.path.join(here, 'world.json')))
open(os.path.join(here, 'calls.log'), 'a').write(' '.join(sys.argv[1:]) + '\\n')
a = sys.argv[1:]
rt = 'com.apple.CoreSimulator.SimRuntime.iOS-' + (w['runtime'] or '').replace('.', '-')
def made(size): return size in w['sims'] or os.path.exists(os.path.join(here, 'made-' + size))
if a == ['simctl', 'list', 'runtimes', '-j']:
    rows = [{'identifier': rt, 'version': w['runtime'], 'platform': 'iOS', 'isAvailable': True}] if w['runtime'] else []
    rows.append({'identifier': 'com.apple.CoreSimulator.SimRuntime.iOS-27-1', 'version': '27.1', 'platform': 'iOS', 'isAvailable': True})
    print(json.dumps({'runtimes': rows}))
elif a == ['simctl', 'list', 'devicetypes', '-j']:
    print(json.dumps({'devicetypes': [{'name': n, 'identifier': i} for n, i in w['types']]}))
elif a == ['simctl', 'list', 'devices', '-j']:
    rows = [{'name': 'Docket Pad ' + s, 'udid': w['udid'][s], 'state': 'Shutdown', 'isAvailable': True} for s in w['udid'] if made(s)]
    print(json.dumps({'devices': {rt: rows, 'com.apple.CoreSimulator.SimRuntime.iOS-27-1': [{'name': 'iPhone 17 Pro', 'udid': 'X', 'state': 'Shutdown'}]}}))
elif a[:2] == ['simctl', 'create'] and len(a) == 5:
    open(os.path.join(here, 'made-' + w['names'][a[2]]), 'w').close()
    print(w['udid'][w['names'][a[2]]])
elif a[:2] == ['simctl', 'get_app_container']:
    print(w['container'])
else:
    sys.stderr.write('fake xcrun: ' + ' '.join(a) + '\\n'); sys.exit(1)
`)
  chmodSync(xcrun, 0o755)
  if (w.hinge ?? true) {
    // orient remembers the orientation (or not, when stuck); posture reads it back as hinge prints it.
    writeFileSync(join(bin, 'hinge'), `#!/bin/bash
echo "hinge $*" >> "${dir}/calls.log"
[ "$1" = --version ] && { echo 0.2.1; exit 0; }
case "$3" in
  orient) [ "${w.turn ?? 'follow'}" = follow ] && echo "$4" > "${dir}/orientation"; echo "this simulator reports no hinge" ;;
  posture) echo "posture: none"; echo "orientation: $(cat "${dir}/orientation" 2>/dev/null || echo portrait)" ;;
esac
`)
    chmodSync(join(bin, 'hinge'), 0o755)
  }
  if (w.xcodegen ?? true) {
    writeFileSync(join(bin, 'xcodegen'), '#!/bin/sh\n')
    chmodSync(join(bin, 'xcodegen'), 0o755)
  }
  const { DEVELOPER_DIR: _dropped, TC_SIM_UDID: _udid, TC_DUO_POSE: _pose, TC_PAD: _pad, ...base } = process.env
  const env = { ...base, PATH: `${bin}:/usr/bin:/bin`, TC_XCODE_APPS_DIR: apps, TC_PAD_CHECK_XCRUN: xcrun, TC_PAD_NO_WAIT: '1' }
  const calls = () => (existsSync(join(dir, 'calls.log')) ? readFileSync(join(dir, 'calls.log'), 'utf8') : '')
  return { dir, bin, container, env, calls }
}

function preflight(w: World, args: string[] = []) {
  const r = rig(w)
  const done = spawnSync('bash', [check, ...args], { encoding: 'utf8', env: r.env })
  return { status: done.status, lines: done.stdout.trim().split('\n'), out: done.stdout, err: done.stderr.trim(), calls: r.calls() }
}

// Each case spawns python several times: generous under a loaded gate.
describe('scripts/ios-pad-check.sh', { timeout: 60_000 }, () => {
  it('every item present: ten ok lines with each udid, exit 0, nothing booted', () => {
    const r = preflight({})
    expect(r.status).toBe(0)
    expect(r.lines).toHaveLength(10)
    expect(r.lines.every((l) => l.startsWith('ok '))).toBe(true)
    expect(r.lines[0]).toContain('xcode: Xcode.app 27.1 27A9275')
    expect(r.lines[1]).toContain('runtime: 27.0 (com.apple.CoreSimulator.SimRuntime.iOS-27-0)')
    expect(r.lines[2]).toContain('device type: iPad Pro 13-inch (M4) (com.apple.CoreSimulator.SimDeviceType.iPad-Pro-13-inch-M4-8GB)')
    expect(r.lines[4]).toContain('device type: iPad mini (A17 Pro)')
    expect(r.lines[5]).toContain('simulator: Docket Pad 13 PAD-13-UDID (Shutdown)')
    expect(r.lines[6]).toContain('simulator: Docket Pad 11 PAD-11-UDID (Shutdown)')
    expect(r.lines[7]).toContain('simulator: Docket Pad mini PAD-MINI-UDID (Shutdown)')
    expect(r.lines[8]).toContain('hinge: 0.2.1')
    expect(r.calls).not.toMatch(/boot|shutdown|erase/)
  })

  it('only 27.1 (no iPad there): the runtime is missing and so is every simulator', () => {
    const r = preflight({ runtime: null })
    expect(r.status).toBe(2)
    expect(r.lines[1]).toMatch(/^MISSING  runtime: no iOS 27\.0 simulator runtime \(27\.1 has no iPad\); run: DEVELOPER_DIR=/)
    expect(r.lines[1]).toContain('xcodebuild -downloadPlatform iOS -buildVersion 27.0')
    expect(r.lines.filter((l) => l.startsWith('MISSING  simulator:'))).toHaveLength(3)
    expect(r.lines[5]).toContain('no "Docket Pad 13" on an iOS 27.0 runtime')
  })

  it('a device type missing is named, and --create cannot make its simulator', () => {
    const r = preflight({ types: ['13', '11'], sims: [] }, ['--create'])
    expect(r.status).toBe(2)
    expect(r.lines[4]).toBe('MISSING  device type: iPad mini (A17 Pro) is not listed (install the iOS 27.0 simulator runtime)')
    expect(r.lines).toContain('created  simulator: Docket Pad 13 on com.apple.CoreSimulator.SimRuntime.iOS-27-0')
    expect(r.lines.some((l) => l.startsWith('created  simulator: Docket Pad mini'))).toBe(false)
    expect(r.lines.find((l) => l.includes('Docket Pad mini'))).toContain('run: scripts/ios-pad-check.sh --create')
  })

  it('--create makes the three missing simulators once, on 27.0, and reports their udids', () => {
    const r = preflight({ sims: ['11'] }, ['--create'])
    expect(r.status).toBe(0)
    expect(r.lines.filter((l) => l.startsWith('created'))).toEqual([
      'created  simulator: Docket Pad 13 on com.apple.CoreSimulator.SimRuntime.iOS-27-0',
      'created  simulator: Docket Pad mini on com.apple.CoreSimulator.SimRuntime.iOS-27-0'
    ])
    expect(r.calls).toContain('simctl create Docket Pad 13 com.apple.CoreSimulator.SimDeviceType.iPad-Pro-13-inch-M4-8GB com.apple.CoreSimulator.SimRuntime.iOS-27-0')
    expect(r.calls).not.toContain('simctl create Docket Pad 11')
    expect(r.lines).toContain('ok       simulator: Docket Pad mini PAD-MINI-UDID (Shutdown)')
    // Without --create nothing is made.
    expect(preflight({ sims: [] }).calls).not.toContain('simctl create')
  })

  it('hinge and xcodegen missing are named with their fix', () => {
    const r = preflight({ hinge: false, xcodegen: false })
    expect(r.status).toBe(2)
    expect(r.lines[8]).toBe('MISSING  hinge: not on PATH; run: brew install artemnovichkov/tap/hinge')
    expect(r.lines[9]).toBe('MISSING  xcodegen: not on PATH; run: brew install xcodegen')
  })

  it('--udid prints one udid alone; a missing simulator or a bad size is exit 2', () => {
    const r = preflight({}, ['--udid', 'mini'])
    expect(r.status).toBe(0)
    expect(r.out).toBe('PAD-MINI-UDID\n')
    expect(r.calls).not.toMatch(/boot|create/)
    const gone = preflight({ sims: ['13'] }, ['--udid', '11'])
    expect(gone.status).toBe(2)
    expect(gone.out).toBe('')
    expect(gone.err).toBe('ios-pad-check: no "Docket Pad 11" on iOS 27.0; run: scripts/ios-pad-check.sh --create')
    expect(preflight({ runtime: null }, ['--udid', '13']).err).toBe('ios-pad-check: no iOS 27.0 simulator runtime')
    expect(preflight({}, ['--udid', 'air']).status).toBe(2)
    expect(preflight({}, ['--udid']).status).toBe(2)
    expect(preflight({}, ['--nope']).status).toBe(2)
  })
})

// ---- ios-pad-set.sh, sourced ----

/** Sources the set file in bash with the rig's PATH and runs `body`. */
function sourced(body: string, env: Record<string, string> = {}, w: World = {}) {
  const r = rig(w)
  const out = join(r.dir, 'out')
  const done = spawnSync('bash', ['-c', `set -u; source "${setLib}"; ${body}`], {
    encoding: 'utf8', env: { ...r.env, OUT: out, BUNDLE: 'dev.landon.tempcode.ios', ...env }
  })
  return { status: done.status, out: done.stdout, err: done.stderr.trim(), calls: r.calls(), dir: r.dir, outDir: out, container: r.container }
}

const SIZES: Record<string, [string, string, number, number]> = {
  '13l': ['13', 'landscape-left', 1376, 1032], '13p': ['13', 'portrait', 1032, 1376],
  '11l': ['11', 'landscape-left', 1210, 834], '11p': ['11', 'portrait', 834, 1210],
  minil: ['mini', 'landscape-left', 1133, 744], minip: ['mini', 'portrait', 744, 1133]
}

type Row = { name: string; route: string; thread: string; segment: string; open: string; hooks: string; looks: string[]; expect: string; what: string }
function setRows(): Row[] {
  const r = sourced('printf "%s\\n" "${PAD_SET[@]}"')
  expect(r.status).toBe(0)
  return r.out.trim().split('\n').map((line) => {
    const f = line.split('|')
    expect(f).toHaveLength(9)
    return { name: f[0], route: f[1], thread: f[2], segment: f[3], open: f[4], hooks: f[5], looks: f[6].split(' '), expect: f[7], what: f[8] }
  })
}

describe('scripts/lib/ios-pad-set.sh', { timeout: 60_000 }, () => {
  it('bash -n is clean and sourcing it runs nothing', () => {
    expect(spawnSync('bash', ['-n', setLib]).status).toBe(0)
    expect(spawnSync('bash', ['-n', check]).status).toBe(0)
    const r = sourced('true')
    expect(r.status).toBe(0)
    expect(r.out).toBe('')
    expect(r.calls).toBe('')
  })

  it('uses nothing the Mac\'s bash 3.2 lacks', () => {
    const text = (readFileSync(setLib, 'utf8') + readFileSync(check, 'utf8')).split('\n').filter((l) => !l.trimStart().startsWith('#')).join('\n')
    expect(text).not.toMatch(/declare -A|local -A|mapfile|readarray|\$\{[A-Za-z_]+(,,|\^\^)\}|\|&|&>>|coproc/)
  })

  it.each(Object.entries(SIZES))('pad_resolve %s: the simulator, the turn, the window and its folder', (size, [sim, orient, w, h]) => {
    const r = sourced('pad_resolve; echo "$PAD|$PAD_SIM|$PAD_ORIENT|$PAD_W|$PAD_H|$PAD_SHOTS|$TC_SIM_UDID"', { TC_PAD: size })
    expect(r.status).toBe(0)
    expect(r.out.trim()).toBe(`${size}|${sim}|${orient}|${w}|${h}|shots/${size}|${UDID[sim]}`)
    expect(r.calls).toContain('simctl list devices -j')
    expect(r.calls).not.toMatch(/boot/)
  })

  it('pad_resolve keeps a given TC_SIM_UDID and asks nothing; no TC_PAD is no axis', () => {
    const given = sourced('pad_resolve; echo "$PAD $TC_SIM_UDID"', { TC_PAD: '13l', TC_SIM_UDID: 'MINE' })
    expect(given.out.trim()).toBe('13l MINE')
    expect(given.calls).toBe('')
    const none = sourced('pad_resolve; echo "[$PAD]"')
    expect(none.status).toBe(0)
    expect(none.out.trim()).toBe('[]')
  })

  it('pad_resolve refuses a bad size, a Duo pose beside it, and a size with no simulator', () => {
    const bad = sourced('pad_resolve', { TC_PAD: '12l' })
    expect(bad.status).toBe(2)
    expect(bad.err).toBe('ios-sim-proof: unknown TC_PAD 12l (13l 13p 11l 11p minil minip)')
    const duo = sourced('pad_resolve', { TC_PAD: '13p', TC_DUO_POSE: 'folded' })
    expect(duo.status).toBe(2)
    expect(duo.err).toBe('ios-sim-proof: TC_PAD=13p and TC_DUO_POSE=folded together: an iPad has no fold; drop one')
    expect(sourced('pad_resolve && echo "$PAD"', { TC_PAD: '13p', TC_DUO_POSE: 'none' }).out.trim()).toBe('13p')
    const gone = sourced('pad_resolve', { TC_PAD: 'minil' }, { sims: ['13'] })
    expect(gone.status).toBe(2)
    expect(gone.err).toContain('no simulator for TC_PAD=minil; run scripts/ios-pad-check.sh --create')
  })

  it('pad_turn turns with hinge and reads the turn back; a turn that does not take fails', () => {
    const ok = sourced('pad_resolve && pad_turn', { TC_PAD: '13l' })
    expect(ok.status).toBe(0)
    expect(ok.out).toContain('turned landscape-left')
    expect(ok.calls).toContain('hinge -d PAD-13-UDID orient landscape-left')
    expect(ok.calls).toContain('hinge -d PAD-13-UDID posture')
    const stuck = sourced('pad_resolve && pad_turn', { TC_PAD: '11l', TC_PAD_TURN_TRIES: '2' }, { turn: 'stuck' })
    expect(stuck.status).toBe(1)
    expect(stuck.err).toBe('ios-sim-proof: the turn to landscape-left did not take (hinge posture says portrait)')
    expect(stuck.calls.match(/posture/g)).toHaveLength(2)
  })

  it('pad_copy_report puts the launch\'s report beside the shot; none to copy is a failure', () => {
    const r = sourced('pad_resolve && echo "{\\"window\\":1}" > "$(xcrun simctl get_app_container x y data)/Documents/layout-report.json" && pad_copy_report panel-agents-light && cat "$OUT/shots/13l/layout/panel-agents-light.json" && pad_clear_report && pad_copy_report again', { TC_PAD: '13l' })
    expect(r.out).toContain('{"window":1}')
    expect(r.status).toBe(1)
    expect(r.err).toBe('ios-sim-proof: 13l/again: no layout report to copy')
    expect(existsSync(join(r.outDir, 'shots', '13l', 'layout', 'again.json'))).toBe(false)
  })

  it('the shot table: every shot the plan names, each once, light and dark, every hook value valid', () => {
    const rows = setRows()
    const names = rows.map((r) => r.name)
    expect(new Set(names).size).toBe(names.length)
    for (const want of ['panel-agents', 'panel-results', 'panel-changes', 'panel-notes', 'panel-shut', 'panel-absent', 'panel-guest',
      'orchestration', 'beside-diff-chat', 'beside-diff-board', 'beside-file', 'files-document', 'mail', 'conversation', 'settings',
      'pull-request', 'held-item', 'agent-detail', 'search', 'empty', 'inbox', 'inbox-faults']) expect(names).toContain(want)
    expect(rows.some((r) => r.looks.includes('a11y'))).toBe(true)
    const hookKeys = new Set(['TC_TEST_PANEL', 'TC_TEST_BESIDE', 'TC_TEST_WINDOW', 'TC_SIDEBAR', 'TC_ITEM', 'TC_WORK_VIEW', 'TC_FILES', 'TC_LIFE_FIXTURES', 'TC_PAD_INBOX', 'TC_PAD_WAIT'])
    const expectKeys: Record<string, RegExp> = {
      panel: /^(shown|shut|absent)$/, section: /^(agents|results|changes|notes)$/, sidebar: /^(shown|hidden|guest)$/,
      measure: /^(chat|page|document|mail|column)$/, beside: /^(diff|file)$/, reader: /^1$/, companion: /^beside$/, frame: /^(stack|split|desk)$/, framed: /^\d+x\d+$/
    }
    for (const r of rows) {
      expect(r.what.length, r.name).toBeGreaterThan(10)
      expect(r.route, r.name).toMatch(/^[a-z-]+$/)
      const framed = r.name.startsWith('framed-')
      expect(r.looks, r.name).toEqual(framed ? ['light'] : r.looks.includes('a11y') ? ['light', 'dark', 'a11y'] : ['light', 'dark'])
      const hooks = Object.fromEntries((r.hooks ? r.hooks.split(';') : []).map((kv) => { const i = kv.indexOf('='); return [kv.slice(0, i), kv.slice(i + 1)] }))
      for (const [k, v] of Object.entries(hooks)) {
        expect(hookKeys.has(k), `${r.name}: ${k}`).toBe(true)
        expect(v, `${r.name}: ${k}`).not.toBe('')
      }
      if (hooks.TC_TEST_PANEL) expect(hooks.TC_TEST_PANEL).toMatch(/^(agents|results|changes|notes|shut|comments)$/)
      if (hooks.TC_TEST_BESIDE) expect(hooks.TC_TEST_BESIDE).toMatch(/^(diff|file)$/)
      if (hooks.TC_SIDEBAR) expect(hooks.TC_SIDEBAR).toMatch(/^(shown|hidden|guest)$/)
      if (hooks.TC_PAD_INBOX) expect(hooks.TC_PAD_INBOX).toMatch(/^(healthy|faults)$/)
      // A row's wait on a note the app writes: <note>:<value>.
      if (hooks.TC_PAD_WAIT) expect(hooks.TC_PAD_WAIT).toMatch(/^[a-z.]+:[a-z0-9]+$/)
      expect(Boolean(hooks.TC_TEST_WINDOW), r.name).toBe(framed)
      if (framed) {
        expect(hooks.TC_TEST_WINDOW).toMatch(/^\d+x\d+$/)
        expect(r.expect).toContain(`framed=${hooks.TC_TEST_WINDOW}`)
      }
      for (const kv of r.expect.split(' ').filter(Boolean)) {
        const [k, v] = kv.split('=')
        expect(expectKeys[k], `${r.name}: ${k}`).toBeDefined()
        expect(v, `${r.name}: ${k}`).toMatch(expectKeys[k])
      }
      if (hooks.TC_TEST_PANEL && hooks.TC_TEST_PANEL !== 'shut' && r.expect.includes('section=')) expect(r.expect).toContain(`section=${hooks.TC_TEST_PANEL}`)
    }
    // The Inbox is seeded healthy everywhere but its one faults shot.
    expect(rows.filter((r) => r.hooks.includes('TC_PAD_INBOX=faults')).map((r) => r.name)).toEqual(['inbox-faults'])
    expect(rows.filter((r) => r.route === 'inbox').every((r) => r.hooks.includes('TC_PAD_INBOX='))).toBe(true)
    // The four framed widths: the desk's line and the line for both sides, each side of it.
    expect(rows.filter((r) => r.name.startsWith('framed-')).map((r) => r.name)).toEqual(['framed-999', 'framed-1000', 'framed-1119', 'framed-1120'])
  })

  it('a framed shot is taken only where the window holds it; every name once; the expectation file covers the cycles', () => {
    const wide = sourced('pad_resolve && pad_shot_names', { TC_PAD: '13l' }).out.trim().split('\n')
    expect(new Set(wide).size).toBe(wide.length)
    expect(wide.filter((n) => n.startsWith('framed-'))).toEqual(['framed-999-light', 'framed-1000-light', 'framed-1119-light', 'framed-1120-light'])
    expect(wide).toContain('orchestration-a11y')
    expect(wide).toContain('mail-dark')
    const upright = sourced('pad_resolve && pad_shot_names', { TC_PAD: '13p' }).out.trim().split('\n')
    expect(upright.filter((n) => n.startsWith('framed-'))).toEqual(['framed-999-light', 'framed-1000-light'])
    expect(sourced('pad_resolve && pad_shot_names', { TC_PAD: '11p' }).out).not.toContain('framed-')
    const file = sourced('pad_resolve && pad_expect_file "$OUT.tsv" && cat "$OUT.tsv"', { TC_PAD: '13l' }).out.trim().split('\n')
    expect(file).toHaveLength(wide.length + 6)
    expect(file).toContain('panel-agents-dark\tpanel=shown section=agents measure=chat')
    expect(file).toContain('cycle-turn-2\tturned=1 panel=shown section=agents')
    expect(file).toContain('search-light\t')
  })

  it('pad_shots drives the proof\'s own helpers: the theme, the text size, the hooks for one launch, the copy', () => {
    const body = `
      look() { echo "look $1"; }
      textsize() { echo "size $1"; }
      shoot() { echo "shoot $1|$2|$3|$4|$5|panel=\${TC_TEST_PANEL:-}|files=\${TC_FILES:-}|window=\${TC_TEST_WINDOW:-}"; echo '{}' > "${'$'}(xcrun simctl get_app_container a b data)/Documents/layout-report.json"; }
      pad_resolve && pad_shots shoot look textsize; echo "after panel=\${TC_TEST_PANEL:-unset}"; ls "$OUT/shots/13p/layout" | wc -l`
    const r = sourced(body, { TC_PAD: '13p' })
    expect(r.status).toBe(0)
    const lines = r.out.trim().split('\n')
    expect(lines).toContain('shoot panel-agents-light|thread|Find the slow query|chat||panel=agents|files=|window=')
    expect(lines).toContain('shoot files-document-dark|work-view||||panel=comments|files=@folder/Regional trip/Travel memo.tcdoc|window=')
    expect(lines).toContain('shoot framed-1000-light|thread|Find the slow query|chat||panel=agents|files=|window=1000x744')
    expect(lines.some((l) => l.startsWith('shoot framed-1120'))).toBe(false)
    // The a11y look: light, the largest size, the shot, then the size back.
    const at = lines.indexOf('shoot orchestration-a11y|thread|Ship the iOS thread screens|||panel=|files=|window=')
    expect(lines.slice(at - 2, at + 2)).toEqual(['look light', 'size a11y', lines[at], 'size large'])
    expect(lines.at(-2)).toBe('after panel=unset')
    const shots = lines.filter((l) => l.startsWith('shoot ')).length
    expect(Number(lines.at(-1))).toBe(shots)
  })

  it('pad_verdict holds every shot the set names: none taken is a failure for each, written beside the shots', () => {
    const r = sourced('pad_resolve && mkdir -p "$OUT/shots/11l/layout" && pad_verdict; echo "rc=$?"', { TC_PAD: '11l' })
    expect(r.out).toContain('PAD FAIL panel-agents-light report: none want a layout report (the set names this shot)')
    expect(r.out).toContain('PAD FAIL cycle-turn-2 report: none')
    expect(r.out).toContain('rc=1')
    expect(readFileSync(join(r.outDir, 'shots', '11l', 'pad-check.txt'), 'utf8')).toMatch(/pad 11l: 0 PASS, \d+ FAIL/)
  })

  describe('TC_PAD_ROWS', () => {
    const rows = (env: Record<string, string> = {}) => sourced('pad_resolve && pad_shot_names', { TC_PAD: '13l', ...env }).out.trim().split('\n')

    it('unset, empty or blank runs the whole set and both cycles', () => {
      const whole = rows()
      expect(whole.length).toBeGreaterThan(50)
      expect(rows({ TC_PAD_ROWS: '' })).toEqual(whole)
      expect(rows({ TC_PAD_ROWS: '  ' })).toEqual(whole)
      const r = sourced('pad_resolve && pad_picked cycle-turn && pad_picked cycle-panel && pad_picked search && echo all; pad_expect_file "$OUT.tsv"; wc -l < "$OUT.tsv" | tr -d "[:space:]"', { TC_PAD: '13l', TC_PAD_ROWS: '' })
      expect(r.out.trim().split('\n')).toEqual(['all', String(whole.length + 6)])
    })

    it('two names shoot those two rows in each of their looks, and no cycle', () => {
      expect(rows({ TC_PAD_ROWS: 'orchestration  search' })).toEqual(['orchestration-light', 'orchestration-dark', 'orchestration-a11y', 'search-light', 'search-dark'])
      const r = sourced(`
        look() { :; }; textsize() { :; }
        shoot() { echo "shoot $1"; echo '{}' > "$(xcrun simctl get_app_container a b data)/Documents/layout-report.json"; }
        pad_resolve && pad_shots shoot look textsize
        pad_picked cycle-turn || echo no-turn; pad_picked cycle-panel || echo no-panel
        pad_expect_file "$OUT.tsv"; cut -f1 "$OUT.tsv"`, { TC_PAD: '13p', TC_PAD_ROWS: 'search empty' })
      expect(r.status).toBe(0)
      expect(r.out.trim().split('\n')).toEqual([
        'shoot search-light', 'shoot search-dark', 'shoot empty-light', 'shoot empty-dark', 'no-turn', 'no-panel',
        'search-light', 'search-dark', 'empty-light', 'empty-dark'
      ])
    })

    it('a cycle named alone runs that cycle and shoots no row; its stops are the only ones judged', () => {
      expect(rows({ TC_PAD_ROWS: 'cycle-panel' })).toEqual([''])
      const r = sourced('pad_resolve && pad_picked cycle-panel && ! pad_picked cycle-turn && echo only-panel; pad_expect_file "$OUT.tsv"; cut -f1 "$OUT.tsv"', { TC_PAD: '13l', TC_PAD_ROWS: 'cycle-panel' })
      expect(r.out.trim().split('\n')).toEqual(['only-panel', 'cycle-panel-1', 'cycle-panel-2', 'cycle-panel-3'])
      const both = sourced('pad_resolve && pad_expect_file "$OUT.tsv"; cut -f1 "$OUT.tsv"', { TC_PAD: '13l', TC_PAD_ROWS: 'cycle-turn mail' }).out.trim().split('\n')
      expect(both).toEqual(['mail-light', 'mail-dark', 'cycle-turn-1', 'cycle-turn-2', 'cycle-turn-3'])
    })

    it('an unknown name is refused before any launch: one line, exit 2, no simulator asked', () => {
      const r = sourced('pad_resolve', { TC_PAD: '13l', TC_PAD_ROWS: 'search panel-agnets mail nope' })
      expect(r.status).toBe(2)
      expect(r.out).toBe('')
      expect(r.err.split('\n')).toHaveLength(1)
      expect(r.err).toContain('unknown TC_PAD_ROWS name(s): panel-agnets nope')
      expect(r.calls).toBe('')
      // Without TC_PAD there is no pad axis to name rows of.
      expect(sourced('pad_resolve && echo fine', { TC_PAD_ROWS: 'nope' }).out.trim()).toBe('fine')
    })

    it('a selection that expands to no shot and no cycle at this size is refused before any launch', () => {
      // framed-1120 needs a window of 1,120 and the 13-inch upright is 1,032 wide.
      const r = sourced('pad_resolve', { TC_PAD: '13p', TC_PAD_ROWS: 'framed-1120' })
      expect(r.status).toBe(2)
      expect(r.err.split('\n')).toHaveLength(1)
      expect(r.err).toContain('TC_PAD_ROWS framed-1120 names no shot and no cycle at TC_PAD=13p')
      expect(r.calls).toBe('')
      // With one row it can shoot, or a cycle, the selection stands; on the landscape the framed row fits.
      expect(sourced('pad_resolve && pad_shot_names', { TC_PAD: '13p', TC_PAD_ROWS: 'framed-1120 search' }).out.trim().split('\n')).toEqual(['search-light', 'search-dark'])
      expect(sourced('pad_resolve && pad_shot_names', { TC_PAD: '13p', TC_PAD_ROWS: 'framed-1120 cycle-turn' }).status).toBe(0)
      expect(sourced('pad_resolve && pad_shot_names', { TC_PAD: '13l', TC_PAD_ROWS: 'framed-1120' }).out.trim()).toBe('framed-1120-light')
    })

    it('the verdict fails only the rows the run named', () => {
      const r = sourced('pad_resolve && mkdir -p "$OUT/shots/13l/layout" && pad_verdict; echo "rc=$?"', { TC_PAD: '13l', TC_PAD_ROWS: 'search cycle-turn' })
      expect(r.out).toContain('PAD FAIL search-light report: none')
      expect(r.out).toContain('PAD FAIL cycle-turn-3 report: none')
      expect(r.out).not.toContain('mail-light')
      expect(r.out).not.toContain('cycle-panel')
      expect(r.out).toContain('pad 13l: 0 PASS, 5 FAIL')
      expect(r.out).toContain('rc=1')
    })

    it('the proof runs a cycle only when it is named', () => {
      const proof = readFileSync(resolve(scripts, 'ios-sim-proof.sh'), 'utf8')
      expect(proof).toContain('if pad_cycle_runs cycle-turn; then pad_turn_cycle launch_app snap control || failed=1; fi')
      expect(proof).toContain('if pad_cycle_runs cycle-panel; then pad_panel_cycle launch_app snap control pad_press || failed=1; fi')
    })
  })

  describe('a row that waits on a note of the app', () => {
    // The proof's own launch and snap, as fakes: each launch writes the report the attempt's script says, and logs itself.
    const body = (attempts: string, want = '', hooks = '', launchRc = '0') => `
      docs="$(xcrun simctl get_app_container a b data)/Documents"
      n=0
      IFS='|' read -ra A <<< '${attempts}'
      launch() { n=$((n + 1)); echo "launch $n $*"; [ -f "$docs/layout-report.json" ] && echo "STALE report at launch $n"
        i=$((n - 1)); [ "$i" -lt "\${#A[@]}" ] || i=$((\${#A[@]} - 1))
        printf '{"notes":{%s}}' "\${A[$i]}" > "$docs/layout-report.json"; return ${launchRc}; }
      snap() { echo "snap $1"; }
      echo '{"notes":{"old":"report"}}' > "$docs/layout-report.json"
      ${hooks}
      pad_resolve && pad_launch_wait launch snap "$1" thread "Why" chat "" ; rc=$?
      echo "rc=$rc"`
    const run = (script: string, env: Record<string, string> = {}) => sourced(script.replace('"$1"', 'row-light'), { TC_PAD: '13l', ...env })

    it('parses <note>:<value> with both parts non-empty, and holds every row of the set to it', () => {
      const ok = sourced('pad_wait_parse "reader.ready:1" && echo "$PAD_WAIT_NOTE|$PAD_WAIT_VALUES"; pad_wait_parse "beside:diff file pushed" && echo "$PAD_WAIT_NOTE|$PAD_WAIT_VALUES"')
      expect(ok.out.trim().split('\n')).toEqual(['reader.ready|1', 'beside|diff file pushed'])
      for (const bad of ['reader.ready', ':1', 'reader.ready:', 'reader.ready:  ', 'reader ready:1', '']) {
        expect(sourced(`pad_wait_parse '${bad}' && echo parsed`).out, bad).toBe('')
      }
      for (const row of setRows()) {
        const spec = row.hooks.split(';').find((kv) => kv.startsWith('TC_PAD_WAIT='))
        if (spec) expect(sourced(`pad_wait_parse '${spec.slice('TC_PAD_WAIT='.length)}' && echo ok`).out.trim(), row.name).toBe('ok')
        // A beside row has its wait without writing one: the terminal values.
        if (row.hooks.includes('TC_TEST_BESIDE=')) expect(sourced('pad_resolve && TC_TEST_BESIDE=diff pad_waits_for', { TC_PAD: '13l' }).out.trim()).toBe('beside diff file pushed none')
      }
    })

    it('a malformed TC_PAD_WAIT fails the row before any launch', () => {
      const r = run(body('', '', 'export TC_PAD_WAIT=reader.ready'), {})
      expect(r.out).toContain('rc=2')
      expect(r.out).not.toContain('launch 1')
      expect(r.err).toContain("TC_PAD_WAIT 'reader.ready' is not <note>:<value>")
    })

    it('a wait that comes at once is one launch, a pass, one shot; the last process is stopped and the old report cleared first', () => {
      const r = run(body('"beside":"file","item.ready":"1"', '', 'export TC_TEST_BESIDE=file'))
      expect(r.out).toContain('launch 1 thread Why chat')
      expect(r.out).not.toContain('launch 2')
      expect(r.out).not.toContain('STALE')
      expect(r.out).toContain('snap row-light')
      expect(r.out).toContain('rc=0')
      expect(r.calls).toContain(`simctl terminate PAD-13-UDID dev.landon.tempcode.ios`)
    })

    it('pushed and none are terminal answers for a beside row; pending never is', () => {
      expect(run(body('"beside":"pushed"', '', 'export TC_TEST_BESIDE=diff')).out).toContain('rc=0')
      expect(run(body('"beside":"none","item.ready":"1"', '', 'export TC_TEST_BESIDE=file')).out).toContain('rc=0')
      const r = run(body('"beside":"pending"', '', 'export TC_TEST_BESIDE=diff'))
      expect(r.out).toContain('launch 2')
      expect(r.out).toContain('rc=1')
    })

    it('a wait that fails twice fails the row, and the final screenshot is still taken as evidence', () => {
      const r = run(body('"reader.ready":"0"', '', 'export TC_PAD_WAIT=reader.ready:1'))
      expect(r.out.match(/^launch \d/gm)).toHaveLength(2)
      expect(r.out).toContain('snap row-light')
      expect(r.out).toContain('rc=1')
      expect(r.err).toContain('the notes did not come: reader.ready')
      expect(r.err).toContain('13l/row-light: FAILED: never read reader.ready (launched twice)')
    })

    it('a launch that fails is a failed attempt: twice, the row fails and its shot is kept', () => {
      const r = run(body('"reader.ready":"1"', '', 'export TC_PAD_WAIT=reader.ready:1', '1'))
      expect(r.out.match(/^launch \d/gm)).toHaveLength(2)
      expect(r.out).toContain('snap row-light')
      expect(r.out).toContain('rc=1')
      expect(r.err).toContain('the launch failed')
    })

    it('a second attempt that lands passes; each attempt resets the row\'s panel preferences and stops the old process', () => {
      const r = run(body('"reader.ready":"0"|"reader.ready":"1"', '', 'export TC_PAD_WAIT=reader.ready:1'))
      expect(r.out.match(/^launch \d/gm)).toHaveLength(2)
      expect(r.out).toContain('rc=0')
      expect(r.out).not.toContain('STALE')
      expect(r.calls.match(/defaults delete dev.landon.tempcode.ios desk.panel.shown/g)).toHaveLength(2)
      expect(r.calls.match(/simctl terminate/g)).toHaveLength(2)
    })

    it('a wait for a layout this size cannot hold is not made: the panel waits only in the desk', () => {
      const wait = (size: string) => sourced('pad_resolve && TC_PAD_WAIT=panel.section:results pad_waits_for; echo "rc=$?"', { TC_PAD: size })
      expect(wait('13l').out.trim().split('\n')).toEqual(['panel.section results', 'rc=0'])
      expect(wait('13p').out).toContain('panel.section results')
      for (const small of ['11p', 'minip']) expect(wait(small).out.trim(), small).toBe('rc=0')
      // The reader releases its notes outside the desk: its readiness waits in the desk alone.
      expect(sourced('pad_resolve && TC_PAD_WAIT=reader.ready:1 pad_waits_for', { TC_PAD: 'minip' }).out.trim()).toBe('')
      expect(sourced('pad_resolve && TC_PAD_WAIT=reader.ready:1 pad_waits_for', { TC_PAD: '13p' }).out.trim()).toBe('reader.ready 1')
      // pad_launch_wait says so with its own status, 3, and shoots nothing itself.
      const r = sourced('pad_resolve; launch() { echo launched; }; snap() { echo snapped; }; TC_PAD_WAIT=panel.section:results pad_launch_wait launch snap n r t s o; echo "rc=$?"', { TC_PAD: '11p' })
      expect(r.out.trim()).toBe('rc=3')
    })

    it('the proof\'s pad_shot is the lib\'s wait, and an unknown TC_PAD_MAIL is refused', () => {
      const proof = readFileSync(resolve(scripts, 'ios-sim-proof.sh'), 'utf8')
      expect(proof).toContain('pad_launch_wait launch_app snap "$@" || rc=$?')
      expect(proof).not.toMatch(/^pad_wait_note\(\)/m)
      const r = sourced('pad_resolve', { TC_PAD: '13l', TC_PAD_MAIL: 'soon' })
      expect(r.status).toBe(2)
      expect(r.err).toBe('ios-sim-proof: unknown TC_PAD_MAIL soon (legacy hosted)')
      expect(sourced('pad_resolve && echo ok', { TC_PAD: '13l', TC_PAD_MAIL: 'hosted' }).out.trim()).toBe('ok')
    })
  })

  describe('a size under 1,000 pt is a split: no desk, so no desk-only rows, expectations or waits', () => {
    const names = (size: string, env: Record<string, string> = {}) => sourced('pad_resolve && pad_shot_names', { TC_PAD: size, ...env }).out.trim().split('\n')
    const expectOf = (size: string) => {
      const lines = sourced('pad_resolve && pad_expect_file "$OUT.tsv" && cat "$OUT.tsv"', { TC_PAD: size }).out.trim().split('\n')
      return Object.fromEntries(lines.map((l) => { const i = l.indexOf('\t'); return [l.slice(0, i), l.slice(i + 1)] })) as Record<string, string>
    }

    it.each(['11p', 'minip'])('%s: no beside row, no cycle, no panel or reader expectation; the split\'s own rows are still shot and judged', (size) => {
      const shot = names(size)
      expect(shot.some((n) => n.startsWith('beside-'))).toBe(false)
      for (const kept of ['panel-agents-light', 'orchestration-a11y', 'files-document-dark', 'mail-light', 'settings-light', 'search-dark', 'empty-light']) expect(shot, kept).toContain(kept)
      const want = expectOf(size)
      expect(Object.keys(want).some((k) => k.startsWith('beside-') || k.startsWith('cycle-'))).toBe(false)
      // Each kept row loses only what the desk meets: the panel, its section, the guest, the reader; measures stay.
      expect(want['panel-agents-light']).toBe('measure=chat')
      expect(want['panel-shut-dark']).toBe('measure=chat')
      expect(want['panel-guest-light']).toBe('')
      expect(want['orchestration-light']).toBe('')
      expect(want['files-document-light']).toBe('')
      expect(want['settings-light']).toBe('measure=page')
      expect(want['mail-dark']).toBe('measure=mail')
      expect(Object.keys(want)).toHaveLength(shot.length)
    })

    it('the set prints one line naming what it skipped, and nothing at a size with a desk', () => {
      const line = sourced('pad_resolve && pad_skipped_line', { TC_PAD: '11p' })
      expect(line.out.trim().split('\n')).toHaveLength(1)
      expect(line.out).toContain('11p is a split (834 pt, under 1000)')
      expect(line.out).toContain('skipped rows: beside-diff-chat beside-diff-board beside-file beside-file-shut; cycles: cycle-turn cycle-panel;')
      expect(line.out).toContain('desk-only expectations dropped from:')
      expect(line.out).toContain('files-document')
      expect(sourced('pad_resolve && pad_skipped_line', { TC_PAD: '13p' }).out).toBe('')
      expect(sourced('pad_resolve && pad_skipped_line', { TC_PAD: '11l' }).out).toBe('')
      // Named rows only: the line names what the run would have taken.
      expect(sourced('pad_resolve && pad_skipped_line', { TC_PAD: 'minip', TC_PAD_ROWS: 'beside-file search' }).out).toContain('skipped rows: beside-file; cycles: none;')
    })

    it('the desk keeps all of it: every beside row, both cycles, the panel and reader expectations', () => {
      for (const size of ['13p', '11l', 'minil']) {
        expect(names(size).filter((n) => n.startsWith('beside-')), size).toHaveLength(8)
        const want = expectOf(size)
        expect(want['panel-agents-light'], size).toBe('panel=shown section=agents measure=chat')
        expect(want['files-document-light'], size).toBe('reader=1 companion=beside')
        expect(want['cycle-turn-1'], size).toBe('panel=shown section=agents')
        expect(want['cycle-panel-2'], size).toBe('panel=shut')
      }
      expect(sourced('pad_resolve && pad_cycle_runs cycle-turn && pad_cycle_runs cycle-panel && echo both', { TC_PAD: '11l' }).out.trim()).toBe('both')
      expect(sourced('pad_resolve && pad_cycle_runs cycle-turn || echo no', { TC_PAD: 'minip' }).out.trim()).toBe('no')
    })

    it('the shoot loop takes none of the omitted rows, and no wait is made for a desk-only note', () => {
      const r = sourced(`
        look() { :; }; textsize() { :; }
        shoot() { echo "shoot $1"; echo '{}' > "$(xcrun simctl get_app_container a b data)/Documents/layout-report.json"; }
        pad_resolve && pad_shots shoot look textsize`, { TC_PAD: '11p' })
      const shot = r.out.trim().split('\n').filter((l) => l.startsWith('shoot '))
      expect(shot.some((l) => l.includes('beside-'))).toBe(false)
      expect(shot).toContain('shoot files-document-light')
      const wait = (env: string) => sourced(`pad_resolve && ${env} pad_waits_for; echo "rc=$?"`, { TC_PAD: '11p' }).out.trim()
      expect(wait('TC_TEST_BESIDE=diff')).toBe('rc=0')
      expect(wait('TC_TEST_BESIDE=file')).toContain('item.ready 1')
      expect(wait('TC_PAD_WAIT=reader.ready:1')).toBe('rc=0')
      // The files-document row is shot plainly there: pad_launch_wait has no wait to make.
      const plain = sourced('pad_resolve; launch() { echo launched; }; snap() { echo snapped; }; TC_PAD_WAIT=reader.ready:1 pad_launch_wait launch snap n r t s o; echo "rc=$?"', { TC_PAD: 'minip' })
      expect(plain.out.trim()).toBe('rc=3')
    })

    it('a selection of desk-only rows alone at a split is refused before any launch', () => {
      for (const named of ['beside-file', 'cycle-turn', 'cycle-panel beside-diff-chat']) {
        const r = sourced('pad_resolve', { TC_PAD: '11p', TC_PAD_ROWS: named })
        expect(r.status, named).toBe(2)
        expect(r.err.split('\n'), named).toHaveLength(1)
        expect(r.err).toContain('names no shot and no cycle at TC_PAD=11p')
      }
      expect(sourced('pad_resolve && echo ok', { TC_PAD: '11p', TC_PAD_ROWS: 'beside-file settings' }).out.trim()).toBe('ok')
    })
  })

  describe('a pushed or file row waits for its own evidence', () => {
    const waits = (size: string, env: string) => sourced(`pad_resolve && ${env} pad_waits_for`, { TC_PAD: size }).out.trim().split('\n')

    it('a diff with no room to stand is the push: it waits for the pushed page\'s notes; with room it does not', () => {
      expect(waits('13p', 'TC_TEST_BESIDE=diff')).toEqual(['beside diff file pushed none', 'pushed.diff *', 'pushed.panel changes'])
      expect(waits('13l', 'TC_TEST_BESIDE=diff')).toEqual(['beside diff file pushed none'])
      // The panel shut leaves 1,032: the pane fits, so no push to wait for.
      expect(waits('13p', 'TC_TEST_PANEL=shut TC_TEST_BESIDE=diff')).toEqual(['beside diff file pushed none'])
    })

    it('a file waits for the Item page\'s file to have loaded, pane or page', () => {
      for (const size of ['13l', '13p']) expect(waits(size, 'TC_TEST_BESIDE=file'), size).toEqual(['beside diff file pushed none', 'item.ready 1'])
    })

    const row = (attempts: string, hooks: string) => sourced(`
      docs="$(xcrun simctl get_app_container a b data)/Documents"
      IFS='~' read -ra A <<< '${attempts}'
      n=0
      launch() { n=$((n + 1)); i=$((n - 1)); [ "$i" -lt "\${#A[@]}" ] || i=$((\${#A[@]} - 1)); printf '{"notes":{%s}}' "\${A[$i]}" > "$docs/layout-report.json"; }
      snap() { echo "snap $1"; }
      ${hooks}
      pad_resolve && pad_launch_wait launch snap row-light thread Why chat ""; echo "rc=$?"`, { TC_PAD: '13p' })

    it('a pushed row whose report holds only the thread\'s beside=pushed fails; with the page\'s notes it passes', () => {
      const thread = row('"beside":"pushed"', 'export TC_TEST_BESIDE=diff')
      expect(thread.out).toContain('rc=1')
      expect(thread.out).toContain('snap row-light')
      expect(thread.err).toContain('never read beside pushed.diff pushed.panel')
      const page = row('"beside":"pushed","pushed.diff":"ios-chat|src/gateway.ts","pushed.panel":"changes"', 'export TC_TEST_BESIDE=diff')
      expect(page.out).toContain('rc=0')
    })

    it('a file row whose report lacks item.ready fails its wait; with it, it passes', () => {
      expect(row('"beside":"file"', 'export TC_TEST_BESIDE=file').out).toContain('rc=1')
      expect(row('"beside":"file","item.ready":"0"', 'export TC_TEST_BESIDE=file').out).toContain('rc=1')
      expect(row('"beside":"none","item.ready":"1"', 'export TC_TEST_BESIDE=file').out).toContain('rc=0')
    })
  })

  describe('the screenshot, the copy and the launch keep their status in an OR-list', () => {
    const proof = resolve(scripts, 'ios-sim-proof.sh')
    // snap and shot as the proof defines them, run against stubs: the extraction keeps the test on the real text.
    const harness = (body: string, set = 'pad', env: Record<string, string> = {}) => sourced(`
      eval "$(sed -n '/^snap() {/,/^}/p' "${proof}")"
      eval "$(sed -n '/^shot() {/,/^}/p' "${proof}")"
      POSE=""; FORCED=""; SET=${set}; SETTLE=0
      docs="$(xcrun simctl get_app_container a b data)/Documents"
      pad_resolve
      ${body}`, { TC_PAD: '13p', ...env })
    const screenshot = (rc: number) => `xcrun() { if [ "$2" = io ]; then return ${rc}; fi; command xcrun "$@"; }`
    const withReport = 'echo \'{"notes":{}}\' > "$docs/layout-report.json"'

    it('a screenshot that fails fails the snap, even called as the left side of an OR-list', () => {
      const r = harness(`${screenshot(7)}; ${withReport}; r=0; snap row-light || r=$?; echo "r=$r"`)
      expect(r.out).toContain('r=1')
      expect(r.err).toContain('13p/row-light: the screenshot failed')
    })

    it('a report that cannot be copied fails the pad set\'s snap, and only the pad set\'s', () => {
      const none = `${screenshot(0)}; rm -f "$docs/layout-report.json"; r=0; snap row-light || r=$?; echo "r=$r"`
      expect(harness(none, 'pad').out).toContain('r=1')
      expect(harness(none, 'shell').out).toContain('r=0')
      expect(harness(`${screenshot(0)}; ${withReport}; r=0; snap row-light || r=$?; echo "r=$r"`).out).toContain('r=0')
    })

    it('a launch that fails fails the row after its shot is taken, in the no-wait path too', () => {
      const r = harness(`snap() { echo "snap $1"; }; launch_app() { echo "launch $*"; return 3; }; pad_stop_app() { return 0; }
        r=0; shot row-light thread Why chat "" || r=$?; echo "r=$r"`)
      expect(r.out).toContain('launch thread Why chat')
      expect(r.out).toContain('snap row-light')
      expect(r.out).toContain('r=3')
      expect(r.err).toContain('row-light: the launch failed (3)')
    })

    it('a screenshot that fails after a good launch fails the shot', () => {
      const r = harness(`snap() { echo "snap $1"; return 5; }; launch_app() { return 0; }; pad_stop_app() { return 0; }
        r=0; shot row-light thread Why chat "" || r=$?; echo "r=$r"`)
      expect(r.out).toContain('r=5')
    })
  })

  describe('cleanup that fails admits no stale report', () => {
    const running = (pattern: string) => `xcrun() { if [ "$4" = launchctl ]; then ${pattern}; return 0; fi; command xcrun "$@"; }`

    it('a process that outlives its termination stops the row before any launch', () => {
      const alive = running('echo "UIKitApplication:dev.landon.tempcode.ios[1234] 0 1"')
      const r = sourced(`${alive}; pad_resolve; pad_stop_app; echo "rc=$?"`, { TC_PAD: '13l', TC_PAD_STOP_TRIES: '3' })
      expect(r.out.trim()).toBe('rc=1')
      expect(r.err).toContain('the last launch\'s process is still running after 3 looks')
      expect(r.calls).toContain('simctl terminate PAD-13-UDID dev.landon.tempcode.ios')
    })

    it('a process that is gone after a look or two is confirmed gone', () => {
      // The looks are counted in a file: each runs in a command substitution, where a variable would not survive.
      const r = sourced(`mkdir -p "$OUT"; : > "$OUT/looks"
        xcrun() { if [ "$4" = launchctl ]; then echo x >> "$OUT/looks"; [ "$(wc -l < "$OUT/looks")" -gt 2 ] || echo "UIKitApplication:dev.landon.tempcode.ios[9] 0 1"; return 0; fi; command xcrun "$@"; }
        pad_resolve; pad_stop_app; echo "rc=$? looks=$(wc -l < "$OUT/looks" | tr -d ' ')"`, { TC_PAD: '13l' })
      expect(r.out.trim()).toBe('rc=0 looks=3')
    })

    it('a report that cannot be removed is a failed clear, said once', () => {
      const r = sourced(`docs="$(xcrun simctl get_app_container a b data)/Documents"
        mkdir -p "$docs/layout-report.json"
        pad_resolve; pad_clear_report; echo "rc=$?"`, { TC_PAD: '13l' })
      expect(r.out.trim()).toBe('rc=1')
      expect(r.err).toContain("the last launch's layout report could not be removed")
      expect(sourced('pad_resolve; pad_clear_report; echo "rc=$?"', { TC_PAD: '13l' }).out.trim()).toBe('rc=0')
    })

    it('a row that cannot clear the old launch does not launch over it, and still fails with its shot kept', () => {
      const r = sourced(`
        launch() { echo "launch $*"; }; snap() { echo "snap $1"; }
        pad_stop_app() { return 1; }
        pad_resolve && TC_TEST_BESIDE=file pad_launch_wait launch snap row-light thread Why chat ""; echo "rc=$?"`, { TC_PAD: '13l' })
      expect(r.out).not.toContain('launch thread')
      expect(r.out).toContain('snap row-light')
      expect(r.out).toContain('rc=1')
      expect(r.err).toContain('the old launch is not cleared; not launching over it')
    })

    it('the shoot loop skips a look it could not clear, and fails', () => {
      const r = sourced(`
        look() { :; }; textsize() { :; }
        shoot() { echo "shoot $1"; }
        pad_stop_app() { return 1; }
        pad_resolve && pad_shots shoot look textsize; echo "rc=$?"`, { TC_PAD: '13l', TC_PAD_ROWS: 'search' })
      expect(r.out).not.toContain('shoot ')
      expect(r.out).toContain('rc=1')
      expect(r.err).toContain('search-light: the old launch is not cleared; the row is not shot')
    })
  })

  it('the turn cycle: three stops, turned there and back, the report read at each, held by --cycle', () => {
    const r = sourced(`
      docs="$(xcrun simctl get_app_container a b data)/Documents"
      launch() { echo "launch $*|draft=\${TC_ACTION:-}|sheet=\${TC_SHEET:-}|panel=\${TC_TEST_PANEL:-}"; }
      snap() {
        o=$(cat "$docs/../../orientation" 2>/dev/null || echo portrait)
        printf '{"notes":{"frame":"desk","draftChars":"39","sheet":"resources","sidebar.chosen":"shown","panel.wanted":"1","atBottom":"1"},"route":{"thread":"ios-chat-agents"},"rowInits":{"violations":0}}' > "$docs/layout-report.json"
        echo "snap $1 $o"
      }
      control() { echo "control $1" >&2; }
      pad_resolve && pad_turn && pad_turn_cycle launch snap control`, { TC_PAD: '11l' })
    expect(r.out).toContain('launch thread Find the slow query chat|draft=draft:Keep the panel open while the tests run|sheet=resources|panel=agents')
    expect(r.err).toContain('control /stream')
    expect(r.out).toContain('snap cycle-turn-1 landscape-left')
    expect(r.out).toContain('snap cycle-turn-2 portrait')
    expect(r.out).toContain('snap cycle-turn-3 landscape-left')
    expect(r.err).toContain('control /finish')
    expect(r.out).toContain('pad cycle cycle-turn PASS (3 stops)')
    expect(r.calls).toContain('hinge -d PAD-11-UDID orient portrait')
    expect(r.status).toBe(0)
  })

  it('the panel cycle presses the panel twice with the app running and holds the stops', () => {
    const r = sourced(`
      docs="$(xcrun simctl get_app_container a b data)/Documents"
      launch() { :; }; control() { :; }
      n=0; press() { n=$((n + 1)); echo "press $1"; }
      snap() { printf '{"notes":{"frame":"desk","draftChars":"39","sheet":"resources","sidebar.chosen":"shown","panel.wanted":"%s","topRow":"4"},"route":{"thread":"t"},"rowInits":{"violations":0}}' $(( (n + 1) % 2 )) > "$docs/layout-report.json"; }
      pad_resolve && pad_panel_cycle launch snap control press`, { TC_PAD: '13p' })
    expect(r.out.match(/press panel/g)).toHaveLength(2)
    expect(r.out).toContain('pad cycle cycle-panel PASS (3 stops)')
    expect(r.status).toBe(0)
    for (const i of [1, 2, 3]) expect(existsSync(join(r.outDir, 'shots', '13p', 'layout', `cycle-panel-${i}.json`))).toBe(true)
  })
})

// ---- pad_check.py ----

type Notes = Record<string, string>
type Report = { window: { w: number; h: number }; hSize: string; vSize: string; idiom: string; scale: number; route: Record<string, unknown>; notes: Notes; rowInits?: unknown }

/** A thread shot that holds to the plan at each size, every number written by hand (not by the checker's rules). */
function good(size: string): Report {
  const [, , w, h] = SIZES[size]
  const base: Notes = { frame: 'desk', tabs: 'foot', 'tabs.band': '0', 'content.top.detail': '82', 'bar.bottom.detail': '82', 'content.top.sidebar': '82', 'bar.bottom.sidebar': '82', 'measure.kind': 'chat' }
  const desk = (detail: number, sidebar: boolean, left: number, right: number, dockLeft: number, dockRight: number): Notes => ({
    ...base, 'sidebar.wanted': '1', 'sidebar.shown': sidebar ? '1' : '0', 'sidebar.width': '320', 'sidebar.over': '0', 'sidebar.guest': '0',
    'panel.wanted': '1', 'panel.offered': '1', 'panel.shown': '1', 'panel.width': '320', 'panel.section': 'agents', 'detail.width': String(detail),
    'measure.left': String(left), 'measure.right': String(right), 'dock.left': String(dockLeft), 'dock.right': String(dockRight)
  })
  const notes: Record<string, Notes> = {
    '13l': desk(736, true, 16, 720, 0, 736),
    '13p': desk(712, false, 16, 696, 0, 712),
    '11l': desk(570, true, 16, 554, 0, 570),
    minil: desk(493, true, 16, 477, 0, 493),
    // Under 1,000: the split, no panel; a chat keeps its measure there too (the rule that exists).
    '11p': { ...base, frame: 'split', 'sidebar.shown': '1', 'detail.width': '514', 'measure.left': '16', 'measure.right': '498' },
    minip: { ...base, frame: 'split', 'sidebar.shown': '1', 'detail.width': '424', 'measure.left': '16', 'measure.right': '408' }
  }
  return { window: { w, h }, hSize: 'regular', vSize: 'regular', idiom: 'pad', scale: 2, route: { tab: 'home', thread: 'ios-chat-agents', segment: 'chat', depth: 1 }, notes: notes[size] }
}
function with_(r: Report, notes: Notes, more: Partial<Report> = {}): Report {
  return { ...r, ...more, notes: { ...r.notes, ...notes } }
}

/** Writes the reports (and an expectation file) into a folder and runs the checker on it. */
function judge(size: string, reports: Record<string, Report | string>, wants?: Record<string, string>, extra: string[] = [], env: Record<string, string> = {}) {
  const dir = scratch('tc-pad-judge-')
  const layout = join(dir, 'layout')
  mkdirSync(layout)
  for (const [name, r] of Object.entries(reports)) writeFileSync(join(layout, `${name}.json`), typeof r === 'string' ? r : JSON.stringify(r))
  const args = [checker, size, dir]
  if (wants) {
    writeFileSync(join(dir, 'expect.tsv'), Object.entries(wants).map(([k, v]) => `${k}\t${v}`).join('\n') + '\n')
    args.push('--expect', join(dir, 'expect.tsv'))
  }
  const done = spawnSync('python3', [...args, ...extra], { encoding: 'utf8', env: { ...process.env, TC_PAD_MAIL: '', ...env } })
  return { status: done.status, out: done.stdout + done.stderr }
}
function fails(size: string, r: Report, name = 'shot-light', wants?: string, extra: string[] = []) {
  const done = judge(size, { [name]: r }, wants === undefined ? undefined : { [name]: wants }, extra)
  expect(done.status, done.out).toBe(1)
  return done.out
}

describe('scripts/lib/pad_check.py', { timeout: 60_000 }, () => {
  it.each(Object.keys(SIZES))('a report that holds to the plan passes at %s', (size) => {
    const done = judge(size, { 'panel-agents-light': good(size) }, { 'panel-agents-light': size.endsWith('p') && size !== '13p' ? 'measure=chat' : 'panel=shown section=agents measure=chat' })
    expect(done.out).toContain(`pad ${size} panel-agents-light PASS`)
    expect(done.out).toContain(`pad ${size}: 1 PASS, 0 FAIL`)
    expect(done.status).toBe(0)
  })

  it('a report with no frame note, or no notes at all, fails: the probe did not run', () => {
    const r = good('13l')
    const { frame: _f, ...rest } = r.notes
    expect(fails('13l', { ...r, notes: rest })).toContain('PAD FAIL shot-light frame: no note want the probe to run (a report with no frame note judges nothing)')
    expect(fails('13l', { ...r, notes: {} })).toContain('frame: no note want the probe to run')
    expect(judge('13l', { x: '{not json' }).out).toContain('PAD FAIL x report: unreadable want a JSON object')
  })

  it('the window is the size\'s own, and the classes regular both ways', () => {
    expect(fails('13l', { ...good('13l'), window: { w: 1366, h: 1024 } })).toContain('PAD FAIL shot-light window: 1366x1024 want 1376x1032 (13l)')
    expect(fails('11p', { ...good('11p'), hSize: 'compact' })).toContain('size classes: compactxregular want regularxregular')
  })

  it('the frame is ShellFrame.of for the width and classes', () => {
    expect(fails('13l', with_(good('13l'), { frame: 'split' }))).toContain('PAD FAIL shot-light frame: split want desk at 1376 regular')
    expect(fails('11p', with_(good('11p'), { frame: 'desk' }))).toContain('frame: desk want split at 834 regular')
  })

  it('the tabs are TabChrome\'s, and with the foot no band is left and each column starts at its bar', () => {
    expect(fails('13l', with_(good('13l'), { tabs: 'system' }))).toContain('PAD FAIL shot-light tabs: system want foot (pad regularxregular)')
    expect(fails('13l', with_(good('13l'), { 'tabs.band': '64' }))).toContain('PAD FAIL shot-light tabs.band: 64 want 0')
    expect(fails('13l', with_(good('13l'), { 'content.top.detail': '146' }))).toContain('PAD FAIL shot-light content.top.detail: 146 want 82 (bar.bottom.detail)')
    const r = good('13l')
    const bare = Object.fromEntries(Object.entries(r.notes).filter(([k]) => !k.startsWith('content.top') && !k.startsWith('bar.bottom')))
    expect(fails('13l', { ...r, notes: bare })).toContain('content.top: no note for any column want each column\'s first content against its bar')
    // An empty detail scrolls nothing: its bar alone is no failure while another column is judged.
    const emptyDetail = Object.fromEntries(Object.entries(r.notes).filter(([k]) => k !== 'content.top.detail'))
    const empty = judge('13l', { 'shot-light': { ...r, notes: emptyDetail } })
    expect(empty.status, empty.out).toBe(0)
    // Under a project's strip, and the pager's segment bar under that, the detail's content starts at the lowest foot.
    const strip = judge('13l', { 'shot-light': with_(r, { 'strip.bottom': '122', 'content.top.detail': '122' }) })
    expect(strip.status, strip.out).toBe(0)
    const both = judge('13l', { 'shot-light': with_(r, { 'strip.bottom': '122', 'segments.bottom': '166', 'content.top.detail': '166' }) })
    expect(both.status, both.out).toBe(0)
    expect(fails('13l', with_(r, { 'strip.bottom': '122' }))).toContain('PAD FAIL shot-light content.top.detail: 82 want 122 (strip.bottom)')
    expect(fails('13l', with_(r, { 'strip.bottom': '122', 'segments.bottom': '166', 'content.top.detail': '122' }))).toContain('content.top.detail: 122 want 166 (segments.bottom)')
    // Rows gone (0) put the bar back as the line.
    expect(fails('13l', with_(r, { 'strip.bottom': '0', 'segments.bottom': '0', 'content.top.detail': '122' }))).toContain('content.top.detail: 122 want 82 (bar.bottom.detail)')
    // A phone's idiom keeps the system's bar.
    expect(fails('13l', { ...good('13l'), idiom: 'phone' })).toContain('tabs: foot want system (phone regularxregular)')
  })

  it('the detail\'s content is judged against the lowest row of chrome a screen noted, as a person sees it', () => {
    const r = good('13l')
    // An agent's identity row (or a reader's review row) under the bar: chrome.bottom is the line.
    const row = judge('13l', { 'shot-light': with_(r, { 'chrome.bottom': '122', 'content.top.detail': '126' }) })
    expect(row.status, row.out).toBe(0)
    expect(fails('13l', with_(r, { 'chrome.bottom': '122', 'content.top.detail': '82' }))).toContain('content.top.detail: 82 want 122 (chrome.bottom)')
    // The lowest of the rows: chrome.bottom under a strip.
    expect(fails('13l', with_(r, { 'strip.bottom': '122', 'chrome.bottom': '166', 'content.top.detail': '122' }))).toContain('content.top.detail: 122 want 166 (chrome.bottom)')
    // A list's first row keeps its own gap (16 pt at most); a chrome row's clear padding may lie over the page (8 pt).
    for (const top of ['138', '114']) {
      const near = judge('13l', { 'shot-light': with_(r, { 'chrome.bottom': '122', 'content.top.detail': top }) })
      expect(near.status, near.out).toBe(0)
    }
    expect(fails('13l', with_(r, { 'chrome.bottom': '122', 'content.top.detail': '139' }))).toContain('content.top.detail: 139 want 122 (chrome.bottom)')
    expect(fails('13l', with_(r, { 'chrome.bottom': '122', 'content.top.detail': '113' }))).toContain('content.top.detail: 113 want 122 (chrome.bottom)')
    // A band the system's pill keeps is far past either.
    expect(fails('13l', with_(r, { 'content.top.detail': '136' }))).toContain('content.top.detail: 136 want 82 (bar.bottom.detail)')
  })

  it('content.top is the chrome clearance: judged against the bar\'s or the strip\'s foot, and row.top is never judged', () => {
    const r = good('13l')
    // Wherever the first row was drawn, a shot with the right clearance passes (a short chat anchored at its foot).
    for (const row of ['82', '600', '1000', '0']) expect(judge('13l', { 'shot-light': with_(r, { 'row.top.detail': row, 'inset.top.detail': '82' }) }).status, row).toBe(0)
    // A wrong clearance fails and says what was drawn, for the person reading the line.
    expect(fails('13l', with_(r, { 'content.top.detail': '136', 'row.top.detail': '600' }))).toContain('content.top.detail: 136 want 82 (bar.bottom.detail; first row at 600)')
    // Under a strip: the strip's foot, 136 or 168 as measured, 96 under the bar alone.
    expect(judge('13l', { 'shot-light': with_(r, { 'strip.bottom': '136', 'content.top.detail': '136', 'row.top.detail': '900' }) }).status).toBe(0)
    expect(judge('13l', { 'shot-light': with_(r, { 'bar.bottom.detail': '96', 'content.top.detail': '96' }) }).status).toBe(0)
  })

  it('detail.width is the room between the sides: 736 with both, 1056 with one, 1376 with neither at 13 landscape', () => {
    const none = with_(good('13l'), { 'sidebar.wanted': '0', 'sidebar.shown': '0', 'panel.wanted': '0', 'panel.shown': '0', 'detail.width': '1376', 'measure.left': '304', 'measure.right': '1072', 'dock.left': '288', 'dock.right': '1088' })
    expect(judge('13l', { 'shot-light': none }).status).toBe(0)
    // The sidebar's frame covers the column's leading 320 but the note still said 1376: it is 320 too wide.
    expect(fails('13l', with_(good('13l'), { 'detail.width': '1056' }))).toContain('PAD FAIL shot-light detail.width: 1056 want 736')
    expect(fails('13l', with_(none, { 'detail.width': '1056' }))).toContain('detail.width: 1056 want 1376')
  })

  describe('Mail: an explicit legacy switch, not a skip', () => {
    // Today's Mail: work-kit's own split, its content on its own bar 64 pt under the detail's, and no measure note.
    const legacy = () => {
      const mail = with_(good('13l'), { 'content.top.detail': '146' })
      for (const k of ['measure.kind', 'measure.left', 'measure.right', 'dock.left', 'dock.right']) delete mail.notes[k]
      return mail
    }

    it('holds the named fixture rows to their own bar and no measure while --mail is legacy (the default)', () => {
      const today = judge('13l', { 'mail-light': legacy(), 'mail-dark': legacy() }, { 'mail-light': 'measure=mail', 'mail-dark': 'measure=mail' })
      expect(today.status, today.out).toBe(0)
      expect(judge('13l', { 'mail-light': legacy() }, { 'mail-light': 'measure=mail' }, ['--mail', 'legacy']).status).toBe(0)
      // Its content on the detail's bar, with no own bar under it, is not today's Mail.
      expect(fails('13l', with_(legacy(), { 'content.top.detail': '82' }), 'mail-light', 'measure=mail')).toContain("Mail's own bar until hosted Mail (--mail legacy)")
    })

    it('needs the detail\'s content and bar notes: a sidebar report alone does not stand in', () => {
      const noDetail = legacy()
      delete noDetail.notes['content.top.detail']
      expect(fails('13l', noDetail, 'mail-light', 'measure=mail')).toContain('PAD FAIL mail-light content.top.detail: no note want')
      const noBar = legacy()
      delete noBar.notes['bar.bottom.detail']
      expect(fails('13l', noBar, 'mail-dark', 'measure=mail')).toContain('PAD FAIL mail-dark bar.bottom.detail: no note want')
    })

    it('fails on any measure note, whole or orphaned: the hosted form landed, or the probe is half there', () => {
      expect(fails('13l', with_(legacy(), { 'measure.kind': 'mail' }), 'mail-light', 'measure=mail')).toContain('measure notes: measure.kind want none while Mail is legacy')
      const orphan = with_(legacy(), { 'measure.left': '16', 'dock.right': '736' })
      expect(fails('13l', orphan, 'mail-light', 'measure=mail')).toContain('measure notes: measure.left, dock.right want none while Mail is legacy')
    })

    it('reaches only the two named rows: any other row keeps its measure, Mail-prefixed or not', () => {
      const other = with_(good('13l'), {})
      delete other.notes['measure.kind']
      expect(fails('13l', other, 'conversation-light', 'measure=chat')).toContain('measure.kind: no note want chat')
      expect(fails('13l', other, 'mail-a11y', 'measure=mail')).toContain('measure.kind: no note want mail')
      expect(fails('13l', legacy(), 'mailbox-light', 'measure=mail')).toContain('measure.kind: no note want mail')
    })

    it('--mail hosted (or TC_PAD_MAIL=hosted) ends the exception: Mail holds to its 680 pt measure like every other row', () => {
      const hosted = with_(good('13l'), { 'measure.kind': 'mail', 'measure.left': '28', 'measure.right': '708', 'dock.left': '12', 'dock.right': '724' })
      expect(judge('13l', { 'mail-light': hosted }, { 'mail-light': 'measure=mail' }, ['--mail', 'hosted']).status).toBe(0)
      expect(judge('13l', { 'mail-light': hosted }, { 'mail-light': 'measure=mail' }, [], { TC_PAD_MAIL: 'hosted' }).status).toBe(0)
      // Legacy refuses the same report; hosted refuses the legacy one (its content sits 64 pt low and it has no measure).
      expect(fails('13l', hosted, 'mail-light', 'measure=mail')).toContain('measure notes:')
      expect(fails('13l', legacy(), 'mail-light', 'measure=mail', ['--mail', 'hosted'])).toContain('measure.kind: no note want mail')
    })

    it('a bad --mail value is exit 2', () => {
      expect(judge('13l', { x: good('13l') }, undefined, ['--mail', 'both']).status).toBe(2)
      expect(judge('13l', { x: good('13l') }, undefined, ['--mail']).status).toBe(2)
      expect(judge('13l', { x: good('13l') }, undefined, [], { TC_PAD_MAIL: 'soon' }).status).toBe(2)
    })
  })

  it('a pushed diff\'s panel with no section is one fault, reported once, by its own rule', () => {
    const r = with_(good('13p'), { beside: 'pushed', 'panel.section': 'none', 'panel.offered': '1' })
    const out = judge('13p', { 'beside-diff-chat-light': r }, { 'beside-diff-chat-light': 'beside=diff' }).out
    expect(out.match(/panel\.section/g)?.length ?? 0, out).toBe(1)
    expect(out).toContain("panel.section: none want changes (the pushed diff's panel)")
  })

  it('skips the shot made before the app is paired, and counts it neither way', () => {
    const done = judge('13l', { '00-pairing': with_(good('13l'), { frame: 'stack', tabs: 'system' }), 'shot-light': good('13l') })
    expect(done.status, done.out).toBe(0)
    expect(done.out).toContain('pad 13l 00-pairing SKIP (before pairing)')
    expect(done.out).toContain('pad 13l: 1 PASS, 0 FAIL')
  })

  it('the sides are what DeskSides.shown gives: both from 1,120, one at a time under it', () => {
    expect(fails('13p', with_(good('13p'), { 'sidebar.shown': '1' }))).toContain('PAD FAIL shot-light sidebar.shown: 1 want 0 (DeskSides at 1032)')
    expect(fails('13l', with_(good('13l'), { 'panel.shown': '0' }))).toContain('PAD FAIL shot-light panel.shown: 0 want 1 (DeskSides at 1376)')
    expect(fails('13l', with_(good('13l'), { 'sidebar.width': '300' }))).toContain('PAD FAIL shot-light sidebar.width: 300 want 320')
    expect(fails('13l', with_(good('13l'), { 'panel.width': '340' }))).toContain('PAD FAIL shot-light panel.width: 340 want 320')
    expect(fails('13l', with_(good('13l'), { 'detail.width': '740' }))).toContain('PAD FAIL shot-light detail.width: 740 want 736')
    expect(fails('13l', with_(good('13l'), { 'sidebar.guest': '1' }))).toContain('PAD FAIL shot-light sidebar.guest: 1 want 0 (no panel stands in a narrow desk)')
    expect(fails('13l', with_(good('13l'), { 'panel.section': 'none' }))).toContain("panel.section: 'none' want agents, results, changes or notes")
    expect(fails('13l', with_(good('13l'), { 'sidebar.over': 'yes' }))).toContain("sidebar.over: 'yes' want 1 or 0")
    const out = fails('13l', with_(good('13l'), { 'detail.width': '470' }))
    expect(out).toContain('detail.width: 470 want 736')
    expect(out).toContain("detail.width: 470 want 480 or more (a thread's column)")
    expect(fails('11p', with_(good('11p'), { 'panel.shown': '1' }))).toContain('panel.shown: 1 want 0 outside the desk (split)')
  })

  it('the guest: over the thread it takes no width, docked it takes the panel\'s place', () => {
    const over = with_(good('13p'), { 'guest.place': 'over', 'sidebar.guest': '1', 'sidebar.shown': '1', 'sidebar.over': '1' })
    expect(judge('13p', { 'panel-guest-light': over }, { 'panel-guest-light': 'panel=shown section=agents sidebar=guest' }).status).toBe(0)
    // Docked is the spike's choice and the answer with no note: the list stands in the panel's place, and the
    // shot's own "panel shown" is met by a panel wanted and offered behind it.
    const docked = with_(good('13p'), { 'sidebar.guest': '1', 'sidebar.shown': '1', 'panel.shown': '0' })
    expect(judge('13p', { 'panel-guest-light': docked }).status).toBe(0)
    expect(judge('13p', { 'panel-guest-light': docked }, { 'panel-guest-light': 'panel=shown section=agents sidebar=guest' }).status).toBe(0)
    expect(judge('13p', { 'panel-guest-light': with_(docked, { 'guest.place': 'docked' }) }).status).toBe(0)
    expect(fails('13p', with_(over, { 'sidebar.over': '0' }))).toContain('sidebar.over: 0 want 1')
    // The shot asks for a guest and the list did not come.
    expect(fails('13p', good('13p'), 'panel-guest-light', 'sidebar=guest')).toContain("sidebar.guest: 0 want 1 and the list on screen (the shot's)")
    // On its side the same shot shows both: a guest is never needed there.
    expect(judge('13l', { 'panel-guest-light': good('13l') }, { 'panel-guest-light': 'sidebar=guest' }).status).toBe(0)
  })

  it('the shot\'s expectations: the panel shown, shut or absent, its section', () => {
    expect(fails('13l', with_(good('13l'), { 'panel.section': 'notes' }), 'p', 'panel=shown section=agents')).toContain('PAD FAIL p panel.section: notes want agents')
    const shut = with_(good('13l'), { 'panel.wanted': '0', 'panel.shown': '0', 'detail.width': '1056', 'measure.left': '144', 'measure.right': '912', 'dock.left': '128', 'dock.right': '928' })
    expect(judge('13l', { s: shut }, { s: 'panel=shut measure=chat' }).status).toBe(0)
    expect(fails('13l', good('13l'), 's', 'panel=shut')).toContain("PAD FAIL s panel.wanted: 1 want 0 and the panel shut (the shot's)")
    expect(fails('13l', good('13l'), 's', 'panel=absent')).toContain('PAD FAIL s panel.offered: 1 want 0 and no panel (a plain chat)')
    const absent = with_(shut, { 'panel.wanted': '1', 'panel.offered': '0' })
    expect(judge('13l', { s: absent }, { s: 'panel=absent measure=chat' }).status).toBe(0)
  })

  it('each measure centred from the rows\' real edges, the 16 pt edge when the column is narrower, the dock on its column frame', () => {
    const shut = with_(good('13l'), { 'panel.wanted': '0', 'panel.shown': '0', 'detail.width': '1056', 'measure.left': '144', 'measure.right': '912', 'dock.left': '128', 'dock.right': '928' })
    expect(fails('13l', with_(shut, { 'measure.left': '16' }))).toContain('PAD FAIL shot-light measure.left: 16 want 144')
    expect(fails('13l', with_(shut, { 'dock.left': '0' }))).toContain('PAD FAIL shot-light dock.left: 0 want 128')
    // Within a point passes.
    expect(judge('13l', { s: with_(shut, { 'measure.left': '144.5', 'measure.right': '911' }) }).status).toBe(0)
    // A page of rows at 720, a document at 640, a mail at 680, in 1,056 of detail.
    for (const [kind, left] of [['page', 168], ['document', 208], ['mail', 188]] as const) {
      const page = with_(shut, { 'measure.kind': kind, 'measure.left': String(left), 'measure.right': String(1056 - left), 'dock.left': String(left - 16), 'dock.right': String(1056 - left + 16) })
      expect(judge('13l', { s: page }, { s: `measure=${kind}` }).status, kind).toBe(0)
    }
    expect(fails('13l', good('13l'), 's', 'measure=page')).toContain('PAD FAIL s measure.kind: chat want page')
    const { 'measure.kind': _k, ...noKind } = good('13l').notes
    expect(fails('13l', { ...good('13l'), notes: noKind }, 's', 'measure=chat')).toContain('PAD FAIL s measure.kind: no note want chat')
    // In the split a page of rows keeps the edge, as the phone and the Duo do.
    const split = with_(good('11p'), { 'measure.kind': 'page', 'measure.left': '16', 'measure.right': '498' })
    expect(judge('11p', { s: split }).status).toBe(0)
    expect(fails('11p', with_(split, { 'measure.left': '0' }))).toContain('measure.left: 0 want 16')
  })

  it('two-pane: a chat\'s rows sit in the chat\'s column, trailing the thread\'s hero', () => {
    // The 13-inch on its side with the list standing: 1,056 of body, the board's 527 and the chat's 528.
    const two = with_(good('13l'), { 'panel.wanted': '1', 'panel.offered': '0', 'panel.shown': '0', 'panel.width': '0', 'detail.width': '1056', columns: '527,0,528', 'measure.left': '544', 'measure.right': '1040', 'dock.left': '528', 'dock.right': '1056' })
    const held = judge('13l', { s: two })
    expect(held.status, held.out).toBe(0)
    expect(fails('13l', with_(two, { 'measure.left': '144', 'measure.right': '912' }))).toContain('PAD FAIL shot-light measure.left: 144 want 544')
    expect(fails('13l', with_(two, { columns: '527,0,wide' }))).toContain("PAD FAIL shot-light columns: '527,0,wide' want hero,gap,chat in whole points")
  })

  it('beside: ThreadPose.besideColumns where besideFits, the chat giving way to keep the pane', () => {
    // The 13-inch on its side, a wide route (the list away), the panel open: 1,056 of body, a 420 chat.
    const wide = with_(good('13l'), { 'sidebar.wanted': '0', 'sidebar.shown': '0', 'detail.width': '1056', beside: 'file', 'item.ready': '1', 'beside.width': '635.5', 'chat.width': '420', 'measure.left': '652', 'measure.right': '1040', 'dock.left': '636', 'dock.right': '1056' })
    expect(judge('13l', { 'beside-file-light': wide }, { 'beside-file-light': 'beside=file measure=chat' }).out).toContain('PASS')
    expect(fails('13l', with_(wide, { 'beside.width': '700' }))).toContain('PAD FAIL shot-light beside.width: 700 want 635.5')
    expect(fails('13l', with_(wide, { 'beside.width': '755.5', 'chat.width': '300' }))).toContain('PAD FAIL shot-light chat.width: 300 want 420')
    expect(fails('13l', with_(wide, { beside: 'none' }), 's', 'beside=file')).toContain('PAD FAIL s beside: none want file (besideFits: desk, window 1376)')
    // With the list standing too the body is 736: the chat gives way to 415 and the pane keeps 320.5.
    const both = with_(good('13l'), { beside: 'diff', 'beside.width': '320.5', 'chat.width': '415', 'measure.left': '337', 'measure.right': '720', 'dock.left': '321', 'dock.right': '736' })
    expect(judge('13l', { s: both }).status).toBe(0)
    // The 11-inch with both sides: 570 of body holds no 320 pane beside a 360 chat.
    expect(fails('11l', with_(good('11l'), { beside: 'diff', 'beside.width': '320', 'chat.width': '249.5' }))).toContain('PAD FAIL shot-light beside: diff want none: 570 of body cannot hold a 320 pane and a 360 chat')
    // Upright with the panel open the window less the panel is 712: no room, the diff pushes, its screen judged as itself.
    expect(fails('13p', with_(good('13p'), { beside: 'diff', 'beside.width': '291.5', 'chat.width': '420' }))).toContain('PAD FAIL shot-light beside: diff want pushed: besideFits is false (desk, window 1032)')
    const pushed = with_(good('13p'), { beside: 'pushed', 'panel.section': 'changes', 'pushed.diff': 'ios-chat|src/gateway.ts', 'pushed.panel': 'changes', 'measure.kind': 'column', 'measure.left': '0', 'measure.right': '712' })
    expect(judge('13p', { 'beside-diff-chat-light': pushed }, { 'beside-diff-chat-light': 'beside=diff measure=chat' }).status).toBe(0)
    // Upright with the panel shut: 1,032 holds two panes.
    const shut = with_(good('13p'), { 'panel.wanted': '0', 'panel.shown': '0', 'sidebar.wanted': '0', 'detail.width': '1032', beside: 'diff', 'beside.width': '611.5', 'chat.width': '420', 'measure.left': '628', 'measure.right': '1016', 'dock.left': '612', 'dock.right': '1032' })
    expect(judge('13p', { s: shut }, { s: 'beside=diff measure=chat' }).status).toBe(0)
  })


  it('beside is terminal: the pane where the window less the panel holds 800 pt, pushed where it does not, never pending', () => {
    const wants = (name: string) => ({ [name]: 'beside=diff' })
    // 13 upright with the panel standing: 1032 - 320 = 712 < 800, so the hook pushed.
    const pushed = with_(good('13p'), { beside: 'pushed', 'panel.section': 'changes', 'pushed.diff': 'ios-chat|src/gateway.ts', 'pushed.panel': 'changes', 'measure.kind': 'column', 'measure.left': '0', 'measure.right': '712' })
    expect(judge('13p', { b: pushed }, wants('b')).status).toBe(0)
    expect(fails('13p', with_(pushed, { beside: 'none' }), 'b', 'beside=diff')).toContain('PAD FAIL b beside: none want pushed (besideFits: desk, window 1032)')
    // A file the size pages reads none, not pushed.
    const paged = with_(pushed, { beside: 'none', 'item.ready': '1' })
    expect(judge('13p', { b: paged }, { b: 'beside=file' }).status).toBe(0)
    expect(fails('13p', pushed, 'b', 'beside=file')).toContain('beside: pushed want none (besideFits: desk, window 1032)')
    expect(fails('13p', with_(pushed, { beside: 'diff', 'beside.width': '291.5', 'chat.width': '420' }), 'b', 'beside=diff')).toContain('beside: diff want pushed')
    // With the panel shut the same window has 1032 >= 800: the pane stands, and pushed is now the wrong answer.
    const shutNotes = { 'panel.wanted': '0', 'panel.shown': '0', 'sidebar.wanted': '0', 'detail.width': '1032' }
    expect(fails('13p', with_(good('13p'), { ...shutNotes, beside: 'pushed' }), 'b', 'beside=diff')).toContain('beside: pushed want diff (besideFits: desk, window 1032)')
    // With room, none is the hook that never found its edit within 30 s: a failure for either row.
    expect(fails('13l', with_(good('13l'), { 'sidebar.wanted': '0', 'sidebar.shown': '0', 'detail.width': '1056' }), 'b', 'beside=file')).toContain('beside: none want file (besideFits: desk, window 1376)')
    // 13 landscape: 1376 - 320 = 1056 >= 800, the pane; pushed there fails.
    const wide = with_(good('13l'), { 'sidebar.wanted': '0', 'sidebar.shown': '0', 'detail.width': '1056', beside: 'pushed' })
    expect(fails('13l', wide, 'b', 'beside=file')).toContain('beside: pushed want file (besideFits: desk, window 1376)')
    // Under 1,000 pt the frame is a split, not the desk: pushed too.
    expect(judge('11p', { b: with_(good('11p'), { beside: 'pushed', 'pushed.diff': 'ios-chat|src/gateway.ts' }) }, wants('b')).status).toBe(0)
    expect(fails('11p', good('11p'), 'b', 'beside=diff')).toContain('beside: none want pushed')
    expect(judge('11p', { b: with_(good('11p'), { 'item.ready': '1' }) }, { b: 'beside=file' }).status).toBe(0)
    // Pending is never terminal; a row that asked for no pane is not pushed.
    expect(fails('13l', with_(good('13l'), { beside: 'pending' }))).toContain('PAD FAIL shot-light beside: pending want diff, file, pushed or none')
    expect(fails('13l', with_(good('13l'), { beside: 'pushed' }), 's', 'measure=chat')).toContain('beside: pushed want none (the row asked for no pane)')
  })

  it('the 999/1000 and 1119/1120 boundaries, through framed reports', () => {
    // A framed root sits inside the window, off its top: its band and content tops are not judged (118 as measured).
    const framed = (w: number, notes: Notes): Report => with_(good('13l'), { framed: '1', 'framed.size': `${w}x744`, 'tabs.band': '118', 'content.top.detail': '300', ...notes })
    const desk = (w: number, both: boolean): Notes => ({ 'sidebar.shown': both ? '1' : '0', 'detail.width': String(both ? w - 640 : w - 320), 'measure.right': String((both ? w - 640 : w - 320) - 16), 'dock.right': String(both ? w - 640 : w - 320) })
    const split999 = framed(999, { frame: 'split', 'panel.shown': '0', 'detail.width': '679', 'measure.right': '663', 'dock.right': '679' })
    const rows: Record<string, Report> = {
      'framed-999-light': split999,
      'framed-1000-light': framed(1000, desk(1000, false)),
      'framed-1119-light': framed(1119, desk(1119, false)),
      'framed-1120-light': framed(1120, desk(1120, true))
    }
    const expectRows = {
      'framed-999-light': 'frame=split framed=999x744',
      'framed-1000-light': 'frame=desk framed=1000x744 panel=shown sidebar=hidden',
      'framed-1119-light': 'frame=desk framed=1119x744 panel=shown sidebar=hidden',
      'framed-1120-light': 'frame=desk framed=1120x744 panel=shown sidebar=shown'
    }
    const done = judge('13l', rows, expectRows)
    expect(done.out).toContain('pad 13l: 4 PASS, 0 FAIL')
    expect(done.status).toBe(0)
    // One point either side of each line is the other answer.
    expect(fails('13l', framed(999, desk(999, false)), 'framed-999-light')).toContain('PAD FAIL framed-999-light frame: desk want split at 999 regular')
    expect(fails('13l', with_(split999, { frame: 'split' }), 'framed-1000-light', 'framed=1000x744')).toContain('framed.size: 999x744 want 1000x744')
    expect(fails('13l', framed(1119, desk(1119, true)), 'framed-1119-light')).toContain('PAD FAIL framed-1119-light sidebar.shown: 1 want 0 (DeskSides at 1119)')
    expect(fails('13l', framed(1120, desk(1120, false)), 'framed-1120-light')).toContain('PAD FAIL framed-1120-light sidebar.shown: 0 want 1 (DeskSides at 1120)')
    // A framed root is named framed-, and a framed- shot is framed; it sits inside the real window.
    expect(fails('13l', framed(1120, desk(1120, true)), 'panel-agents-light')).toContain('framed: 1 want 1 on a framed- shot alone')
    expect(fails('13l', good('13l'), 'framed-1120-light')).toContain('framed: 0 or no note want 1 on a framed- shot alone')
    expect(fails('13p', with_(good('13p'), { framed: '1', 'framed.size': '1120x744' }), 'framed-1120-light')).toContain('framed.size: 1120x744 want inside the 1032x1376 window')
  })

  it('the reader\'s companion stands beside it from 900 of its own width, in the desk alone, offered and wanted', () => {
    const reader = (size: string, width: number, companion: string, offered = '1', wanted = '1') =>
      with_(good(size), { 'reader.width': String(width), companion, 'companion.offered': offered, 'panel.wanted': wanted })
    expect(judge('13l', { r: reader('13l', 1056, 'beside') }).status).toBe(0)
    expect(judge('13p', { r: reader('13p', 712, 'none') }).status).toBe(0)
    expect(fails('13l', reader('13l', 1056, 'none'))).toContain('PAD FAIL shot-light companion: none want beside (reader 1056, desk, offered 1, panel 1)')
    expect(fails('11p', reader('11p', 950, 'beside'))).toContain('companion: beside want none (reader 950, split, offered 1, panel 1)')
    // Nothing to stand beside it, or his panel toggle off: none, at any width.
    expect(judge('13l', { r: reader('13l', 1056, 'none', '0') }).status).toBe(0)
    // (His toggle off moves the sides too; only the companion's line is read here.)
    expect(judge('13l', { r: reader('13l', 1056, 'none', '1', '0') }).out).not.toContain('companion:')
    expect(fails('13l', reader('13l', 1056, 'beside', '0'))).toContain('companion: beside want none (reader 1056, desk, offered 0, panel 1)')
    expect(fails('13l', reader('13l', 1056, 'beside', '1', '0'))).toContain('companion: beside want none (reader 1056, desk, offered 1, panel 0)')
    // An absent offer reads as none offered.
    expect(fails('13l', with_(good('13l'), { 'reader.width': '1056', companion: 'beside' }))).toContain('offered 0')
    expect(fails('13l', good('13l'), 's', 'reader=1')).toContain("PAD FAIL s reader.width: no note want the reader's width")
  })


  describe('beside at the 13-inch upright: the window less a standing panel decides, and the route shows what is open', () => {
    // The panel standing: 1,032 - 320 = 712 < 800, so a push is right. The panel shut: 1,032 >= 800, the pane fits.
    const standing = (extra: Notes = {}, route: Record<string, unknown> = {}): Report => {
      const r = with_(good('13p'), extra)
      return { ...r, route: { ...r.route, ...route } }
    }
    const shutNotes = { 'panel.wanted': '0', 'panel.shown': '0', 'sidebar.wanted': '0', 'detail.width': '1032' }
    const paneShut = (extra: Notes = {}, route: Record<string, unknown> = {}) =>
      standing({ ...shutNotes, beside: 'file', 'item.ready': '1', 'beside.width': '611.5', 'chat.width': '420', 'measure.left': '628', 'measure.right': '1016', 'dock.left': '612', 'dock.right': '1032', ...extra }, { segment: 'item', ...route })

    it('panel standing: no pane, a diff pushes and a file pages; the pane there is a failure', () => {
      const pane = standing({ beside: 'diff', 'beside.width': '291.5', 'chat.width': '420' })
      expect(fails('13p', pane, 'beside-diff-chat-light', 'beside=diff segment=chat')).toContain('beside: diff want pushed (besideFits: desk, window 1032)')
      expect(fails('13p', pane, 'beside-file-light', 'beside=file segment=item')).toContain('beside: diff want none (besideFits: desk, window 1032)')
      // The push needs no route under it: the pushed diff screen writes `pushed` itself.
      const pushed = standing({ beside: 'pushed', 'panel.section': 'changes', 'pushed.diff': 'ios-chat|src/gateway.ts', 'pushed.panel': 'changes', 'measure.kind': 'column', 'measure.left': '0', 'measure.right': '712' }, { thread: undefined, segment: undefined })
      expect(judge('13p', { 'beside-diff-chat-light': pushed }, { 'beside-diff-chat-light': 'beside=diff segment=chat' }).status).toBe(0)
    })

    it('panel shut (beside-file-shut): 1,032 pt holds the pane, and it stands on the item', () => {
      const done = judge('13p', { 'beside-file-shut-light': paneShut() }, { 'beside-file-shut-light': 'beside=file panel=shut segment=item' })
      expect(done.status, done.out).toBe(0)
      // Paged (none) is wrong where the pane fits.
      expect(fails('13p', paneShut({ beside: 'none' }), 'beside-file-shut-light', 'beside=file panel=shut segment=item')).toContain('beside: none want file (besideFits: desk, window 1032)')
    })

    it('a pushed diff in the desk draws its thread\'s panel on Changes, and the list stays as it was', () => {
      const pushedNotes = { beside: 'pushed', 'panel.section': 'changes', 'pushed.diff': 'ios-chat|src/gateway.ts', 'pushed.panel': 'changes', 'measure.kind': 'column', 'measure.left': '0', 'measure.right': '712' }
      const want = { 'beside-diff-chat-light': 'beside=diff segment=chat' }
      expect(judge('13p', { 'beside-diff-chat-light': standing(pushedNotes) }, want).status).toBe(0)
      // The panel on Agents is the page before the diff drew its own.
      expect(fails('13p', standing({ ...pushedNotes, 'panel.section': 'agents' }), 'beside-diff-chat-light', 'beside=diff segment=chat')).toContain('panel.section: agents want changes')
      // The page offers the panel.
      expect(fails('13p', standing({ ...pushedNotes, 'panel.offered': '0' }), 'beside-diff-chat-light', 'beside=diff segment=chat')).toContain('panel.offered')
      // The list is the root's: upright with the panel standing it stays away (DeskSides), and swapping it back fails.
      expect(fails('13p', standing({ ...pushedNotes, 'sidebar.shown': '1', 'detail.width': '392' }), 'beside-diff-chat-light', 'beside=diff segment=chat')).toContain('sidebar.shown: 1 want 0 (DeskSides at 1032)')
      // Under 1,000 pt there is no desk and no panel to draw.
      expect(judge('11p', { b: with_(good('11p'), { beside: 'pushed', 'pushed.diff': 'ios-chat|src/gateway.ts' }) }, { b: 'beside=diff' }).status).toBe(0)
    })

    it('the push is judged on the pushed page\'s own evidence: the thread\'s beside=pushed under it is not the page', () => {
      const want = { 'beside-diff-chat-light': 'beside=diff segment=chat' }
      const threadOnly = standing({ beside: 'pushed', 'panel.section': 'changes', 'measure.kind': 'column', 'measure.left': '0', 'measure.right': '712' })
      const out = fails('13p', threadOnly, 'beside-diff-chat-light', 'beside=diff segment=chat')
      expect(out).toContain("pushed.diff: no note want <thread>|<file> from the pushed diff screen")
      expect(out).toContain('pushed.panel: no note want changes')
      const base = { beside: 'pushed', 'panel.section': 'changes', 'pushed.diff': 'ios-chat|src/gateway.ts', 'pushed.panel': 'changes', 'measure.kind': 'column', 'measure.left': '0', 'measure.right': '712' }
      expect(judge('13p', { 'beside-diff-chat-light': standing(base) }, want).status).toBe(0)
      expect(fails('13p', standing({ ...base, 'pushed.diff': '  ' }), 'beside-diff-chat-light', 'beside=diff segment=chat')).toContain('pushed.diff:')
      // A path with no thread, or a thread with no path, is not the page's evidence.
      for (const bad of ['src/gateway.ts', 'ios-chat|', '|src/gateway.ts']) expect(fails('13p', standing({ ...base, 'pushed.diff': bad }), 'beside-diff-chat-light', 'beside=diff segment=chat'), bad).toContain('pushed.diff:')
      expect(fails('13p', standing({ ...base, 'pushed.panel': 'agents' }), 'beside-diff-chat-light', 'beside=diff segment=chat')).toContain('pushed.panel: agents want changes')
    })

    it('a file row needs item.ready 1, pane or page; absent fails', () => {
      const want = 'beside=file panel=shut segment=item'
      const pane = (ready: string) => paneShut({ 'item.ready': ready })
      expect(judge('13p', { 'beside-file-shut-light': pane('1') }, { 'beside-file-shut-light': want }).status).toBe(0)
      expect(fails('13p', pane('0'), 'beside-file-shut-light', want)).toContain("item.ready: '0' want 1 (the Item page's file has loaded)")
      // Both fixtures ask for a PDF: a report with the right route and beside value but no readiness is an empty viewer.
      const absent = paneShut()
      delete absent.notes['item.ready']
      expect(fails('13p', absent, 'beside-file-shut-light', want)).toContain("item.ready: no note want 1 (the Item page's file has loaded)")
    })

    it('a board with no diff open fails whatever the size wants (beside-diff-board-dark once passed)', () => {
      const board = standing({}, { segment: 'board', thread: 'ios-impl' })
      // No room: the push is `pushed`; a board reading none is not it.
      expect(fails('13p', board, 'beside-diff-board-dark', 'beside=diff segment=board')).toContain('beside: none want pushed')
      // Room: the pane is `diff` with its widths; a board reading none is not it either.
      expect(fails('13p', with_(board, shutNotes), 'beside-diff-board-dark', 'beside=diff segment=board panel=shut')).toContain('beside: none want diff')
    })

    it('a pane or a page names its route: the thread, and the row\'s own segment', () => {
      const shut = 'beside=file panel=shut segment=item'
      expect(fails('13p', paneShut({}, { segment: 'chat' }), 'beside-file-shut-light', shut)).toContain("route.segment: 'chat' want item (the row's own: a file open on it)")
      expect(fails('13p', paneShut({}, { thread: undefined }), 'beside-file-shut-light', shut)).toContain('route.thread: no thread want the thread the file is open on')
      // A diff pane over the board stands on the board.
      const diffPane = standing({ ...shutNotes, beside: 'diff', 'beside.width': '611.5', 'chat.width': '420', 'measure.left': '628', 'measure.right': '1016', 'dock.left': '612', 'dock.right': '1032' }, { segment: 'board' })
      expect(judge('13p', { 'beside-diff-board-light': diffPane }, { 'beside-diff-board-light': 'beside=diff segment=board panel=shut' }).status).toBe(0)
      expect(fails('13p', with_(diffPane, {}), 'beside-diff-board-light', 'beside=diff segment=chat panel=shut')).toContain('route.segment')
    })

    it('a file paged by the size is the Item page with its file loaded: segment item and item.ready 1', () => {
      const paged = (extra: Notes = {}, route: Record<string, unknown> = {}) => standing({ beside: 'none', 'item.ready': '1', ...extra }, { segment: 'item', ...route })
      const want = 'beside=file segment=item'
      expect(judge('13p', { 'beside-file-light': paged() }, { 'beside-file-light': want }).status).toBe(0)
      expect(fails('13p', paged({ 'item.ready': '0' }), 'beside-file-light', want)).toContain("item.ready: '0' want 1 (the Item page's file has loaded)")
      // The chat segment reading none is the page before the file, not the file.
      expect(fails('13p', paged({}, { segment: 'chat' }), 'beside-file-light', want)).toContain("route.segment: 'chat' want item")
    })

    it('the expectation file hands a beside row its segment, and no other row', () => {
      const r = sourced('pad_resolve && pad_expect_file "$OUT.tsv" && cat "$OUT.tsv"', { TC_PAD: '13p' }).out.trim().split('\n')
      expect(r).toContain('beside-diff-board-dark\tbeside=diff segment=board')
      expect(r).toContain('beside-diff-chat-light\tbeside=diff measure=chat segment=chat')
      expect(r).toContain('beside-file-shut-dark\tbeside=file panel=shut segment=item')
      expect(r.filter((l) => l.includes('segment=')).every((l) => l.startsWith('beside-'))).toBe(true)
    })
  })

  it('a document row holds reader.ready 1 at every size, and the companion only where the reader has its 900 pt', () => {
    const doc = (size: string, width: number, companion: string, ready?: string) =>
      with_(good(size), { 'reader.width': String(width), companion, 'companion.offered': '1', ...(ready === undefined ? {} : { 'reader.ready': ready }) })
    const wants = { 'files-document-light': 'reader=1' }
    // 13 upright: the sidebar hidden, 712 beside the panel: the reader has 712 < 900, so no companion, and that is right.
    expect(judge('13p', { 'files-document-light': doc('13p', 712, 'none', '1') }, wants).status).toBe(0)
    // Landscape: 1056 of its own, the companion stands.
    expect(judge('13l', { 'files-document-light': doc('13l', 1056, 'beside', '1') }, wants).status).toBe(0)
    // The document has not drawn: the report is of the page before it.
    expect(fails('13p', doc('13p', 712, 'none', '0'), 'files-document-light', 'reader=1')).toContain("PAD FAIL files-document-light reader.ready: '0' want 1 (the document has drawn)")
    expect(fails('13p', doc('13p', 712, 'none'), 'files-document-light', 'reader=1')).toContain('reader.ready: no note want 1 (the document has drawn)')
    // Not drawn and the companion missing at 1056: both are named.
    const both = fails('13l', doc('13l', 1056, 'none', '0'), 'files-document-light', 'reader=1')
    expect(both).toContain('reader.ready')
    expect(both).toContain('companion: none want beside')
    // A row that does not expect the reader is not held to the note.
    expect(judge('13p', { r: doc('13p', 712, 'none', '0') }).status).toBe(0)
    // The row opens the column itself (TC_TEST_PANEL=comments): a toggle an earlier row left off does not excuse it at 1056.
    const opens = { 'files-document-light': 'reader=1 companion=beside' }
    const shut = with_(doc('13l', 1056, 'none', '1'), { 'panel.wanted': '0' })
    expect(fails('13l', shut, 'files-document-light', 'reader=1 companion=beside')).toContain('companion: none want beside (reader 1056, desk, offered 1, panel 1)')
    expect(judge('13l', { 'files-document-light': doc('13l', 1056, 'beside', '1') }, opens).status).toBe(0)
    // Upright it still has no room, and none is right.
    expect(judge('13p', { 'files-document-light': doc('13p', 712, 'none', '1') }, opens).status).toBe(0)
  })

  it('a run whose every report is skipped judged nothing: exit 2', () => {
    const done = judge('13l', { '00-pairing-light': good('13l') })
    expect(done.status).toBe(2)
    expect(done.out).toContain('nothing to judge')
  })

  it('a shot the set names with no report fails; a turn\'s far stop is held at the turned window', () => {
    const done = judge('13l', { a: good('13l') }, { a: '', 'settings-light': 'measure=page' })
    expect(done.status).toBe(1)
    expect(done.out).toContain('PAD FAIL settings-light report: none want a layout report (the set names this shot)')
    expect(done.out).toContain('pad 13l: 1 PASS, 1 FAIL')
    expect(judge('13l', { 'cycle-turn-2': good('13p') }, { 'cycle-turn-2': 'turned=1' }).status).toBe(0)
    expect(fails('13l', good('13l'), 'cycle-turn-2', 'turned=1')).toContain('window: 1376x1032 want 1032x1376 (13p)')
  })

  it('a bad call is exit 2; --explain prints the contract with every note the probe writes', () => {
    expect(spawnSync('python3', [checker], { encoding: 'utf8' }).status).toBe(2)
    expect(spawnSync('python3', [checker, '12l', tmpdir()], { encoding: 'utf8' }).status).toBe(2)
    expect(spawnSync('python3', [checker, '13l', scratch('tc-pad-empty-')], { encoding: 'utf8' }).status).toBe(2)
    const explain = spawnSync('python3', [checker, '--explain'], { encoding: 'utf8' })
    expect(explain.status).toBe(0)
    for (const note of ['frame', 'tabs', 'tabs.band', 'content.top.<col>', 'bar.bottom.<col>', 'sidebar.wanted', 'sidebar.shown', 'sidebar.width',
      'sidebar.over', 'sidebar.guest', 'panel.wanted', 'panel.shown', 'panel.width', 'panel.section', 'detail.width', 'measure.kind', 'measure.left',
      'measure.right', 'dock.left', 'dock.right', 'beside', 'beside.width', 'chat.width', 'framed', 'framed.size', 'chrome.bottom', 'companion', 'companion.offered',
      'row.top.<col>', 'inset.top.<col>', 'panel.frame', 'reader.width', 'reader.ready']) expect(explain.stdout).toMatch(new RegExp(`^  ${note.replace(/[.<>]/g, '\\$&')} `, 'm'))
  })

  describe('--cycle', () => {
    const stop = (notes: Notes = {}, more: Record<string, unknown> = {}) => ({
      route: { tab: 'home', thread: 'ios-chat-agents', segment: 'chat', depth: 1 },
      notes: { frame: 'desk', draftChars: '39', sheet: 'resources', 'sidebar.chosen': 'shown', 'panel.wanted': '1', topRow: '12', ...notes },
      rowInits: { rows: 9, inits: 9, violations: 0 }, ...more
    })
    function cycle(prefix: string, stops: unknown[], draft = '39') {
      const dir = scratch('tc-pad-cycle-')
      mkdirSync(join(dir, 'layout'))
      stops.forEach((s, i) => writeFileSync(join(dir, 'layout', `${prefix}-${i + 1}.json`), JSON.stringify(s)))
      const done = spawnSync('python3', [checker, '--cycle', dir, prefix, '--draft', draft], { encoding: 'utf8' })
      return { status: done.status, out: done.stdout }
    }
    it('passes when the route, draft, sheet, his choices and the reader\'s row come through', () => {
      expect(cycle('cycle-turn', [stop(), stop(), stop()])).toEqual({ status: 0, out: 'pad cycle cycle-turn PASS (3 stops)\n' })
      // The panel cycle presses his panel toggle; his list stays.
      expect(cycle('cycle-panel', [stop(), stop({ 'panel.wanted': '0' }), stop()]).status).toBe(0)
    })
    it('names what did not come through', () => {
      expect(cycle('cycle-turn', [stop(), stop({ draftChars: '0' })]).out).toContain('PAD FAIL cycle-turn-2 draftChars: 0 want 39')
      expect(cycle('cycle-turn', [stop(), stop({ sheet: 'none' })]).out).toContain('PAD FAIL cycle-turn-2 sheet: none want the sheet that was up')
      expect(cycle('cycle-turn', [stop(), stop({ 'sidebar.chosen': 'hidden' })]).out).toContain('PAD FAIL cycle-turn-2 sidebar.chosen: hidden want shown (his, never written by the cycle)')
      expect(cycle('cycle-turn', [stop(), stop({ 'panel.wanted': '0' })]).out).toContain('PAD FAIL cycle-turn-2 panel.wanted: 0 want 1')
      expect(cycle('cycle-panel', [stop(), stop({ 'sidebar.chosen': 'hidden' })]).out).toContain('cycle-panel-2 sidebar.chosen: hidden want shown')
      expect(cycle('cycle-turn', [stop(), stop({ topRow: '30' })]).out).toContain('PAD FAIL cycle-turn-2 topRow: 30 want 12')
      expect(cycle('cycle-turn', [stop({ atBottom: '1' }), stop({ atBottom: '1', topRow: '30' })]).status).toBe(0)
      expect(cycle('cycle-turn', [stop(), stop({}, { rowInits: { violations: 2 } })]).out).toContain('PAD FAIL cycle-turn-2 rowInits.violations: 2 want 0 (no row made twice)')
      expect(cycle('cycle-turn', [stop(), stop({}, { route: { tab: 'home', depth: 0 } })]).out).toContain('PAD FAIL cycle-turn-2 route:')
      expect(cycle('cycle-turn', [stop(), { notes: {} }]).out).toContain('PAD FAIL cycle-turn-2 frame: no note want the probe to run')
      expect(cycle('cycle-turn', [stop()])).toMatchObject({ status: 1, out: expect.stringContaining('PAD FAIL cycle-turn stops: 1 want 2 or more') })
    })
  })
})

// ---- The lengths, held to the Swift ----

describe('pad_check.py mirrors DeskFrame.swift', () => {
  it('every length it uses is the Swift constant\'s, read from the source', () => {
    const desk = readFileSync(deskFrame, 'utf8')
    const pose = readFileSync(threadPose, 'utf8')
    const deskLet = (name: string) => {
      const m = desk.match(new RegExp(`public static let ${name}: CGFloat = (\\d+)`))
      expect(m, `Desk.${name}`).not.toBeNull()
      return Number(m![1])
    }
    const cap = (kind: string) => {
      const m = desk.match(new RegExp(`case \\.${kind}: (\\d+)`))
      expect(m, `PageMeasure.${kind}`).not.toBeNull()
      return Number(m![1])
    }
    const poseLet = (name: string) => Number(pose.match(new RegExp(`public static let ${name}: CGFloat = (\\d+)`))![1])
    const edge = Number(desk.match(/public static let edge: CGFloat = (\d+)/)![1])
    const swift = {
      'Desk.width': deskLet('width'), 'Desk.sidebar': deskLet('sidebar'), 'Desk.panel': deskLet('panel'), 'Desk.thread': deskLet('thread'),
      'Desk.twoPane': deskLet('twoPane'), 'Desk.chatBeside': deskLet('chatBeside'), 'Desk.companion': deskLet('companion'),
      'Desk.bothSides': deskLet('sidebar') + deskLet('thread') + deskLet('panel'),
      'ThreadPose.minHero': poseLet('minHero'), 'ThreadPose.minChat': poseLet('minChat'), 'PageMeasure.edge': edge,
      'PageMeasure.chat': cap('chat'), 'PageMeasure.page': cap('page'), 'PageMeasure.document': cap('document'), 'PageMeasure.mail': cap('mail')
    }
    // Desk.bothSides is the sum in the Swift too, not a number of its own.
    expect(desk).toContain('public static let bothSides: CGFloat = sidebar + thread + panel')
    expect(swift).toEqual({
      'Desk.width': 1000, 'Desk.sidebar': 320, 'Desk.panel': 320, 'Desk.thread': 480, 'Desk.twoPane': 800, 'Desk.chatBeside': 420, 'Desk.companion': 900,
      'Desk.bothSides': 1120, 'ThreadPose.minHero': 320, 'ThreadPose.minChat': 360, 'PageMeasure.edge': 16,
      'PageMeasure.chat': 768, 'PageMeasure.page': 720, 'PageMeasure.document': 640, 'PageMeasure.mail': 680
    })
    const python = JSON.parse(spawnSync('python3', [checker, '--lengths'], { encoding: 'utf8' }).stdout)
    expect(python).toEqual(swift)
  })

  it('the beside rules it mirrors are still ThreadPose\'s', () => {
    const pose = readFileSync(threadPose, 'utf8').replace(/\s+/g, ' ')
    const py = readFileSync(checker, 'utf8')
    // besideColumns: the chat at most Desk.chatBeside, the pane's floor kept, floored to a point; nil under minChat.
    expect(pose).toContain('let chat = floor(min(Desk.chatBeside, width - hairline - minHero)) guard chat >= minChat else { return nil }')
    expect(py).toContain('chat = math.floor(min(CHAT_BESIDE, body - hairline - MIN_HERO))')
    // besideFits: the desk, and the window less a standing panel holds two panes.
    expect(pose).toContain('return window - (panelShown ? Desk.panel : 0) >= Desk.twoPane')
    expect(py).toContain("return frame == 'desk' and window - (PANEL if panel_shown else 0) >= TWO_PANE")
  })
})
