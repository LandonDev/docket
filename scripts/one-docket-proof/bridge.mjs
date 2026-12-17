import { get as httpGet } from 'node:http'
import { createServer, connect } from 'node:net'
import { once } from 'node:events'

const endpoint = (value) =>
  typeof value === 'number' ? { host: '127.0.0.1', port: value } : { path: value }

// The only path between namespaces is a Unix socket under the private run directory.
export async function bridge(from, to) {
  const server = createServer((input) => {
    const output = connect(endpoint(to))
    input.on('error', () => output.destroy()).on('close', () => output.destroy())
    output.on('error', () => input.destroy()).on('close', () => input.destroy())
    input.pipe(output).pipe(input)
  })
  server.listen(endpoint(from))
  await once(server, 'listening')
  return server
}

export function get(dir, path) {
  return new Promise((resolve, reject) => {
    const req = httpGet({ socketPath: dir + '/in.sock', path, agent: false }, (res) => {
      let body = ''
      res.on('data', (chunk) => {
        body += chunk
      })
      res.on('end', () => resolve(body))
      res.on('error', reject)
    })
    req.on('error', reject)
    req.setTimeout(5000, () => req.destroy(Error('Timed out')))
  })
}

export function verify({ active, resumes, log, sockets, port }) {
  if (
    active ||
    resumes ||
    /the grant is removed|deleted here|\[peers\].*(dial|connect|register)|threads? resumed after restart/i.test(
      log
    )
  )
    throw Error('Copy tried to start work or contact a peer. Inspect app.log.')
  if (!log.includes('[remote] listening on 127.0.0.1:' + port))
    throw Error('Missing listener in app.log')
  let listening = false
  for (const line of sockets.trim().split('\n')) {
    const [, state, , , local, peer] = line.split(/\s+/)
    if (state === 'LISTEN' && local === '127.0.0.1:' + port) listening = true
    if (!/^(127\.|\[::1\])/.test(local) || (state !== 'LISTEN' && !/^(127\.|\[::1\])/.test(peer)))
      throw Error('Unexpected socket in copy: ' + line)
  }
  if (!listening) throw Error('Expected loopback listener')
}
