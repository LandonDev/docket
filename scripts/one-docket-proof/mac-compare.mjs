import { createHash } from 'node:crypto'

export function summary(labels) {
  const sha256 = createHash('sha256')
    .update(JSON.stringify([...labels].sort()))
    .digest('hex')
  return { count: labels.length, sha256 }
}

export function tabEvidence(expected, row) {
  const { match, missing, extra } = compareTabs(expected, row.all)
  return {
    match,
    all: summary(row.all),
    visible: summary(row.visible),
    overflow: row.overflow,
    missing: summary(missing),
    extra: summary(extra)
  }
}

// An independent expectation from the private wire/SQLite dump. Do not
// import the app's grouping code or trust the displayed count as the answer.
export function expectedTabs(catalog, primary) {
  const computers = catalog.computers
  const box = computers.box
  const hosts = box['hosts.facts'].hosts
  const own = hosts.filter((h) => h.own)
  if (own.length !== 1 || !own[0].environmentId) throw Error('Missing box identity')
  const boxId = own[0].environmentId
  const parts = Object.values(computers)
  const code = new Map(),
    jobs = new Map(),
    members = new Map()
  const links = box['work.links.list'].links
  const ref = (host, id) => JSON.stringify([host, id])
  for (const part of parts) {
    const host = part === box ? boxId : part.environmentId
    if (!host) throw Error('Missing catalog identity')
    const used = new Set()
    const rows = [...part['workspace.list']].sort(
      (a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0) || a.id.localeCompare(b.id)
    )
    for (const w of rows) {
      if (!w.id || !w.name) throw Error('Missing workspace details')
      const id = ref(host, w.id)
      const job = w.kind === 'work'
      const stamp = job ? w.sector : w.linkId
      const key = stamp && (job || !used.has(stamp)) ? (job ? 'job:' : 'code:') + stamp : id
      if (!job && stamp) used.add(stamp)
      const group = job ? jobs : code
      if (!group.has(key) || host === (job ? boxId : primary)) group.set(key, w.name)
      members.set(id, key)
    }
  }
  for (const link of links) {
    const job = members.get(ref(link.workHost, link.workWorkspaceId)) ?? 'job:' + link.workSector
    const linked =
      members.get(ref(link.codeHost, link.codeWorkspaceId)) ?? 'code:' + link.codeLinkId
    if (jobs.has(job)) code.delete(linked)
  }
  return [...jobs.values(), ...code.values()]
}

export function compareTabs(expected, actual) {
  const missing = [...expected],
    extra = []
  for (const tab of actual) {
    const i = missing.indexOf(tab)
    if (i === -1) extra.push(tab)
    else missing.splice(i, 1)
  }
  return { match: !missing.length && !extra.length, missing, extra }
}

export function compareMirror(catalog, run, evidence) {
  const hosts = catalog.computers.box['hosts.facts'].hosts
  const wanted = hosts.map((h) =>
    h.own ? evidence.box : h.environmentId === run.sourceId ? 'local' : h.environmentId
  )
  const seen = evidence.mirror.map((r) => r.environment_id)
  if (
    !evidence.box ||
    !wanted.includes('local') ||
    wanted.length !== 6 ||
    new Set(wanted).size !== 6 ||
    !compareTabs(wanted, seen).match ||
    evidence.mirror.some((r) => !(r.written_at > 0))
  )
    throw Error('Six launch mirror identities did not match the catalog')
  return hosts.map((h, i) => ({
    id: wanted[i],
    lastSeenAt: h.lastSeenAt ?? null,
    writtenAt: evidence.mirror.find((r) => r.environment_id === wanted[i]).written_at
  }))
}

export function readRow() {
  const nav = document.querySelector('.one-window nav[aria-label="Workspaces"]')
  if (!nav || document.querySelector('[data-native-navigation]')) return null
  const names = (selector) =>
    Array.from(nav.querySelectorAll(selector), (el) => el.getAttribute('data-label'))
  const all = names('.one-probe .one-sample [data-label]')
  const visible = names('button.one-choice:not(.one-chats) [data-label]')
  const more = nav.querySelector('[aria-label="More workspaces"]')
  const overflow = more ? Number(more.textContent.trim().replace(/^\+/, '')) : 0
  // The row measures every tab, including overflow, in order. Check the
  // actual buttons against the same interval before using that list.
  if (
    !visible.length ||
    all.length !== visible.length + overflow ||
    !all.some((_, i) => visible.every((label, j) => all[i + j] === label))
  )
    return null
  return { all, visible, overflow }
}
