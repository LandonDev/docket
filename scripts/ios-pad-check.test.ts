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
    const hookKeys = new Set(['TC_TEST_PANEL', 'TC_TEST_BESIDE', 'TC_TEST_WINDOW', 'TC_SIDEBAR', 'TC_ITEM', 'TC_WORK_VIEW', 'TC_FILES', 'TC_LIFE_FIXTURES', 'TC_PAD_INBOX'])
    const expectKeys: Record<string, RegExp> = {
      panel: /^(shown|shut|absent)$/, section: /^(agents|results|changes|notes)$/, sidebar: /^(shown|hidden|guest)$/,
      measure: /^(chat|page|document|mail|column)$/, beside: /^(diff|file)$/, reader: /^1$/, frame: /^(stack|split|desk)$/, framed: /^\d+x\d+$/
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
      if (hooks.TC_TEST_PANEL) expect(hooks.TC_TEST_PANEL).toMatch(/^(agents|results|changes|notes|shut)$/)
      if (hooks.TC_TEST_BESIDE) expect(hooks.TC_TEST_BESIDE).toMatch(/^(diff|file)$/)
      if (hooks.TC_SIDEBAR) expect(hooks.TC_SIDEBAR).toMatch(/^(shown|hidden|guest)$/)
      if (hooks.TC_PAD_INBOX) expect(hooks.TC_PAD_INBOX).toMatch(/^(healthy|faults)$/)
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
    expect(lines).toContain('shoot files-document-dark|work-view||||panel=|files=@folder/Regional trip/Travel memo.tcdoc|window=')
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
    const r = sourced('pad_resolve && mkdir -p "$OUT/shots/minip/layout" && pad_verdict; echo "rc=$?"', { TC_PAD: 'minip' })
    expect(r.out).toContain('PAD FAIL panel-agents-light report: none want a layout report (the set names this shot)')
    expect(r.out).toContain('PAD FAIL cycle-turn-2 report: none')
    expect(r.out).toContain('rc=1')
    expect(readFileSync(join(r.outDir, 'shots', 'minip', 'pad-check.txt'), 'utf8')).toContain('pad minip: 0 PASS, 53 FAIL')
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
function judge(size: string, reports: Record<string, Report | string>, wants?: Record<string, string>) {
  const dir = scratch('tc-pad-judge-')
  const layout = join(dir, 'layout')
  mkdirSync(layout)
  for (const [name, r] of Object.entries(reports)) writeFileSync(join(layout, `${name}.json`), typeof r === 'string' ? r : JSON.stringify(r))
  const args = [checker, size, dir]
  if (wants) {
    writeFileSync(join(dir, 'expect.tsv'), Object.entries(wants).map(([k, v]) => `${k}\t${v}`).join('\n') + '\n')
    args.push('--expect', join(dir, 'expect.tsv'))
  }
  const done = spawnSync('python3', args, { encoding: 'utf8' })
  return { status: done.status, out: done.stdout + done.stderr }
}
function fails(size: string, r: Report, name = 'shot-light', wants?: string) {
  const done = judge(size, { [name]: r }, wants === undefined ? undefined : { [name]: wants })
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

  it('beside: ThreadPose.besideColumns where besideFits, the chat giving way to keep the pane', () => {
    // The 13-inch on its side, a wide route (the list away), the panel open: 1,056 of body, a 420 chat.
    const wide = with_(good('13l'), { 'sidebar.wanted': '0', 'sidebar.shown': '0', 'detail.width': '1056', beside: 'file', 'beside.width': '635.5', 'chat.width': '420', 'measure.left': '652', 'measure.right': '1040', 'dock.left': '636', 'dock.right': '1056' })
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
    expect(fails('13p', with_(good('13p'), { beside: 'diff', 'beside.width': '291.5', 'chat.width': '420' }))).toContain('PAD FAIL shot-light beside: diff want none: besideFits is false (desk, window 1032)')
    const pushed = with_(good('13p'), { 'measure.kind': 'column', 'measure.left': '0', 'measure.right': '712' })
    expect(judge('13p', { 'beside-diff-chat-light': pushed }, { 'beside-diff-chat-light': 'beside=diff measure=chat' }).status).toBe(0)
    // Upright with the panel shut: 1,032 holds two panes.
    const shut = with_(good('13p'), { 'panel.wanted': '0', 'panel.shown': '0', 'sidebar.wanted': '0', 'detail.width': '1032', beside: 'diff', 'beside.width': '611.5', 'chat.width': '420', 'measure.left': '628', 'measure.right': '1016', 'dock.left': '612', 'dock.right': '1032' })
    expect(judge('13p', { s: shut }, { s: 'beside=diff measure=chat' }).status).toBe(0)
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
      'measure.right', 'dock.left', 'dock.right', 'beside', 'beside.width', 'chat.width', 'framed', 'framed.size', 'chrome.bottom', 'companion', 'companion.offered']) expect(explain.stdout).toMatch(new RegExp(`^  ${note.replace(/[.<>]/g, '\\$&')} `, 'm'))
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
