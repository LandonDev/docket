import { execFile } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import { ROLE_TAGS, STATE_WORDS } from '../src/shared/computer/observation'
import { COMPUTER_METHODS } from '../src/shared/computer/protocol'
import { GENERATED_DIR, pascal } from './gen-swift-contract'
import { COMPUTER_GENERATED_DIR, INPUT_GENERATED_DIR, OBSERVATION_TABLES_DIR, emitInputTables, emitObservationTables, generateComputer } from './gen-swift-computer'
import { QUOTE_VECTORS_PATH, quoteVectors } from './quote-vectors'

// The computer wire's Swift, pinned on the generated text: the box cannot
// build the service, so the names the Swift threads code against are proven
// here, and the committed files are held to the generator.

const files = generateComputer()
const onDisk = (dir: string): Record<string, string> =>
  Object.fromEntries(readdirSync(dir).filter((f) => f.endsWith('.swift')).map((f) => [f, readFileSync(join(dir, f), 'utf8')]))

describe('the computer Swift', () => {
  it('is deterministic and is what Generated/ holds', () => {
    expect(generateComputer()).toEqual(files)
    expect(onDisk(COMPUTER_GENERATED_DIR)).toEqual(files)
    expect(Object.keys(files).sort()).toEqual(['ComputerNotification.swift', 'Contract.swift', 'Enums.swift', 'HostNotification.swift', 'Methods.swift', 'StepResult.swift', 'Types.swift'])
  })

  it('leaves the iOS contract as it was', async () => {
    // the whole wire schema, seconds of work that never pauses: in a process of its own, as gen-swift-contract.test.ts
    const { stdout } = await promisify(execFile)('bun', ['scripts/lib/swiftContractPasses.ts'], { cwd: join(__dirname, '..'), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    expect(onDisk(GENERATED_DIR)).toEqual((JSON.parse(stdout) as Record<string, string>[])[0])
  }, 180_000)

  it('declares one method type per method and every union with an unknown case', () => {
    const methods = files['Methods.swift']
    for (const name of Object.keys(COMPUTER_METHODS)) expect(methods).toContain(`public enum ${pascal(name)}: ContractMethod`)
    expect(methods).toContain('public typealias Output = Observation')
    expect(methods).toContain('public typealias Params = Empty')
    for (const file of ['StepResult.swift', 'ComputerNotification.swift', 'HostNotification.swift']) expect(files[file]).toContain('case unknown(JSONValue)')
    expect(files['StepResult.swift']).toContain('case notRun(NotRunStep)')
    expect(files['ComputerNotification.swift']).toContain('case captureFrame(CaptureFrameNotification)')
    expect(files['HostNotification.swift']).toContain('case cancel(CancelHostNotification)')
  })

  it("writes the observation grammar's tables for the AX reader, and the committed file is that", () => {
    const tables = emitObservationTables()
    expect(readFileSync(join(OBSERVATION_TABLES_DIR, 'ObservationTables.swift'), 'utf8')).toBe(tables)
    expect(readdirSync(OBSERVATION_TABLES_DIR)).toEqual(['ObservationTables.swift'])
    for (const [key, word] of Object.entries(ROLE_TAGS)) expect(tables).toContain(`        ${JSON.stringify(key)}: ${JSON.stringify(word)}`)
    expect(tables).toContain('"pop up": ["press", "show menu"]')
    expect(tables).toContain('public static let ambientActions: Set<String> = ["AXShowMenu", "AXScrollToVisible"]')
    expect(tables).toContain(`public static let stateWords: [String] = [${STATE_WORDS.map((w) => JSON.stringify(w)).join(', ')}]`)
    expect(tables).toContain('public static let headerSeparator = " · "')
    expect(tables).not.toMatch(/\$\{|\\u/)
  })

  it("holds the AX reader's quoting vectors to JSON.stringify", () => {
    expect(readFileSync(QUOTE_VECTORS_PATH, 'utf8')).toBe(quoteVectors())
    for (const { input, quoted } of JSON.parse(quoteVectors()) as { input: string; quoted: string }[]) expect(quoted).toBe(JSON.stringify(input))
  })

})

describe('the Input tables', () => {
  const tables = emitInputTables()

  it('are deterministic and are what Input/Generated holds', () => {
    expect(emitInputTables()).toEqual(tables)
    expect(onDisk(INPUT_GENERATED_DIR)).toEqual(tables)
  })

})
