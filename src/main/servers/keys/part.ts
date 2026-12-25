import type { Server, ServerActor, ServerKey, ServersAnswer, ServersParams } from '@shared/contract-servers'
import { placesOfKey } from '@shared/servers/rules'
import { asServersError, ServersError } from '@shared/servers/words'
import type { ParsedKey } from 'ssh2'
import type { PartCall, ServiceCtx, ServicePart } from '../parts'
import { addKey, dropKey } from './authorizedKeys'
import { isEncrypted, KeyTextError, makeKeyText, openKey, publicOf } from './material'
import { trySignIn } from './prove'
import { addedByUs, addRow, dropRow, keyOf, makeTables, publish, renameRow, setInstalled } from './rows'
import { forgetOpened, loginSteps, onlyKey, openStoredKey } from './signIn'
import { inTurn, loginOf } from './turns'

/**
 * The keys' and the secrets' (docs/agents/servers.md "2. Keys"). Three rules hold in every handler:
 *   - a private key and a password go in and never come out: no answer, error, record or push holds one;
 *   - a way in is taken off a server only after another one signed in anew, and is put back if that one then fails;
 *   - the server's host key is the engine's to keep: a proof made here takes the kept one and no other.
 */
const serverOf = (svc: ServiceCtx, id: string): Server => {
  const server = svc.state().servers.find((s) => s.id === id)
  if (!server) throw new ServersError('not-found', { what: 'such server' })
  return server
}
const setServer = (svc: ServiceCtx, id: string, patch: Partial<Pick<Server, 'auth' | 'hasPassword'>>): void =>
  svc.change({ servers: svc.state().servers.map((s) => (s.id === id ? { ...s, ...patch, updatedAt: svc.now() } : s)) })
const usesKey = (server: Server, keyId: string): boolean => server.auth.by === 'key' && server.auth.keyId === keyId

const elsewhere = (key: Pick<ServerKey, 'name' | 'heldAt'>, server: Server): void => {
  if (key.heldAt !== server.reachFrom) throw new ServersError('key-elsewhere', { what: key.name, on: server.name })
}

async function make(svc: ServiceCtx, o: { name: string; kind?: 'ed25519' | 'rsa'; heldAt?: string | null }, by: ServerActor): Promise<ServerKey> {
  const text = await makeKeyText(o.kind ?? 'ed25519')
  try {
    return keep(svc, { name: o.name, heldAt: o.heldAt ?? null, from: 'made', by, text, key: openKey(text, null), phrase: null })
  } finally {
    text.fill(0)
  }
}

/** The sealed bytes first: a key that cannot be kept has no row. */
function keep(svc: ServiceCtx, o: { name: string; heldAt: string | null; from: ServerKey['from']; by: ServerActor; text: Buffer; key: ParsedKey; phrase: Buffer | null }): ServerKey {
  const id = svc.id('key')
  svc.secrets.set(`key:${id}`, o.text, true)
  if (o.phrase) svc.secrets.set(`passphrase:${id}`, o.phrase, false)
  addRow(svc, { id, name: o.name, ...publicOf(o.key, o.name), heldAt: o.heldAt, from: o.from, createdBy: o.by, createdAt: svc.now(), encrypted: o.phrase !== null })
  return keyOf(svc, id)
}

function forget(svc: ServiceCtx, id: string): void {
  forgetOpened(svc.secrets, id)
  svc.secrets.delete(`key:${id}`)
  svc.secrets.delete(`passphrase:${id}`)
  dropRow(svc, id)
}

const IMPORT_WORDS: Record<KeyTextError['fault'], [ConstructorParameters<typeof ServersError>[0], string]> = {
  locked: ['key-locked', 'This key needs its passphrase.'],
  'wrong-passphrase': ['key-locked', 'That passphrase does not open this key.'],
  'not-a-key': ['bad-request', 'That is not a private key Docket can read.'],
  public: ['bad-request', 'That is the public half. Docket needs the private key.'],
  hardware: ['needs-openssh', 'This key lives in a hardware key. Use it through OpenSSH.'],
  unsupported: ['bad-request', 'Docket cannot use this kind of key. Ed25519, RSA and ECDSA work.']
}
const inWords = (err: unknown): ServersError => {
  if (!(err instanceof KeyTextError)) return asServersError(err)
  const [code, words] = IMPORT_WORDS[err.fault]
  return new ServersError(code, {}, words)
}

