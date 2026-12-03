/**
 * Run on the Windows rig (scripts/proof-r-drive-move.sh): Docket's own copy and check (files/write.ts
 * `copyNoReplace`, as a move across places calls it) against a real drive letter over SMB, `R:`, a share of the
 * guest's own folder. Dummy files only, named "TempCode proof …". Prints one JSON line a step, then PROOF OK.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { noBinDrive } from '@shared/work/files'
import { copyNoReplace, writeSeams } from '../../src/main/server/work/files/write'
import { driveOf } from '../../src/main/server/work/office/files/reach'

let failed = 0
const say = (step: string, ok: boolean, got: unknown): void => {
  if (!ok) failed++
  console.log(JSON.stringify({ step, ok, got }))
}
const sha = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex')
const bytes = (n: number, seed: number): Buffer => {
  const b = Buffer.alloc(n)
  for (let i = 0; i < n; i += 4096) b.writeUInt32LE((i * 2654435761 + seed) >>> 0, i)
  return b
}

async function main(): Promise<void> {
  const drive = 'R:\\TempCode proof drive'
  const team = join(process.env.USERPROFILE!, 'TempCode proof library', 'Sport Programs')
  rmSync(drive, { recursive: true, force: true })
  rmSync(team, { recursive: true, force: true })
  mkdirSync(drive, { recursive: true })
  mkdirSync(team, { recursive: true })
  const fence = { roots: ['R:\\', join(process.env.USERPROFILE!, 'TempCode proof library')] }
  say('R: is a drive with no bin, as the place reads it', noBinDrive(drive) === 'R:' && driveOf(drive) === 'R:', [noBinDrive(drive), driveOf(drive)])

  // A file from R: into the shared folder: the copy read back whole, its hash the source's.
  const roster = join(drive, 'TempCode proof roster.xlsx')
  writeFileSync(roster, bytes(5 * 1024 * 1024, 1))
  const copy = await copyNoReplace(fence, roster, team, 'TempCode proof roster.xlsx', { whole: true })
  say('a file from R: is copied and checked whole', existsSync(copy) && sha(copy) === sha(roster), [copy, sha(copy).slice(0, 12)])
  // The move's delete, for good, only after that check: R: has no bin.
  rmSync(roster)
  say('then the source leaves R:', !existsSync(roster) && existsSync(copy), null)

  // A copy that does not match is removed, and the source stays.
  const plan = join(drive, 'TempCode proof plan.docx')
  writeFileSync(plan, bytes(300 * 1024, 2))
  writeSeams.beforeCheck = (to) => writeFileSync(to, 'not the same bytes')
  const spoiled = await copyNoReplace(fence, plan, team, 'TempCode proof plan.docx', { whole: true }).then(() => 'copied', (e: Error) => e.message)
  delete writeSeams.beforeCheck
  say('a copy that fails its check is removed and the source stays', /did not match it, so the copy was removed/.test(spoiled) && existsSync(plan) && !existsSync(join(team, 'TempCode proof plan.docx')), spoiled)

  // Over 64 MB: a move checks every byte, a plain copy only the size.
  const video = join(drive, 'TempCode proof video.mp4')
  writeFileSync(video, bytes(70 * 1024 * 1024, 3))
  writeSeams.beforeCheck = (to) => {
    const b = readFileSync(to)
    b[b.length - 1] = (b[b.length - 1]! + 1) & 0xff
    writeFileSync(to, b)
  }
  const whole = await copyNoReplace(fence, video, team, 'TempCode proof video.mp4', { whole: true }).then(() => 'copied', (e: Error) => e.message)
  delete writeSeams.beforeCheck
  say('a 70 MB move-copy with one byte changed is caught', /did not match it/.test(whole) && existsSync(video), whole)

  // Into R:, the other way: the copy is read back from the drive itself (a kept version skips the hash there).
  const back = await copyNoReplace(fence, copy, drive, 'TempCode proof roster.xlsx', { whole: true }).then((p) => p, (e: Error) => e.message)
  say('a file into R: is copied and checked whole', existsSync(join(drive, 'TempCode proof roster.xlsx')) && sha(join(drive, 'TempCode proof roster.xlsx')) === sha(copy), back)

  rmSync(drive, { recursive: true, force: true })
  rmSync(join(process.env.USERPROFILE!, 'TempCode proof library'), { recursive: true, force: true })
  console.log(failed ? `PROOF FAILED ${failed}` : 'PROOF OK')
  process.exitCode = failed
}
void main()
