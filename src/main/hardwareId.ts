import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { HARDWARE_SALT, type HardwareRead } from '../shared/hardware'

/**
 * This machine's stamp and model, read once at launch beside Electron's ready
 * (docs/agents/several-computers.md "The hardware stamp"). The platform's own id (macOS `IOPlatformUUID`, Linux
 * `/etc/machine-id`, Windows `MachineGuid`) never leaves this file: what is kept and sent is its hash with a fixed
 * salt, so one machine has one stamp under any environment id. A read that fails gives no stamp, never a made-up
 * one.
 */

/** The stamp of a platform id. `scripts/mac/start-fresh.sh` hashes the same way; hardwareId.test.ts holds both to one value. */
export function hardwareStamp(platformId: string): string {
  return createHash('sha256').update(`${HARDWARE_SALT}:${platformId.trim().toLowerCase()}`).digest('hex')
}

export interface HardwareDeps {
  run: (command: string, args: string[]) => Promise<string>
  read: (path: string) => Promise<string>
  env: NodeJS.ProcessEnv
}

const real: HardwareDeps = {
  run: (command, args) =>
    new Promise((resolve, reject) => {
      execFile(command, args, { timeout: 3_000, windowsHide: true }, (err, stdout) => (err ? reject(err) : resolve(stdout)))
    }),
  read: (path) => readFile(path, 'utf8'),
  env: process.env
}

const quiet = async (read: () => Promise<string>): Promise<string | null> => {
  try {
    return (await read()).trim() || null
  } catch {
    return null
  }
}

/** `"IOPlatformUUID" = "…"` and `"model" = <"Mac17,11">` in `ioreg -rd1 -c IOPlatformExpertDevice`. */
export function parseIoreg(out: string): { id: string | null; model: string | null } {
  return {
    id: /"IOPlatformUUID"\s*=\s*"([^"]+)"/.exec(out)?.[1] ?? null,
    model: /"model"\s*=\s*<"([^"]+)">/.exec(out)?.[1] ?? null
  }
}

/** The value of one `reg query … /v <name>` line: `    MachineGuid    REG_SZ    1b2c…`. */
export function parseReg(out: string, name: string): string | null {
  for (const line of out.split(/\r?\n/)) {
    const cells = line.trim().split(/\s{2,}|\t+/)
    if (cells[0] === name && cells.length >= 3) return cells.slice(2).join(' ').trim() || null
  }
  return null
}

async function platformRead(platform: string, deps: HardwareDeps): Promise<{ id: string | null; model: string | null }> {
  if (platform === 'darwin') {
    const out = await quiet(() => deps.run('/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice']))
    return out ? parseIoreg(out) : { id: null, model: null }
  }
  if (platform === 'win32') {
    const reg = join(deps.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe')
    const [id, model] = await Promise.all([
      quiet(() => deps.run(reg, ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'])),
      quiet(() => deps.run(reg, ['query', 'HKLM\\HARDWARE\\DESCRIPTION\\System\\BIOS', '/v', 'SystemProductName']))
    ])
    return { id: id ? parseReg(id, 'MachineGuid') : null, model: model ? parseReg(model, 'SystemProductName') : null }
  }
  const [id, model] = await Promise.all([
    quiet(() => deps.read('/etc/machine-id')).then((found) => found ?? quiet(() => deps.read('/var/lib/dbus/machine-id'))),
    quiet(() => deps.read('/sys/devices/virtual/dmi/id/product_name'))
  ])
  return { id, model }
}

/**
 * Read this machine. `TEMP_CODE_HARDWARE_ID` stands in for the platform id in an isolated instance only (one with
 * `TEMP_CODE_USER_DATA`), so a proof can play two machines on one; the installed app never reads it. Never throws.
 */
export async function readHardware(platform: string = process.platform, deps: Partial<HardwareDeps> = {}): Promise<HardwareRead> {
  const all = { ...real, ...deps }
  const { id, model } = await platformRead(platform, all).catch(() => ({ id: null, model: null }))
  const played = all.env.TEMP_CODE_USER_DATA ? all.env.TEMP_CODE_HARDWARE_ID?.trim() : undefined
  const platformId = played || id
  return { stamp: platformId ? hardwareStamp(platformId) : null, model }
}