function importKey(svc: ServiceCtx, p: ServersParams<'servers.keys.import'>, by: ServerActor): ServerKey {
  const text = Buffer.from(`${p.privateKey.trim()}\n`)
  const phrase = p.passphrase ? Buffer.from(p.passphrase) : null
  try {
    const key = openKey(text, phrase)
    const { fingerprint } = publicOf(key, p.name)
    const had = svc.state().keys.find((k) => k.fingerprint === fingerprint && k.heldAt === (p.heldAt ?? null))
    if (had) throw new ServersError('exists', { what: `This key, as ${had.name},` })
    return keep(svc, { name: p.name, heldAt: p.heldAt ?? null, from: 'imported', by, text, key, phrase: isEncrypted(text) ? phrase : null })
  } catch (err) {
    throw inWords(err)
  } finally {
    text.fill(0)
    phrase?.fill(0)
  }
}

/** Adds the key's line over the way in there is now, and proves it by a sign-in with that key alone. A line that does not work is taken off again. */
async function putOn(svc: ServiceCtx, key: ServerKey, server: Server, signal: AbortSignal): Promise<void> {
  const parsed = openStoredKey(svc, key.id)
  const conn = await svc.connect(server.id, signal)
  const put = await addKey(conn, server.name, key.publicKey)
  try {
    await trySignIn(svc, server, onlyKey(server, parsed), signal)
  } catch (err) {
    const left = put === 'added' && !(await dropKey(conn, server.name, key.publicKey).then(() => true, () => false))
    const why = asServersError(err)
    const end = left ? ' Its line is still in the list of keys there.' : ''
    if (why.code !== 'wrong-login') throw new ServersError(why.code, {}, `${why.words}${end}`)
    throw new ServersError('wrong-login', {}, `${server.name} did not take the key after it was added. Its SSH server may read its keys from another place.${end}`)
  }
  // no one else holds a key made here, so a line of it that was there already is Docket's from an earlier try
  setInstalled(svc, key.id, server.id, { user: server.user, added: put === 'added' || key.from === 'made' })
}

/** Takes a key's line off where another way in was just proved, and proves that way again after. The open connection puts the line back if it fails. */
async function takeOff(svc: ServiceCtx, key: ServerKey, server: Server, prove: () => Promise<void>, signal: AbortSignal): Promise<void> {
  const conn = await svc.connect(server.id, signal)
  if ((await dropKey(conn, server.name, key.publicKey)) === 'dropped') {
    try {
      await prove()
    } catch (err) {
      await addKey(conn, server.name, key.publicKey)
      throw err
    }
  }
  setInstalled(svc, key.id, server.id, null)
}

/** What the old key is called while it still opens a server the new one does not. */
const OLD = ' (old)'

