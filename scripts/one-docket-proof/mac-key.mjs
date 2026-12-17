import { createServer, request } from 'node:http'
import { once } from 'node:events'
import { createHash } from 'node:crypto'
import { helperDir, macRun, read, root, rpc } from './data.mjs'

// Only the copy namespace can reach its admin socket. No caller supplies RPC
// methods, capabilities, connection details or key material.
export async function macSocket(dir, environmentId, call = rpc) {
  const data = dir + '/data'
  let issued
  const server = createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    try {
      if (call('remote.status', {}, data).environmentId !== environmentId) throw Error()
      if (req.method === 'GET' && req.url === '/info')
        return res.end(JSON.stringify({ environmentId, ...issued }))
      if (req.method !== 'POST' || req.url !== '/key') throw Error()
      if (issued) call('remote.keys.revoke', { id: issued.keyId }, data)
      const { token, key } = call(
        'remote.keys.create',
        {
          name: 'Proof Mac',
          audience: 'client',
          caps: ['read', 'operate', 'approve', 'admin']
        },
        data
      )
      issued = {
        keyId: key.id,
        digest: createHash('sha256').update(token).digest('hex'),
        caps: key.caps
      }
      res.end(JSON.stringify({ environmentId, ...issued, token }))
    } catch {
      res.writeHead(400).end()
    }
  })
  server.listen(dir + '/mac.sock')
  await once(server, 'listening')
  return server
}

if (process.argv[1] === import.meta.filename) {
  const dir = root + '/' + macRun
  const { environmentId, commit, name } = read(dir + '/ready.json')
  if (name !== macRun) throw Error('Wrong Mac rehearsal run')
  if (import.meta.dirname !== helperDir(commit)) throw Error('Use the pinned helper')
  const liveId = read('/srv/agents/temp-code-data/environment.json').id
  const mint = process.argv[2] === 'mac-key'
  if (
    !liveId ||
    !environmentId ||
    environmentId === liveId ||
    read(dir + '/run.json').mode !== 'copy'
  )
    throw Error('Expected a separate running copy')
  if (mint && process.stdout.isTTY) throw Error('Pipe directly into the Mac profile helper')
  const req = request(
    { socketPath: dir + '/mac.sock', method: mint ? 'POST' : 'GET', path: mint ? '/key' : '/info' },
    async (res) => {
      let body = ''
      for await (const block of res) body += block
      if (res.statusCode !== 200) throw Error('Copy refused Mac credentials')
      const data = JSON.parse(body)
      if (data.environmentId !== environmentId) throw Error('Wrong copy')
      process.stdout.write(JSON.stringify({ ...data, liveId, commit }) + '\n')
    }
  )
  req.end()
}
