import { execFileSync } from 'node:child_process'

// Keep these numbers independent of the contents of the copied database.
export const tunnelPort = 18643
export const debugPort = 18644
export const localPort = 18645
export const ports = Object.freeze([tunnelPort, debugPort, localPort])

export function listenerOwners(text, run, pids, ready) {
  const owners = new Map()
  let pid
  for (const line of text.split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1))
    if (!line.startsWith('n')) continue
    const port = Number(line.match(/^n127\.0\.0\.1:(\d+)$/)?.[1])
    const valid =
      port === tunnelPort ? pid === run.tunnel : pids.includes(pid) && (!ready || pid === run.pid)
    if (
      !Number.isSafeInteger(pid) ||
      pid <= 1 ||
      !ports.includes(port) ||
      !valid ||
      owners.has(port)
    )
      throw Error('Unexpected proof listener or owner')
    owners.set(port, pid)
  }
  if (!owners.has(tunnelPort) || (ready && owners.size !== ports.length))
    throw Error('Missing proof listener')
  return owners
}

export function listeners(run, pids, ready = true) {
  const output = execFileSync(
    '/usr/sbin/lsof',
    ['-nP', '-iTCP:' + ports.join(','), '-sTCP:LISTEN', '-Fpn'],
    {
      encoding: 'utf8',
      timeout: 1800,
      stdio: ['ignore', 'pipe', 'pipe']
    }
  )
  return listenerOwners(output, run, pids, ready)
}

// lsof shows accepted sockets in the opposite direction. Only the verified
// listener's own PID can claim an ephemeral peer as an incoming connection.
export function checkConnection(path, pid, owners) {
  if (!path.includes('->') || path.startsWith('/')) return
  const socket = path.match(/^(\S+):(\d+)->(\S+):(\d+)(?:\s|$)/)
  if (!socket) {
    if (/:\d+->/.test(path)) throw Error('Unexpected network endpoint')
    return // Unix-domain socket or pipe.
  }
  const [, source, from, destination, to] = socket
  if (source !== '127.0.0.1' || destination !== '127.0.0.1') throw Error('Non-loopback connection')
  if (owners?.get(Number(from)) === pid && Number.isSafeInteger(pid)) return
  if (!ports.includes(Number(to)) || !owners?.has(Number(to)))
    throw Error('Connection to an unowned loopback port')
}

// Bind the proof numbers together so an existing listener blocks preflight.
// The fourth socket stays outside the allow list. Never send data to it.
export async function withReservations(check) {
  const { createServer } = await import('node:net')
  const { once } = await import('node:events')
  const held = []
  try {
    for (const port of [...ports, 0]) {
      const server = createServer((socket) => socket.destroy())
      held.push(server)
      server.listen({ port, host: '127.0.0.1', exclusive: true })
      await once(server, 'listening')
    }
    return await check(held.at(-1).address().port)
  } finally {
    for (const server of held) server.close()
  }
}