async function replace(svc: ServiceCtx, id: string, other: string | undefined, call: PartCall): Promise<ServersAnswer<'servers.keys.replace'>> {
  const old = keyOf(svc, id)
  if (other === id) throw new ServersError('bad-request', { detail: 'a key cannot take its own place' })
  const at = placesOfKey(id, svc.state())
  const made = other ? keyOf(svc, other) : await make(svc, { name: old.name.endsWith(OLD) ? old.name.slice(0, -OLD.length) : old.name, kind: old.kind === 'rsa' ? 'rsa' : 'ed25519', heldAt: old.heldAt }, call.by)
  const places: ServersAnswer<'servers.keys.replace'>['places'] = []
  const done = new Set<string>()
  for (const serverId of at) {
    try {
      await inTurn(svc, serverId, async (server) => {
        elsewhere(made, server)
        const parsed = openStoredKey(svc, made.id)
        const prove = (): Promise<void> => trySignIn(svc, server, onlyKey(server, parsed), call.signal)
        // another entry of the same login has the new key on it and the old one off
        if (done.has(loginOf(server))) {
          await prove()
          setInstalled(svc, made.id, serverId, { user: server.user, added: true })
        } else await putOn(svc, made, server, call.signal)
        if (usesKey(server, id)) setServer(svc, serverId, { auth: { by: 'key', keyId: made.id } })
        if (done.has(loginOf(server))) return setInstalled(svc, id, serverId, null)
        try {
          await takeOff(svc, old, server, prove, call.signal)
          done.add(loginOf(server))
        } catch (err) {
          throw new ServersError('failed', {}, `The new key works there, and the old one is still in its list of keys: ${asServersError(err).words}`)
        }
      })
      places.push({ serverId, ok: true, error: null })
    } catch (err) {
      places.push({ serverId, ok: false, error: asServersError(err).words.slice(0, 500) })
    }
  }
  // nowhere took the new one: the old one stays, and no key of no use is left behind
  if (!other && at.length && !keyOf(svc, made.id).installs.length) {
    forget(svc, made.id)
    return { key: keyOf(svc, id), places }
  }
  if (!placesOfKey(id, svc.state()).length) forget(svc, id)
  else if (!old.name.endsWith(OLD)) renameRow(svc, id, `${old.name.slice(0, 80 - OLD.length)}${OLD}`)
  return { key: keyOf(svc, made.id), places }
}

/** In the words of a dialog that raises its first letter: the server's name never opens the sentence. */
function onlyWay(server: Server, err: unknown): ServersError {
  const why = asServersError(err)
  const what = why.code === 'no-login' || why.code === 'wrong-login' ? `This key is the only way in to ${server.name}` : `Docket could not sign in to ${server.name} without this key (${why.words.replace(/\.$/, '')})`
  return new ServersError('no-login', {}, `${what}. Give it another key or a password first.`)
}

/** Off one server, whoever put it there: he named the two. Never the last way in, which is proved first, by a sign-in without it. */
const uninstall = (svc: ServiceCtx, id: string, serverId: string, call: PartCall): Promise<ServerKey> =>
  inTurn(svc, serverId, async (server) => {
    const key = keyOf(svc, id)
    elsewhere(key, server)
    // other entries of his list may be the same login, and lose it too
    const same = svc.state().servers.filter((s) => loginOf(s) === loginOf(server))
    const next = new Map<string, Server['auth']>()
    for (const s of same) {
      // another key of Docket's that is on it, before a password
      const other = usesKey(s, id) ? svc.state().keys.find((k) => k.id !== id && k.heldAt === s.reachFrom && k.installs.some((i) => i.serverId === s.id)) : undefined
      const without: Server = other ? { ...s, auth: { by: 'key', keyId: other.id } } : s
      await trySignIn(svc, without, loginSteps(svc, without, { without: id }), call.signal).catch((err: unknown) => {
        throw onlyWay(s, err)
      })
      if (usesKey(s, id)) next.set(s.id, other ? without.auth : { by: 'password' })
    }
    const after = (s: Server): Server => ({ ...s, auth: next.get(s.id) ?? s.auth })
    await takeOff(svc, key, server, () => trySignIn(svc, after(server), loginSteps(svc, after(server), { without: id }), call.signal), call.signal)
    for (const s of same) {
      if (next.has(s.id)) setServer(svc, s.id, { auth: next.get(s.id)! })
      setInstalled(svc, id, s.id, null)
    }
    return keyOf(svc, id)
  })

