import { isIP } from 'node:net'

/**
 * Address literals as bytes, for every check that judges one: the desktop browser's fence (fence.ts), the box's
 * (box/fence.ts, through remote/tempcodeOrigins.ts `address` and remote/addressGuard.ts). An IPv4 address written
 * inside IPv6 is that IPv4 address everywhere, so no spelling passes where the plain one would not.
 */

/** An IPv4 literal as four bytes; null when it is not one. */
export const v4 = (host: string): number[] | null => {
  const parts = host.split('.')
  if (parts.length !== 4) return null
  const bytes = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : NaN))
  return bytes.every((b) => b >= 0 && b <= 255) ? bytes : null
}

/** An IPv6 literal as sixteen bytes; null when it is not one. A zone (`%en0`) is dropped. */
export function v6(host: string): number[] | null {
  const bare = host.replace(/^\[|\]$/g, '').split('%')[0]!
  if (isIP(bare) !== 6) return null
  let text = bare
  const tail = /^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/.exec(text)
  if (tail) {
    const b = v4(tail[2]!)
    if (!b) return null
    text = `${tail[1]}${((b[0]! << 8) | b[1]!).toString(16)}:${((b[2]! << 8) | b[3]!).toString(16)}`
  }
  const [head, rest] = text.split('::') as [string, string | undefined]
  const left = head ? head.split(':') : []
  const right = rest ? rest.split(':') : []
  const groups = rest === undefined ? left : [...left, ...Array.from({ length: 8 - left.length - right.length }, () => '0'), ...right]
  if (groups.length !== 8) return null
  return groups.flatMap((g) => {
    const n = parseInt(g, 16)
    return [n >> 8, n & 255]
  })
}

/**
 * The IPv4 address an IPv6 one carries, as four bytes: mapped (`::ffff:0:0/96`), translated (`::ffff:0:0:0/96`) and the
 * NAT64 prefix (`64:ff9b::/96`). Every check of an address reads it through this, so no spelling of an IPv4 address
 * passes where the plain one would not.
 */
export function embeddedV4(b: readonly number[]): number[] | null {
  if (b.length !== 16) return null
  const zeros = (from: number, to: number): boolean => b.slice(from, to).every((x) => x === 0)
  const mapped = zeros(0, 10) && b[10] === 255 && b[11] === 255
  const translated = zeros(0, 8) && b[8] === 255 && b[9] === 255 && zeros(10, 12)
  const nat64 = b[0] === 0 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b && zeros(4, 12)
  return mapped || translated || nat64 ? b.slice(12) : null
}

/** The IPv4 address an IPv6 literal carries, dotted (`::ffff:0a00:0001` → `10.0.0.1`); null when it carries none. */
export function v4Inside(host: string): string | null {
  const six = v6(host)
  const four = six ? embeddedV4(six) : null
  return four ? four.join('.') : null
}
