import { existsSync } from 'node:fs'
import { root, read, rpc, save } from './data.mjs'

const methods = ['workspace.list', 'project.list', 'work.links.list', 'hosts.facts']
function check(part) {
  if (
    !['workspace.list', 'project.list'].every(
      (k) => Array.isArray(part[k]) && part[k].every((row) => typeof row?.id === 'string')
    )
  )
    throw Error('Expected workspace and project arrays with IDs')
  const facts = part['hosts.facts']
  const links = part['work.links.list']
  if (facts !== undefined && (!Array.isArray(facts?.hosts) || !Array.isArray(facts.order)))
    throw Error('Expected hosts.facts with hosts and order')
  if (links !== undefined && !Array.isArray(links?.links))
    throw Error('Expected work.links.list with links')
  const id = part.environmentId ?? facts?.hosts.find((h) => h.own)?.environmentId
  if (!id || typeof id !== 'string')
    throw Error('Expected environmentId or an own host in hosts.facts')
  return id
}

export function merge(previous, box, parts) {
  const computers = { ...previous.computers, box }
  const seen = new Set(['box'])
  for (const [name, part] of parts) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(name) || seen.has(name))
      throw Error('Invalid, duplicate or reserved computer name')
    seen.add(name)
    computers[name] = part
  }
  const ids = Object.values(computers).map(check)
  if (new Set(ids).size !== ids.length) throw Error('Two parts describe the same computer')
  return { ...previous, takenAt: new Date().toISOString(), computers }
}

if (process.argv[1] === import.meta.filename) {
  const path = root + '/catalog.json'
  const parts = process.argv.slice(2).map((arg) => {
    const split = arg.indexOf('=')
    if (split < 1) throw Error('Use computer=file.json')
    return [arg.slice(0, split), read(arg.slice(split + 1))]
  })
  const box = Object.fromEntries(methods.map((method) => [method, rpc(method)]))
  const dump = merge(existsSync(path) ? read(path) : {}, box, parts)
  save(path, dump)
  const hosts = box['hosts.facts'].hosts
  const complete = Object.values(dump.computers).filter((c) => methods.every((k) => k in c))
  console.log({
    parts: Object.keys(dump.computers).length,
    complete: complete.length,
    workspaces: box['workspace.list'].length,
    projects: box['project.list'].length,
    links: box['work.links.list'].links.length,
    hosts: hosts.length,
    up: hosts.filter((h) => h.link === 'up').length
  })
}