async function remove(svc: ServiceCtx, id: string, call: PartCall): Promise<null> {
  const key = keyOf(svc, id)
  const users = svc.state().servers.filter((s) => usesKey(s, id))
  const others = (server: Server): Promise<void> => trySignIn(svc, server, loginSteps(svc, server, { without: id }), call.signal)
  // a key whose bytes no longer open is no way in, so nothing is lost with it
  const opens = ((): boolean => {
    try {
      const text = svc.secrets.get(`key:${id}`)
      text?.fill(0)
      return text !== null
    } catch {
      return false
    }
  })()
  if (opens)
    for (const server of users)
      await others(server).catch((err: unknown) => {
        throw onlyWay(server, err)
      })
  for (const server of users) setServer(svc, server.id, { auth: { by: 'password' } })
  for (const { serverId } of key.installs)
    await inTurn(svc, serverId, async (server) => {
      if (!addedByUs(svc, id, serverId)) return svc.note({ by: call.by, act: 'servers.keys.remove', serverId, what: `The public line of ${key.name} was there before Docket, and stays`, outcome: 'ok' })
      await others(server)
      await takeOff(svc, key, server, () => others(server), call.signal)
    }).catch(() => svc.note({ by: call.by, act: 'servers.keys.remove', serverId, what: `The public line of ${key.name} is still in the list of keys there`, outcome: 'failed' }))
  forget(svc, id)
  return null
}

function setSecret(svc: ServiceCtx, { of, secret, keep: kept }: ServersParams<'servers.secret.set'>): null {
  if (secret === '') throw new ServersError('bad-request', { detail: 'nothing was typed' })
  const value = secret === null ? null : Buffer.from(secret)
  try {
    if (of.at === 'server') {
      serverOf(svc, of.id)
      const ref = `server:${of.id}`
      if (value) svc.secrets.set(ref, value, kept)
      else svc.secrets.delete(ref)
      if (!value || kept) setServer(svc, of.id, { hasPassword: value !== null })
      return null
    }
    const key = keyOf(svc, of.id)
    const ref = `passphrase:${of.id}`
    if (value) {
      const text = svc.secrets.get(`key:${of.id}`)
      if (!text) throw new ServersError('not-found', { what: 'such key' })
      try {
        if (!isEncrypted(text)) throw new ServersError('bad-request', { detail: `${key.name} has no passphrase` })
        openKey(text, value)
      } finally {
        text.fill(0)
      }
      svc.secrets.set(ref, value, kept)
    } else svc.secrets.delete(ref)
    forgetOpened(svc.secrets, of.id)
    publish(svc)
    return null
  } catch (err) {
    throw inWords(err)
  } finally {
    value?.fill(0)
  }
}

export const keysPart: ServicePart = {
  id: 'keys',
  methods: [
    'servers.secret.set',
    'servers.keys.make',
    'servers.keys.import',
    'servers.keys.rename',
    'servers.keys.install',
    'servers.keys.replace',
    'servers.keys.uninstall',
    'servers.keys.remove'
  ],
  handlers: {
    'servers.secret.set': (p, _call, svc) => setSecret(svc, p),
    'servers.keys.make': (p, call, svc) => make(svc, p, call.by),
    'servers.keys.import': (p, call, svc) => importKey(svc, p, call.by),
    'servers.keys.rename': ({ id, name }, _call, svc) => {
      keyOf(svc, id)
      renameRow(svc, id, name)
      return keyOf(svc, id)
    },
    'servers.keys.install': ({ id, serverId, use }, call, svc) =>
      inTurn(svc, serverId, async (server) => {
        const key = keyOf(svc, id)
        elsewhere(key, server)
        await putOn(svc, key, server, call.signal)
        if (use) setServer(svc, serverId, { auth: { by: 'key', keyId: id } })
        return keyOf(svc, id)
      }),
    'servers.keys.replace': (p, call, svc) => replace(svc, p.id, p.with, call),
    'servers.keys.uninstall': ({ id, serverId }, call, svc) => uninstall(svc, id, serverId, call),
    'servers.keys.remove': ({ id }, call, svc) => remove(svc, id, call)
  },
  start(svc) {
    makeTables(svc.db)
    publish(svc)
  }
}
