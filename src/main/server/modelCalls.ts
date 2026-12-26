import { appendFile, mkdir, rename, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { personsDesktop } from '../headless'

/**
 * One line of numbers for each call to a model, in `<userData>/logs/model-calls.log` (rotated once to `.1` at 2 MB): what
 * the wait for the first byte is made of. If it climbs with `sent`, it is the upload; if it does not, it is the provider or
 * the connection. No text, no account, no thread.
 *
 *   on=mac model=claude-opus-5-6 status=200 sends=1 body=1712345 sent=513220 gzip=yes zip=21 left=840 first=1905 conn=reused proto=h2
 *
 * `sends`: how often the call went out (a refused encoding, another account); the rest is of the last time. `body` the bytes
 * the CLI gave, `sent` those that went out. `zip`, `left`, `first`: ms to make it smaller, then from the send until the
 * system took its last piece (its own buffer is not seen, so the line itself may still be busy) and until the first byte
 * of the answer. `-`: not known, or it never came.
 */
export interface ModelCall {
  model: string | null
  status: number | null
  sends: number
  body: number | null
  sent: number | null
  gzip: 'yes' | 'no' | 'refused'
  zipMs: number | null
  leftMs: number | null
  firstMs: number | null
  conn: 'new' | 'reused' | 'queued' | null
  proto: string | null
}

const ROTATE_BYTES = 2 * 1024 * 1024
/** Lines that may wait for a slow disk; past it new ones are left out. */
const WAITING_MAX = 1_000

const show = (value: string | number | null): string => (value === null ? '-' : typeof value === 'number' ? String(Math.round(value)) : value.replace(/[^\w.:/-]/g, '_').slice(0, 80) || '-')

export function callLine(on: string, c: ModelCall): string {
  return `on=${on} model=${show(c.model)} status=${show(c.status)} sends=${c.sends} body=${show(c.body)} sent=${show(c.sent)} gzip=${c.gzip} zip=${show(c.zipMs)} left=${show(c.leftMs)} first=${show(c.firstMs)} conn=${show(c.conn)} proto=${show(c.proto)}`
}

const computerKind = (env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string =>
  !personsDesktop(env, platform) ? 'box' : platform === 'darwin' ? 'mac' : platform === 'win32' ? 'pc' : 'linux'

export class ModelCallLog {
  private waiting = 0
  private last: Promise<void> = Promise.resolve()
  private bytes: number | null = null
  private readonly file: string

  constructor(logDir: string, private readonly on = computerKind(), private readonly rotateBytes = ROTATE_BYTES) {
    this.file = join(logDir, 'model-calls.log')
  }

  write(call: ModelCall): void {
    if (this.waiting >= WAITING_MAX) return
    this.waiting++
    const line = `${new Date().toISOString()} ${callLine(this.on, call)}\n`
    // A log that cannot be written costs its line, never the call.
    this.last = this.last.then(() => this.append(line)).catch(() => {}).then(() => void this.waiting--)
  }

  /** Until every line so far is on its way to the disk. */
  flush(): Promise<void> {
    return this.last
  }

  private async append(line: string): Promise<void> {
    if (this.bytes === null) {
      await mkdir(dirname(this.file), { recursive: true })
      this.bytes = await stat(this.file).then((s) => s.size, () => 0)
    }
    if (this.bytes >= this.rotateBytes) {
      await rename(this.file, `${this.file}.1`)
      this.bytes = 0
    }
    await appendFile(this.file, line)
    this.bytes += line.length
  }
}
