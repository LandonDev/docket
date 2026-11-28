import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const script = resolve(import.meta.dirname, 'ios-sim-proof.sh')
const text = readFileSync(script, 'utf8')

describe('scripts/ios-sim-proof.sh TC_PROOF_FORCE_APPEARANCE', () => {
  it('refuses a mode that is not light or dark before it touches a simulator', () => {
    const r = spawnSync('bash', [script], { encoding: 'utf8', env: { ...process.env, DEVELOPER_DIR: '/nowhere', TC_PROOF_FORCE_APPEARANCE: 'sepia' } })
    expect(r.status).toBe(2)
    expect(r.stderr).toContain('TC_PROOF_FORCE_APPEARANCE is light or dark, not sepia')
  })

  it('every theme switch a set makes goes through the one helper that honours the forced mode', () => {
    expect(text).toContain('appearance() { xcrun simctl ui "$TC_SIM_UDID" appearance "${TC_PROOF_FORCE_APPEARANCE:-$1}"')
    // The only direct call left is the exit trap's, which hands the device back in light.
    const direct = text.split('\n').filter((l) => /simctl ui "\$TC_SIM_UDID" appearance /.test(l) && !l.startsWith('appearance()'))
    expect(direct).toEqual(['  xcrun simctl ui "$TC_SIM_UDID" appearance light >/dev/null 2>&1 || true'])
  })

  it('every screenshot the script takes by name carries the forced tag', () => {
    const shots = text.split('\n').filter((l) => /simctl io "\$TC_SIM_UDID" screenshot .*\$OUT\/shots\//.test(l))
    expect(shots.length).toBeGreaterThan(3)
    for (const l of shots) expect(l).toContain('$FORCED.png"')
  })
})
