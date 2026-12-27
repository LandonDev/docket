/**
 * Milestone 46's work set (scripts/ios-sim-proof.sh `work`): a host with
 * Work on, two Work workspaces with a thread each, an add-on whose
 * `send_mail` the owner holds (the fake MCP server, which only records it),
 * and held acts written into the hold as `ctx.held.create` writes them: a
 * mail, a post, and a send that failed. Everything but the held rows goes
 * over the admin key's own socket, as a phone or desktop would ask.
 * `verifyWork` reads back what the phone's presses did.
 */
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { deflateSync } from 'node:zlib'
import type { MoneyActed, MoneyOwed } from '../../src/shared/contract-work-money'
import type { ReviewReady } from '../../src/shared/contract-work-review'
import { today as ledgerDay } from '../../src/shared/work/money'
import type { TellRow } from '../../src/shared/work/tell'

type Answer = { ok: boolean; result?: unknown; error?: string }
export type WorkSeedReady = { baseUrl: string; controlUrl: string; adminKey: string }

/** A socket as a phone's, by the admin key or another the server made (an `operate` key for the phone's own calls). */
export async function socket(ready: WorkSeedReady, key = ready.adminKey): Promise<{ call: <T>(method: string, params?: unknown) => Promise<T>; close: () => void }> {
  // A connection of its own: on a slow Mac a kept one is closed by the server just as the next call takes it.
  const ask = () => fetch(`${ready.baseUrl}/api/ticket`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, Connection: 'close' } })
  const res = await ask().catch(async () => (await sleep(1000), ask()))
  const { ticket } = (await res.json()) as { ticket: string }
  const ws = new WebSocket(`${ready.baseUrl.replace(/^http/, 'ws')}/ws?ticket=${ticket}`)
  const waiting = new Map<string, (a: Answer) => void>()
  let hello: (() => void) | null = null
  const helloSeen = new Promise<void>((r) => (hello = r))
  ws.addEventListener('message', (ev) => {
    const frame = JSON.parse(String(ev.data)) as { id?: string; push?: string; ok?: boolean; result?: unknown; error?: string }
    if (frame.push === 'hello') hello?.()
    if (frame.id && waiting.has(frame.id)) {
      waiting.get(frame.id)!({ ok: !!frame.ok, result: frame.result, error: frame.error })
      waiting.delete(frame.id)
    }
  })
  await new Promise<void>((ok, bad) => {
    ws.addEventListener('open', () => ok())
    ws.addEventListener('error', () => bad(new Error('work seed: the admin socket failed')))
  })
  await helloSeen
  let next = 1
  const call = <T>(method: string, params: unknown = {}): Promise<T> =>
    new Promise((ok, bad) => {
      const id = `w${next++}`
      const timer = setTimeout(() => bad(new Error(`timeout: ${method}`)), 180_000)
      waiting.set(id, (a) => {
        clearTimeout(timer)
        if (a.ok) ok(a.result as T)
        else bad(new Error(`${method}: ${a.error}`))
      })
      ws.send(JSON.stringify({ id, method, params }))
    })
  return { call, close: () => ws.close() }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export const WORK_MAIL_ID = 'm46-mail'
export const WORK_MAIL_SUBJECT = 'Ballroom for April 10'
/** What the work set's edit writes over the subject, read back by `verifyWork`. */
export const WORK_MAIL_EDITED = 'Ballroom for Saturday, April 10'

/** The Work thread the transcript and Results shots open (TC_TEST_THREAD). */
export const WORK_THREAD_TITLE = 'Venue for the spring LAN'

export function todaySeedRows(ids: { purdue: string; venue: string }, now: number) {
  return {
    tells: [
      {
        kind: 'routines.done', group: 'results', workspaceId: ids.purdue, sector: 'purdue',
        title: 'Spring LAN venue recap finished', detail: 'The venue notes are ready in the thread',
        key: 'seed:today-venue-recap', open: { thread: ids.venue }, at: now
      },
      {
        kind: 'connections.ending', group: 'ending', workspaceId: null, sector: null,
        title: 'The Microsoft sign-in ends in 3 days', detail: 'Sign in again from Connections',
        key: 'seed:today-microsoft-ending', open: { settings: 'connections' }, at: now
      }
    ] satisfies Pick<TellRow, 'kind' | 'group' | 'workspaceId' | 'sector' | 'title' | 'detail' | 'key' | 'open' | 'at'>[],
    entry: {
      workspaceId: ids.purdue, key: 'ios-today-banner-deposit',
      fields: { date: ledgerDay(new Date(now)), who: 'Spring LAN banner desk', what: 'Banner deposit', way: 'in', amount: 2400, status: 'Unpaid' }
    },
    routine: {
      workspaceId: ids.purdue, name: 'Spring LAN weekly review', prompt: '', job: 'review.make',
      trigger: { on: 'schedule', rrule: 'FREQ=WEEKLY;BYDAY=FR;BYHOUR=16;BYMINUTE=0', tz: 'America/New_York' },
      ends: { kind: 'never' }
    }
  }
}

/** Gives Today news, an open debt, and a review on the local proof host. */
export async function seedToday(ready: WorkSeedReady, ids: { purdue: string; venue: string }): Promise<void> {
  const { tells, entry, routine } = todaySeedRows(ids, Date.now())
  // Today reads waiting rows from its own day.
  const written = await fetch(`${ready.controlUrl}/work-tells`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tells }) })
  if (!written.ok) throw new Error(`Today seed: /work-tells answered ${written.status}: ${await written.text()}`)

  const s = await socket(ready)
  try {
    const saved = await s.call<MoneyActed>('work.money.entry', entry)
    const { rows } = await s.call<MoneyOwed>('work.money.owed', { workspaceId: ids.purdue })
    if (!('ok' in saved) || saved.suggested || !rows.some((row) => row.row === saved.row && row.who === entry.fields.who && row.way === 'toHim')) {
      throw new Error('Today seed: the Purdue ledger has no banner debt')
    }

    const { id } = await s.call<{ id: string }>('work.routines.save', routine)
    await s.call('work.routines.runNow', { id })
    for (let attempt = 0; attempt < 30; attempt++) {
      if (await s.call<ReviewReady>('work.review.ready', {})) return
      await sleep(500)
    }
    throw new Error('Today seed: the weekly review did not become ready in 15 seconds')
  } finally {
    s.close()
  }
}

export async function seedWork(ready: WorkSeedReady, repo: string): Promise<{ purdue: string; unify: string; addonId: string; venue: string; invoices: string }> {
  const s = await socket(ready)
  try {
    await s.call('work.set', { enabled: true })
    const purdue = await s.call<{ id: string }>('workspace.create', { kind: 'work', name: 'Purdue Esports', sector: 'purdue' })
    const unify = await s.call<{ id: string }>('workspace.create', { kind: 'work', name: 'Unify', sector: 'unify' })
    const t1 = await s.call<{ id: string }>('session.create', { scope: 'work', workspaceId: purdue.id, threadType: 'chat', provider: 'claude', model: 'claude-opus-5-5', title: 'Venue for the spring LAN' })
    const t2 = await s.call<{ id: string }>('session.create', { scope: 'work', workspaceId: unify.id, threadType: 'chat', provider: 'claude', model: 'claude-opus-5-5', title: 'Overdue invoices' })
    const fake = resolve(repo, 'scripts/lib/fakeMcpServer.ts')
    const { addon } = await s.call<{ addon: { id: string } }>('addons.set', {
      addon: { name: 'purdue-mail', workspaceId: purdue.id, description: 'Purdue mail', spec: { transport: 'stdio', command: process.execPath, args: [fake, '--stdio', '--mail'], env: [], auth: 'none' } }
    })
    for (let i = 0; i < 120; i++) {
      const listed = await s.call<{ tools: unknown[] }>('addons.tools', { id: addon.id }).catch((err: unknown) => { if (i % 20 === 19) console.error(`work seed: ${String(err)}`); return { tools: [] } })
      if (listed.tools.length > 0) break
      await sleep(500)
    }
    await s.call('work.outbox.setRules', { addonId: addon.id, rules: { send_mail: 'held', echo: 'held' } })
    // House rules (milestone 39): two rules, the second turned off.
    await s.call('work.rules.add', { workspaceId: purdue.id, text: 'Sign every mail “Landon”, never “Landon Johnson”.' })
    const off = await s.call<{ id: string }>('work.rules.add', { workspaceId: purdue.id, text: 'Put the date first in a subject line.' })
    await s.call('work.rules.edit', { id: off.id, on: false })
    const now = Date.now()
    const rows = [
      {
        id: WORK_MAIL_ID,
        workspaceId: purdue.id,
        sessionId: t1.id,
        sector: 'purdue',
        kind: 'addon.call',
        summary: 'Send to events booking',
        verb: 'Send',
        createdAt: now - 20 * 60_000,
        payload: {
          addonId: addon.id,
          addon: 'Purdue mail',
          tool: 'send_mail',
          words: 'Send mail',
          arguments: {
            to: 'events@purdue.edu',
            subject: WORK_MAIL_SUBJECT,
            text: 'Hello,\n\nI’d like to hold the ballroom on Saturday, April 10 from 9:00 AM to 6:00 PM for a student esports LAN of about 120 people. Could you confirm it is free and send the booking form?\n\nThanks,\nLandon'
          }
        }
      },
      {
        id: 'm46-post',
        workspaceId: purdue.id,
        sessionId: t1.id,
        sector: 'purdue',
        kind: 'addon.call',
        summary: 'Post in Esports staff',
        verb: 'Post',
        createdAt: now - 40 * 60_000,
        payload: { addonId: addon.id, addon: 'Purdue mail', tool: 'echo', words: 'Echo', arguments: { text: 'Spring LAN is set for April 10.' } }
      },
      {
        id: 'm46-failed',
        workspaceId: unify.id,
        sessionId: t2.id,
        sector: 'unify',
        kind: 'addon.call',
        summary: 'Send to Rivera Dental',
        verb: 'Send',
        state: 'failed',
        error: 'The add-on is no longer on this host.',
        createdAt: now - 60 * 60_000,
        payload: { addonId: 'billing-gone', addon: 'Billing desk', tool: 'send_mail', words: 'Send mail', arguments: { to: 'office@riveradental.com', subject: 'Invoice 1042 is 14 days past due', text: 'A reminder that invoice 1042 for $1,850.00 was due on November 4.' } }
      }
    ]
    // The post's held call in the thread's transcript, and three Results the thread wrote (two with a way back).
    const transcript = [{ sessionId: t1.id, heldId: 'm46-post', tool: 'mcp__app__purdue-mail__echo' }]
    const results = [
      { id: 'm46-r1', sessionId: t1.id, workspaceId: purdue.id, kind: 'cells', summary: 'Added Dietary needs', account: 'Spring LAN registration', undo: { pillar: 'forms', verb: 'remove_field', args: { id: 'f1' } } },
      { id: 'm46-r2', sessionId: t1.id, workspaceId: purdue.id, kind: 'doc', summary: 'Changed the date to April 10', account: 'LAN poster' },
      // A batch that ran with no card, one row with one Undo for its five acts (work/outbox/results.ts `batched`, files/tools.ts `batchOf`).
      {
        id: 'm46-r3', sessionId: t1.id, workspaceId: purdue.id, kind: 'file.act',
        summary: "Moved 20 things and made 1 folder in Esports Staff, General; each moved thing takes its new folder's permissions",
        ref: { batch: ['m46-b1', 'm46-b2', 'm46-b3', 'm46-b4', 'm46-b5'], last: now - 5 * 60_000 },
        undo: { pillar: 'files', verb: 'files_undo', args: { acts: ['m46-b1', 'm46-b2', 'm46-b3', 'm46-b4', 'm46-b5'] }, label: 'Undo all' }
      }
    ]
    const written = await fetch(`${ready.controlUrl}/work-held`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rows, transcript, results }) })
    if (!written.ok) throw new Error(`work seed: /work-held answered ${written.status}: ${await written.text()}`)
    return { purdue: purdue.id, unify: unify.id, addonId: addon.id, venue: t1.id, invoices: t2.id }
  } finally {
    s.close()
  }
}

/**
 * Outbox 2 on the phone (M6, `TC_WORK_ONLY=outbox2`): a Purdue thread, "Nationals roster", whose four roster mails
 * wait, three of them in its open request for his press (the third changed after the ask, so the sheet draws it
 * unticked) with the request's card in its transcript; a post that went out of date, with a note why; and a mail he
 * timed for tomorrow at 8:00 AM. With seedWork's rows the list has every section but Starts soon (a calendar act is
 * LifeOS's, which the test server has none of).
 */
export async function seedOutbox2(ready: WorkSeedReady, ids: { purdue: string; addonId: string }): Promise<{ sessionId: string; requestId: string }> {
  const s = await socket(ready)
  try {
    const roster = await s.call<{ id: string }>('session.create', { scope: 'work', workspaceId: ids.purdue, threadType: 'chat', provider: 'claude', model: 'claude-opus-5-5', title: 'Nationals roster' })
    const now = Date.now()
    const mail = (id: string, name: string, address: string, minutes: number) => ({
      id,
      workspaceId: ids.purdue,
      sessionId: roster.id,
      sector: 'purdue',
      kind: 'addon.call',
      summary: `Send to ${name}`,
      verb: 'Send',
      createdAt: now - minutes * 60_000,
      payload: { addonId: ids.addonId, addon: 'Purdue mail', tool: 'send_mail', words: 'Send mail', arguments: { to: address, subject: 'Nationals travel, confirm by Friday', text: `Hi ${name.split(' ')[0]},\n\nYou're on the Nationals roster. Please confirm your travel by Friday.\n\nThanks,\nLandon` } }
    })
    const outlook = (id: string, name: string, address: string, minutes: number) => ({
      id,
      workspaceId: ids.purdue,
      sessionId: roster.id,
      sector: 'purdue',
      kind: 'office.mail.send',
      summary: `Send to ${name}`,
      verb: 'Send',
      createdAt: now - minutes * 60_000,
      payload: { account: 'landon@purdue.edu', to: [address], subject: 'Nationals travel, confirm by Friday', text: `Hi ${name.split(' ')[0]},\n\nYou're on the Nationals roster. Please confirm your travel by Friday.\n\nThanks,\nLandon` }
    })
    const tomorrow8 = new Date(now)
    tomorrow8.setDate(tomorrow8.getDate() + 1)
    tomorrow8.setHours(8, 0, 0, 0)
    const rows = [
      mail('ob2-alex', 'Alex Kim', 'akim@purdue.edu', 9),
      mail('ob2-jordan', 'Jordan Patel', 'jpatel@purdue.edu', 9),
      mail('ob2-riley', 'Riley Chen', 'rchen@purdue.edu', 9),
      // The rest are the kinds themselves (an Outlook mail, a Teams post), so each row wears its kind's glyph and the
      // item its kind's own effect sentence; nothing presses them in this set.
      outlook('ob2-morgan', 'Morgan Diaz', 'mdiaz@purdue.edu', 8),
      {
        id: 'ob2-stale',
        workspaceId: ids.purdue,
        sessionId: roster.id,
        sector: 'purdue',
        kind: 'teams.post',
        summary: 'Post in Esports staff',
        verb: 'Post',
        state: 'stale',
        error: 'The practice moved to Thursday after this was written.',
        createdAt: now - 120 * 60_000,
        payload: { chat: 'Esports staff › General', text: 'Practice is Wednesday at 7.' }
      },
      { ...outlook('ob2-timed', 'Casey Wu', 'cwu@purdue.edu', 30), state: 'scheduled', scheduleAt: tomorrow8.getTime() }
    ]
    const requestId = 'rq_ob2_roster'
    const requests = [
      {
        id: requestId,
        sessionId: roster.id,
        workspaceId: ids.purdue,
        sector: 'purdue',
        quote: 'send the roster mails to Alex, Jordan and Riley',
        items: [
          { heldId: 'ob2-alex', do: 'send' },
          { heldId: 'ob2-jordan', do: 'send' },
          { heldId: 'ob2-riley', do: 'send', changed: true }
        ]
      }
    ]
    const transcript = [{ sessionId: roster.id, request: requestId, tool: 'mcp__app__outbox_request' }]
    const written = await fetch(`${ready.controlUrl}/work-held`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rows, requests, transcript }) })
    if (!written.ok) throw new Error(`outbox2 seed: /work-held answered ${written.status}: ${await written.text()}`)
    return { sessionId: roster.id, requestId }
  } finally {
    s.close()
  }
}

/**
 * The phone's Send on the roster request (o07): answered by a remote press, via the request, the two ticked rows
 * run and the changed one (never opened, so never ticked) still waiting.
 */
export async function verifyOutbox2(ready: WorkSeedReady): Promise<string[]> {
  const s = await socket(ready)
  try {
    const r = await s.call<{ state: string; answeredBy: string | null; rows: { ref: { id: string }; result?: { ok: boolean }; open: boolean }[] }>('work.outbox.request.get', { id: 'rq_ob2_roster' })
    const ran = r.rows.filter((row) => row.result).map((row) => row.ref.id)
    const riley = r.rows.find((row) => row.ref.id === 'ob2-riley')
    return [
      `${r.state === 'answered' ? 'PASS' : 'FAIL'} the request is ${r.state} (by ${r.answeredBy ?? 'nobody'})`,
      `${ran.join(',') === 'ob2-alex,ob2-jordan' ? 'PASS' : 'FAIL'} its press ran ${ran.join(', ') || 'nothing'}`,
      `${riley && !riley.result && riley.open ? 'PASS' : 'FAIL'} the row that changed since asked still waits, unsent`
    ]
  } finally {
    s.close()
  }
}

/** The Work fold cycle (`TC_WORK_ONLY=fold`): held posts enough that the Outbox scrolls in the open Duo's 669 pt. */
export const FOLD_HELD_COUNT = 16
/** The held item the cycle opens beside the list (`TC_TEST_OPEN`), and the row index it scrolls to the top (`TC_TEST_PLACE_TOP`). */
export const FOLD_OPEN_ID = 'fold-12'
export const FOLD_TOP_INDEX = 8

/**
 * The fold cycle's held rows, as `/work-held` writes them: posts through the Purdue add-on's held `echo`, both
 * jobs in turn so the list has two bands, every one older than milestone 46's and 47's rows (the oldest of those
 * is 100 minutes old) so the other sets' first item is unchanged. Nothing presses them.
 */
export function foldHeldRows(ids: { purdue: string; unify: string; venue: string; invoices: string; addonId: string }, now = Date.now()): Record<string, unknown>[] {
  return Array.from({ length: FOLD_HELD_COUNT }, (_, i) => {
    const purdue = i % 2 === 0
    const week = i + 1
    return {
      id: `fold-${String(week).padStart(2, '0')}`,
      workspaceId: purdue ? ids.purdue : ids.unify,
      sessionId: purdue ? ids.venue : ids.invoices,
      sector: purdue ? 'purdue' : 'unify',
      kind: 'addon.call',
      summary: `Post the week ${week} schedule`,
      verb: 'Post',
      createdAt: now - (120 + i * 5) * 60_000,
      payload: { addonId: ids.addonId, addon: 'Purdue mail', tool: 'echo', words: 'Echo', arguments: { text: `Week ${week}: practice Tuesday and Thursday at 7:00 PM.` } }
    }
  })
}

/** Writes the fold cycle's held rows into the hold. */
export async function seedFoldHeld(ready: WorkSeedReady, ids: Parameters<typeof foldHeldRows>[0]): Promise<void> {
  const res = await fetch(`${ready.controlUrl}/work-held`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rows: foldHeldRows(ids) }) })
  if (!res.ok) throw new Error(`fold seed: /work-held answered ${res.status}: ${await res.text()}`)
}

/** What the host holds after the phone's presses: the mail sent as edited, and what still waits. */
export async function verifyWork(ready: WorkSeedReady): Promise<string[]> {
  const s = await socket(ready)
  try {
    const lines: string[] = []
    const mail = await s.call<{ state: string; payload: { arguments?: { subject?: string } }; decidedBy: string | null; result: { summary: string } | null }>('work.outbox.get', { ref: { at: 'host', id: WORK_MAIL_ID } })
    const subject = mail.payload.arguments?.subject
    lines.push(`${mail.state === 'sent' ? 'PASS' : 'FAIL'} the held mail was sent from the phone (state ${mail.state}, decided by ${mail.decidedBy ?? 'nobody'}${mail.result ? `, "${mail.result.summary}"` : ''})`)
    lines.push(`${subject === WORK_MAIL_EDITED ? 'PASS' : 'FAIL'} what went is the phone's edit (subject "${subject}")`)
    const post = await s.call<{ state: string; grantId: string | null }>('work.outbox.get', { ref: { at: 'host', id: 'm46-post' } })
    const grants = await s.call<{ grants: { label: string }[] }>('work.outbox.grants', {})
    lines.push(`${grants.grants.length > 0 ? 'PASS' : 'FAIL'} a grant was made from the post's Send menu (${grants.grants.map((g) => `"${g.label}"`).join(', ') || 'none'})`)
    lines.push(`${post.state === 'sent' ? 'PASS' : 'FAIL'} the post went after its grant (state ${post.state})`)
    const waiting = await s.call<{ waiting: number }>('work.outbox.list', {})
    lines.push(`INFO ${waiting.waiting} still wait`)
    // A stretch since the seed (decided.since stamped when Away went on) tells a cycle from a press that never landed.
    const away = await s.call<{ state: { enabled: boolean; at: number }; decided: { since: number } }>('away.get', {})
    const cycled = !away.state.enabled && away.decided.since > 0 && away.state.at > away.decided.since
    lines.push(`${cycled ? 'PASS' : 'FAIL'} Away went on and off from the phone (${away.state.enabled ? 'still on' : away.decided.since > 0 ? 'off' : 'never on'})`)
    return lines
  } finally {
    s.close()
  }
}

/** The receipt the work set's phone scans (ios/TempCode/Sources/Work/Money/ReceiptFixture.swift): every word made up. */
export const RECEIPT_SELLER = /blue heron/i
export const RECEIPT_CENTS = 1043

/**
 * The receipt's one Save from the phone (scripts/ios-sim-proof.sh work_money), read back on the host: filed in the
 * Unify job's ledger (an amount and a date were read) or waiting in its To confirm list, sent from the phone.
 */
export async function verifyMoney(ready: WorkSeedReady, unify: string): Promise<string[]> {
  const s = await socket(ready)
  try {
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)
    const read = await s.call<{ made: boolean; rows: { who: string; out: number; date: string | null }[]; toConfirm: { source: string; state: string; fields: { amount: number | null; who: string | null } }[] }>(
      'work.money.read',
      { workspaceId: unify, from: '2000-01-01', to: tomorrow }
    )
    const row = read.rows.find((r) => RECEIPT_SELLER.test(r.who) || r.out === RECEIPT_CENTS)
    const waiting = read.toConfirm.filter((t) => t.source === 'phone')
    const landed = row ? `filed in the ledger (${row.date ?? 'no date'}, ${row.who || 'no seller'}, ${row.out} cents)` : waiting.length ? `waiting in To confirm (${waiting.map((w) => `${w.state}, ${w.fields.amount ?? 'no'} cents`).join('; ')})` : 'nowhere'
    return [`${row || waiting.length ? 'PASS' : 'FAIL'} the receipt saved from the phone reached the Unify job: ${landed}`]
  } finally {
    s.close()
  }
}

/** Milestone 47's Work thread: every canvas kind the phone draws, open in one thread (TC_TEST_SEGMENT=item). */
export const ITEMS_THREAD_TITLE = 'Spring LAN check-in'
/** The comment the work set posts at a frame of the video, read back by `verifyWorkItems`. */
export const MEDIA_COMMENT = 'Logo flickers here'
/** A failed send whose outcome is unknown (milestone 47's "Check Sent first"). */
export const WORK_UNKNOWN_ID = 'm47-unknown'
/** A Work thread with one item open (the single-item header). */
export const SINGLE_THREAD_TITLE = 'Floor plan check'

/** A small PDF of `pages` pages, each with a heading and a line, written by hand (no PDF library here). */
export function pdfOf(pages: string[][]): Buffer {
  const objects: string[] = []
  const add = (body: string): number => objects.push(body)
  const catalog = add('')
  const tree = add('')
  const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  const kids: number[] = []
  const esc = (t: string) => t.replace(/[\\()]/g, (c) => `\\${c}`)
  for (const lines of pages) {
    const text = lines.map((l, i) => `BT /F1 ${i === 0 ? 28 : 14} Tf 72 ${720 - i * 40} Td (${esc(l)}) Tj ET`).join('\n')
    const content = add(`<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}\nendstream`)
    kids.push(add(`<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R >>`))
  }
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${tree} 0 R >>`
  objects[tree - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`
  let out = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out))
    out += `${i + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = Buffer.byteLength(out)
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(out)
}

/**
 * Opens one item of every kind in a new Purdue Work thread through `work.canvas.open`, as the desktop's
 * canvas does, writes the rows a model tool would make behind a form and a dashboard, and holds a browser
 * submit for the thread. Each kind the test server cannot serve is a line saying so, with its error.
 */
export async function seedWorkItems(ready: WorkSeedReady & { environmentId: string }, purdue: string): Promise<{ sessionId: string; lines: string[] }> {
  const { existsSync, mkdirSync, writeFileSync } = await import('node:fs')
  const { spawnSync } = await import('node:child_process')
  const host = ready.environmentId
  const s = await socket(ready)
  const lines: string[] = []
  try {
    // The files go in the workspace's own folder: a key names paths only inside the app-managed roots.
    const workspaces = await s.call<{ id: string; path: string }[]>('workspace.list', {})
    const dir = `${workspaces.find((w) => w.id === purdue)!.path}/Spring LAN`
    mkdirSync(dir, { recursive: true })
    const thread = await s.call<{ id: string }>('session.create', { scope: 'work', workspaceId: purdue, threadType: 'chat', provider: 'claude', model: 'claude-opus-5-5', title: ITEMS_THREAD_TITLE })
    const sessionId = thread.id
    const open = async (kind: string, title: string, source: unknown): Promise<string | null> => {
      try {
        const item = await s.call<{ id: string }>('work.canvas.open', { sessionId, kind, title, source })
        return item.id
      } catch (err) {
        lines.push(`NOT RUN ${kind} "${title}": ${String(err)}`)
        return null
      }
    }
    const probe = async (kind: string, method: string, params: unknown): Promise<void> => {
      try {
        await s.call(method, params)
        lines.push(`OK ${kind}: ${method} answered`)
      } catch (err) {
        lines.push(`FAIL ${kind}: ${method}: ${String(err)}`)
      }
    }

    // A media item is ready once the host has cut what the phone plays: the proxy's last segment, or the tiles.
    type Play = { via: string; ended?: boolean }
    const ready_ = async (kind: string, itemId: string, done: (plays: Play[]) => boolean): Promise<void> => {
      const t0 = Date.now()
      let last = ''
      while (Date.now() - t0 < 180_000) {
        try {
          const view = await s.call<{ versions: { state: string; error?: string | null; plays: Play[] }[] }>('work.media.view', { itemId, plays: ['hls', 'tiles'] })
          const v = view.versions.at(-1)
          last = v ? `${v.state}${v.error ? `: ${v.error}` : ''}` : 'no version'
          if (v?.state === 'failed') break
          if (v && done(v.plays)) {
            lines.push(`OK ${kind}: prepared for the phone in ${Math.round((Date.now() - t0) / 1000)} s`)
            return
          }
        } catch (err) {
          last = String(err)
        }
        await sleep(2000)
      }
      lines.push(`FAIL ${kind}: not prepared for the phone (${last})`)
    }
    const pdfPath = `${dir}/Spring LAN floor plan.pdf`
    writeFileSync(pdfPath, pdfOf([
      ['Spring LAN floor plan', 'Arena A: 120 seats in six rows.'],
      ['Power', 'Two 30 A runs on the east wall.'],
      ['Network', 'One switch per row, uplink at the stage.'],
      ['Check-in', 'Badges at the south doors from 8:30 AM.']
    ]))
    const pdf = await open('pdf', 'Spring LAN floor plan', { at: 'file', host, path: pdfPath })
    if (pdf) await probe('pdf', 'work.pdf.open', { itemId: pdf })

    const ffmpeg = (args: string[]) => spawnSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { encoding: 'utf8' })
    // The media pillar runs the host's installed conversion tools: this machine's ffmpeg stands in for them.
    const ffmpegDir = spawnSync('sh', ['-c', 'dirname "$(command -v ffmpeg)"'], { encoding: 'utf8' }).stdout.trim()
    if (ffmpegDir && ffmpegDir !== '.') {
      const tools = await fetch(`${ready.controlUrl}/work-held`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rows: [], tools: { ffmpeg: ffmpegDir } }) })
      if (!tools.ok) lines.push(`FAIL /work-held tools: ${tools.status}`)
    }
    const mp4 = `${dir}/LAN promo.mp4`
    // The phone plays what the host cuts as HLS, which it does only past ten minutes (media/plan.ts HLS_OVER_S),
    // and a picture as tiles only past 40 megapixels (TILES_OVER_MP): a shorter clip or a smaller picture never
    // plays on the phone. So eleven minutes, small and quick to cut, and an 8000 by 5200 picture.
    const made = ffmpeg(['-f', 'lavfi', '-i', 'testsrc=duration=660:size=320x180:rate=10', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=660', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', mp4])
    if (made.status !== 0) lines.push(`NOT RUN media video: ffmpeg failed: ${made.stderr}`)
    else {
      const video = await open('media', 'LAN promo', { at: 'file', host, path: mp4 })
      if (video) await ready_('media video', video, (p) => p.some((x) => x.via === 'hls' && x.ended === true))
    }
    // And what most media is: a six-second clip and a 2400 by 1600 picture, which the phone reads whole
    // (the original, or the picture, by its media token) since the host cuts no HLS or tiles for them.
    const clip = `${dir}/Warm-up clip.mp4`
    const clipMade = ffmpeg(['-f', 'lavfi', '-i', 'testsrc=duration=6:size=1280x720:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', clip])
    if (clipMade.status !== 0) lines.push(`NOT RUN media short clip: ffmpeg failed: ${clipMade.stderr}`)
    else {
      const short = await open('media', 'Warm-up clip', { at: 'file', host, path: clip })
      if (short) await ready_('media short clip', short, (p) => p.some((x) => x.via === 'original' || x.via === 'proxy' || (x.via === 'hls' && x.ended === true)))
    }
    const small = `${dir}/Stage layout.png`
    const smallMade = ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=size=2400x1600', '-frames:v', '1', small])
    if (smallMade.status !== 0) lines.push(`NOT RUN media small picture: ffmpeg failed: ${smallMade.stderr}`)
    else {
      const picture = await open('media', 'Stage layout', { at: 'file', host, path: small })
      if (picture) await ready_('media small picture', picture, (p) => p.some((x) => x.via === 'image' || x.via === 'tiles'))
    }
    const png = `${dir}/Arena seating.png`
    const shot = ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=size=8000x5200', '-frames:v', '1', png])
    if (shot.status !== 0) lines.push(`NOT RUN media picture: ffmpeg failed: ${shot.stderr}`)
    else {
      const picture = await open('media', 'Arena seating', { at: 'file', host, path: png })
      if (picture) await ready_('media picture', picture, (p) => p.some((x) => x.via === 'tiles'))
    }

    const browser = await open('browser', 'Arena booking', { at: 'browser', host, sessionId })
    if (browser) await probe('browser', 'work.browser.state', { sessionId })

    const vtt = `${dir}/LAN staff sync.vtt`
    writeFileSync(vtt, [
      'WEBVTT', '',
      '00:00:01.000 --> 00:00:06.000', '<v Karen Mills>We have the arena from 9 to 6 on the tenth.</v>', '',
      '00:00:06.500 --> 00:00:12.000', '<v Landon Hale>Good. Check-in opens at 8:30, badges at the south doors.</v>', '',
      '00:00:12.500 --> 00:00:18.000', '<v Tom Reyes>I will bring two more switches for the back rows.</v>', '',
      '00:00:18.500 --> 00:00:24.000', '<v Karen Mills>Then we are set. I will send the booking form today.</v>', ''
    ].join('\n'))
    const meeting = await open('meeting', 'LAN staff sync', { at: 'file', host, path: vtt })
    if (meeting) await probe('meeting', 'work.meetings.start', { itemId: meeting })

    const form = await open('form', 'Spring LAN sign-up', { at: 'thread' })
    const dash = await open('dashboard', 'Spring LAN numbers', { at: 'thread' })
    const formBody = {
      title: 'Spring LAN sign-up',
      description: 'Saturday, April 10 in the CoRec arena.',
      questions: [
        { id: 'q1', label: 'Your name', type: 'short', required: true },
        { id: 'q2', label: 'Game', type: 'choice', required: true, options: ['Valorant', 'Rocket League', 'Overwatch 2'] },
        { id: 'q3', label: 'Dietary needs', type: 'long', required: false }
      ]
    }
    const by = { kind: 'agent', host, sessionId }
    const blocks = [
      { id: 'b1', kind: 'heading', text: 'Sign-ups' },
      {
        id: 'b2', kind: 'figures', figures: [
          { id: 'f1', label: 'Players', sub: 'of 120 seats', format: 'number', from: { service: 'Sign-up sheet', counts: 'Rows with a name' }, value: '96' },
          { id: 'f2', label: 'Budget left', format: 'money', from: { service: 'Budget sheet', counts: 'Budget less spent' }, value: '$214' }
        ]
      },
      { id: 'b3', kind: 'text', text: 'Valorant fills first; Rocket League has room.' },
      { id: 'b4', kind: 'chart', title: 'Sign-ups by week', format: 'number', from: { sheet: { at: 'file', host, path: `${dir}/signups.tcsheet` }, sheetTitle: 'Sign-ups', range: 'B2:B5', counts: 'New names each week', labels: 'A2:A5' }, bars: [{ label: 'W1', value: 18 }, { label: 'W2', value: 31 }, { label: 'W3', value: 22 }, { label: 'W4', value: 25 }] },
      { id: 'b5', kind: 'table', title: 'By game', from: { sheet: { at: 'file', host, path: `${dir}/signups.tcsheet` }, sheetTitle: 'Sign-ups', range: 'D1:E4', counts: 'Players per game' }, head: ['Game', 'Players'], rows: [['Valorant', '40'], ['Rocket League', '24'], ['Overwatch 2', '32']], numeric: [false, true], proposed: { by, reason: 'Shows where the seats went', at: Date.now() } }
    ]
    const res = await fetch(`${ready.controlUrl}/work-held`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        // Older than milestone 46's rows, so its outbox-item shots still open its own mail first.
        rows: [{
          id: WORK_UNKNOWN_ID, workspaceId: purdue, sessionId, sector: 'purdue', kind: 'office.mail.send', verb: 'Send',
          summary: 'Send to Karen Mills', state: 'failed', outcomeUnknown: true, error: 'Outlook did not answer before the send timed out.',
          createdAt: Date.now() - 90 * 60_000,
          payload: { host, to: ['kmills@purdue.edu'], cc: [], bcc: [], subject: 'Spring LAN headcount', html: '<p>We expect 180 players and 40 staff.</p>' }
        }, {
          id: 'm47-browser-submit', workspaceId: purdue, sessionId, sector: 'purdue', kind: 'computer.act', verb: 'Submit',
          summary: 'Submit the arena booking form', createdAt: Date.now() - 100 * 60_000,
          payload: { app: { name: 'Chromium', bundleId: 'org.chromium.Chromium' }, action: 'left_click', element: 'button "Submit booking"', url: 'https://recwell.purdue.edu/book' }
        }],
        forms: form ? [{ itemId: form, sessionId, body: { ...formBody, questions: [] } }] : [],
        dashboards: dash ? [{ itemId: dash, sessionId, title: 'Spring LAN numbers', blocks }] : []
      })
    })
    if (!res.ok) lines.push(`FAIL /work-held for the M47 rows: ${res.status} ${await res.text()}`)
    if (form) {
      // His save, through the canvas's own method: the questions go in over the empty row form_create left.
      await probe('form', 'work.forms.save', { itemId: form, rev: 0, body: formBody })
      // With the Work service in process (TC_TEST_WORK_SERVICE=1): published as his Send in the Outbox does, then
      // three people answer at its link, so the phone has responses to show.
      if (process.env.TC_TEST_WORK_SERVICE === '1') {
        try {
          await s.call('work.forms.publish', { itemId: form })
          const { items: held } = await s.call<{ items: { ref: unknown; kind: string; payload?: { itemId?: string } }[] }>('work.outbox.list', {})
          const act = held.find((i) => i.kind === 'form.publish' && i.payload?.itemId === form)
          if (!act) throw new Error('no held publish in the Outbox')
          await s.call('work.outbox.send', { ref: act.ref })
          const { link } = await s.call<{ link: string | null }>('work.forms.open', { itemId: form })
          if (!link) throw new Error('the published form has no link')
          const people = [
            { q1: 'Ava Chen', q2: 'Valorant', q3: 'Vegetarian' },
            { q1: 'Marcus Lee', q2: 'Rocket League' },
            { q1: 'Priya Natarajan', q2: 'Overwatch 2', q3: 'No nuts, please' }
          ]
          for (const answers of people) {
            const r = await fetch(link, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ answers }) })
            if (r.status !== 201) throw new Error(`an answer was refused: ${r.status} ${await r.text()}`)
          }
          lines.push(`OK form: published and answered ${people.length} times`)
        } catch (err) {
          lines.push(`FAIL form: publish and answer: ${String(err)}`)
        }
      }
      await probe('form', 'work.forms.responses', { itemId: form })
    }
    if (dash) await probe('dashboard', 'work.dashboards.open', { itemId: dash })

    // History keeps versions of a document: a .tcdoc on this host.
    const tcdoc = `${dir}/LAN poster.tcdoc`
    try {
      // work-kit has no exports map; the server reaches it through its path alias, this script by file.
      const kit = resolve(import.meta.dir, '../../node_modules/work-kit/src/formats')
      const { readMarkdown } = (await import(`${kit}/markdown/index.ts`)) as { readMarkdown: (text: string) => unknown }
      const { writeImportedTcdoc } = (await import(`${kit}/tcdoc/index.ts`)) as { writeImportedTcdoc: (path: string, imported: unknown) => Promise<unknown> }
      await writeImportedTcdoc(tcdoc, readMarkdown('# Spring LAN\n\nSaturday, April 10, 9:00 AM to 6:00 PM in the CoRec arena.\n\nBring your own headset.'))
    } catch (err) {
      lines.push(`INFO history: could not write a .tcdoc (${String(err)}); opening the path anyway`)
    }
    const history = await open('history', 'LAN poster history', { at: 'file', host, path: tcdoc })
    if (history) {
      await probe('history', 'work.history.versions', { source: { at: 'file', host, path: tcdoc } })
      // With the Work service in process (TC_TEST_WORK_SERVICE=1), the thread changes the poster as docs_write
      // would, so the oldest version's compare has a change to show.
      if (!lines.at(-1)?.startsWith('FAIL')) {
        const markdown = '# Spring LAN\n\nSaturday, April 10, 8:30 AM to 6:00 PM in the CoRec arena.\n\nBring your own headset and a controller.'
        const wrote = await fetch(`${ready.controlUrl}/work-held`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rows: [], docWrites: [{ path: tcdoc, principal: `agent:${host}:${sessionId}`, markdown }] }) })
        lines.push(wrote.ok ? 'OK history: the thread wrote a second version' : `FAIL history: the thread's write: ${wrote.status} ${await wrote.text()}`)
      }
    }

    // A thread with one item: its row under the segment bar holds only the item's More.
    const single = await s.call<{ id: string }>('session.create', { scope: 'work', workspaceId: purdue, threadType: 'chat', provider: 'claude', model: 'claude-opus-5-5', title: SINGLE_THREAD_TITLE })
    try {
      await s.call('work.canvas.open', { sessionId: single.id, kind: 'pdf', title: 'Spring LAN floor plan', source: { at: 'file', host, path: pdfPath } })
    } catch (err) {
      lines.push(`NOT RUN single-item thread: ${String(err)}`)
    }

    // Slides need a deck rendered to PDF (LibreOffice) and read (python-pptx): the app's own install puts both
    // under work-tools; here LibreOffice.app's folder and a venv with python-pptx (TC_PROOF_PPTX_VENV) stand in.
    const office = ['/Applications', `${process.env.HOME}/Applications`].find((d) => existsSync(`${d}/LibreOffice.app/Contents/MacOS/soffice`))
    const venv = process.env.TC_PROOF_PPTX_VENV
    if (!office) lines.push('NOT RUN slides: no LibreOffice.app on this Mac, so no deck can be rendered')
    else if (!venv || !existsSync(`${venv}/bin/python`)) lines.push('NOT RUN slides: TC_PROOF_PPTX_VENV names no venv with python-pptx, so no deck can be read')
    else {
      const deckPath = `${dir}/Spring LAN plan.pptx`
      const made = spawnSync(`${venv}/bin/python`, ['-I', '-c', DECK_SCRIPT, deckPath], { encoding: 'utf8' })
      if (made.status !== 0) lines.push(`NOT RUN slides: python-pptx could not write the deck: ${made.stderr}`)
      else {
        const ids = JSON.parse(made.stdout) as { slide: number; title: number }[]
        const tools = await fetch(`${ready.controlUrl}/work-held`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rows: [], tools: { libreoffice: office, pythonPptx: venv } }) })
        if (!tools.ok) lines.push(`FAIL /work-held deck tools: ${tools.status}`)
        const deck = await open('slides', 'Spring LAN plan', { at: 'file', host, path: deckPath })
        if (deck) {
          // Two edits the thread proposed and he has not settled: the review row's "2 changes".
          const ops = [
            { slide: ids[0].slide, op: { op: 'text', slide: ids[0].slide, shape: ids[0].title, paragraphs: ['Spring LAN 2027'] } },
            { slide: ids[1].slide, op: { op: 'notes', slide: ids[1].slide, text: 'Say the doors open at 8:30.' } }
          ]
          const held = await fetch(`${ready.controlUrl}/work-held`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rows: [], slidesOps: [{ itemId: deck, sessionId, by: `agent:${host}:${sessionId}`, ops }] }) })
          if (!held.ok) lines.push(`FAIL /work-held slidesOps: ${held.status}`)
          // The first open renders the file and the proposed deck (a cold soffice takes a while).
          try {
            const t0 = Date.now()
            const view = await s.call<{ changes: unknown[]; renderError?: string; renders: { file?: unknown; proposed?: unknown } }>('work.slides.open', { itemId: deck })
            const secs = Math.round((Date.now() - t0) / 1000)
            if (view.renderError || !view.renders.file || !view.renders.proposed) lines.push(`FAIL slides: work.slides.open in ${secs} s: ${view.renderError ?? 'a render is missing'}`)
            else lines.push(`OK slides: both renders made in ${secs} s, ${view.changes.length} changes waiting`)
          } catch (err) {
            lines.push(`FAIL slides: work.slides.open: ${String(err)}`)
          }
        }
      }
    }
    return { sessionId, lines }
  } finally {
    s.close()
  }
}

/** Writes a three-slide deck with python-pptx at argv[1]; prints each slide's id and its title shape's id. */
const DECK_SCRIPT = `import json, sys
from pptx import Presentation
p = Presentation()
out = []
for layout, title, body in [(0, "Spring LAN", "Saturday, April 10 in the CoRec arena"), (1, "Schedule", "Check-in 8:30\\nBrackets 9:00\\nFinals 4:00"), (1, "Seats", "120 seats in six rows\\nOne switch per row")]:
    s = p.slides.add_slide(p.slide_layouts[layout])
    s.shapes.title.text = title
    s.placeholders[1].text = body
    out.append({"slide": s.slide_id, "title": s.shapes.title.shape_id})
p.save(sys.argv[1])
print(json.dumps(out))
`

/** The reader's Work thread (docs/agents/work-phone-files.md): a deck with notes, a PDF of eight pages and a picture. */
export const READER_THREAD_TITLE = 'Nationals kickoff'

/**
 * The reader's seeds, dummy files in the Purdue workspace's own folder: a six-slide deck whose slides carry speaker
 * notes (one has none, one is hidden) with nothing waiting, a PDF long enough for a kept place to show, and a picture.
 */
export async function seedReader(ready: WorkSeedReady & { environmentId: string }, purdue: string): Promise<{ sessionId: string; lines: string[] }> {
  const { existsSync, mkdirSync, writeFileSync } = await import('node:fs')
  const { spawnSync } = await import('node:child_process')
  const host = ready.environmentId
  const s = await socket(ready)
  const lines: string[] = []
  try {
    const workspaces = await s.call<{ id: string; path: string }[]>('workspace.list', {})
    const dir = `${workspaces.find((w) => w.id === purdue)!.path}/Nationals`
    mkdirSync(dir, { recursive: true })
    const thread = await s.call<{ id: string }>('session.create', { scope: 'work', workspaceId: purdue, threadType: 'chat', provider: 'claude', model: 'claude-opus-5-5', title: READER_THREAD_TITLE })
    const sessionId = thread.id
    const open = async (kind: string, title: string, source: unknown): Promise<string | null> => {
      try {
        return (await s.call<{ id: string }>('work.canvas.open', { sessionId, kind, title, source })).id
      } catch (err) {
        lines.push(`NOT RUN reader ${kind} "${title}": ${String(err)}`)
        return null
      }
    }
    const pdfPath = `${dir}/Tournament rules.pdf`
    writeFileSync(pdfPath, pdfOf(['Tournament rules', 'Eligibility', 'Rosters', 'Match format', 'Seeding', 'Conduct', 'Disputes', 'Prizes'].map((title, i) => [title, `Section ${i + 1} of 8.`, 'Dummy text for the proof.'])))
    const pdf = await open('pdf', 'Tournament rules', { at: 'file', host, path: pdfPath })
    // A PDF no thread holds: Ask from Files starts a thread for it (verifyFilesAsk).
    writeFileSync(`${dir}/${FILES_ASK_PDF}`, pdfOf([['Venue map', 'Check-in is at the north doors.', 'Dummy text for the proof.']]))
    if (pdf) {
      const view = await s.call<{ size: number }>('work.pdf.open', { itemId: pdf })
      lines.push(`OK reader pdf: ${view.size} bytes, 8 pages`)
    }
    const picture = `${dir}/Bracket board.png`
    const made = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=2400x1600', '-frames:v', '1', picture], { encoding: 'utf8' })
    if (made.status !== 0) lines.push(`NOT RUN reader picture: ffmpeg failed: ${made.stderr}`)
    else if (await open('media', 'Bracket board', { at: 'file', host, path: picture })) lines.push('OK reader picture: opened')

    const office = ['/Applications', `${process.env.HOME}/Applications`].find((d) => existsSync(`${d}/LibreOffice.app/Contents/MacOS/soffice`))
    const venv = process.env.TC_PROOF_PPTX_VENV
    if (!office) lines.push('NOT RUN reader deck: no LibreOffice.app on this Mac, so no deck can be rendered')
    else if (!venv || !existsSync(`${venv}/bin/python`)) lines.push('NOT RUN reader deck: TC_PROOF_PPTX_VENV names no venv with python-pptx, so no deck can be read')
    else {
      const deckPath = `${dir}/Nationals kickoff.pptx`
      const deckMade = spawnSync(`${venv}/bin/python`, ['-I', '-c', NOTES_DECK_SCRIPT, deckPath], { encoding: 'utf8' })
      if (deckMade.status !== 0) lines.push(`NOT RUN reader deck: python-pptx could not write the deck: ${deckMade.stderr}`)
      else {
        const tools = await fetch(`${ready.controlUrl}/work-held`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rows: [], tools: { libreoffice: office, pythonPptx: venv } }) })
        if (!tools.ok) lines.push(`FAIL /work-held deck tools: ${tools.status}`)
        const deck = await open('slides', 'Nationals kickoff', { at: 'file', host, path: deckPath })
        if (deck) {
          try {
            const view = await s.call<{ slides: { notes: string; hidden: boolean }[]; changes: unknown[]; renderError?: string; renders: { file?: { pages: number } } }>('work.slides.open', { itemId: deck })
            const noted = view.slides.filter((x) => x.notes.trim()).length
            if (view.renderError || !view.renders.file) lines.push(`FAIL reader deck: ${view.renderError ?? 'no render'}`)
            else lines.push(`OK reader deck: ${view.renders.file.pages} pages, ${noted} slides with notes, ${view.slides.filter((x) => x.hidden).length} hidden, ${view.changes.length} changes waiting`)
          } catch (err) {
            lines.push(`FAIL reader deck: work.slides.open: ${String(err)}`)
          }
        }
      }
    }
    return { sessionId, lines }
  } finally {
    s.close()
  }
}

/** Writes a six-slide deck with speaker notes at argv[1]: slide 3 has no notes, slide 5 is hidden in a show. */
const NOTES_DECK_SCRIPT = `import sys
from pptx import Presentation
p = Presentation()
slides = [
    (0, "Nationals kickoff", "Friday, March 12 in the CoRec arena", "Welcome the teams. Thank the hosts and the sponsors by name."),
    (1, "Schedule", "Check-in 8:00\\nPool play 9:00\\nFinals 5:00", "Doors open at 8. Pool play starts on time: a late team forfeits its first map."),
    (1, "Venue", "Arena A and the east concourse", ""),
    (1, "Rules", "Best of three in pools\\nBest of five from the semifinals", "Disputes go to the head referee at the stage desk. Screenshots first, then the complaint.\\n\\nRemind captains that rosters lock at check-in."),
    (1, "Backup plan", "If the east wall loses power", "Hidden: only if the east wall run trips again."),
    (1, "Thank you", "Questions at the stage desk", "Close by pointing at the check-in table. Keep it under a minute."),
]
for index, (layout, title, body, notes) in enumerate(slides):
    s = p.slides.add_slide(p.slide_layouts[layout])
    s.shapes.title.text = title
    s.placeholders[1].text = body
    if notes:
        s.notes_slide.notes_text_frame.text = notes
    if index == 4:
        s._element.set("show", "0")
p.save(sys.argv[1])
`

/** What the work set's item presses left on the host: the video's comment at its frame. */
export async function verifyWorkItems(ready: WorkSeedReady, sessionId: string): Promise<string[]> {
  const s = await socket(ready)
  try {
    const lines: string[] = []
    const { items } = await s.call<{ items: { id: string; kind: string; title: string }[] }>('work.canvas.list', { sessionId })
    lines.push(`INFO ${items.length} items open in "${ITEMS_THREAD_TITLE}": ${items.map((i) => `${i.kind} "${i.title}"`).join(', ')}`)
    for (const video of items.filter((i) => i.kind === 'media' && (i.title === 'LAN promo' || i.title === 'Warm-up clip'))) {
      const view = await s.call<{ notes?: { kind: string; body: string; anchor: { versionId: string; frame?: number } }[] }>('work.media.view', { itemId: video.id, plays: ['hls', 'tiles'] })
      const note = (view.notes ?? []).find((n) => n.kind === 'comment' && n.body === MEDIA_COMMENT)
      lines.push(`${note ? 'PASS' : 'FAIL'} "${video.title}": the comment from the phone is on the host${note ? ` at anchor.frame ${note.anchor.frame} of version ${note.anchor.versionId}` : ''}`)
    }
    return lines
  } finally {
    s.close()
  }
}

/** The video set's Work thread: its browser item plays the test server's recorded stream. */
export const VIDEO_THREAD_TITLE = 'Arena check-in'

/**
 * The video set (docs/agents/ios-client.md): a Work thread in the Purdue workspace with a browser item, and the test
 * server's video source for it (POST /video), which plays the box engine's recorded frames and lists the thread among
 * the computers being driven.
 */
export async function seedVideo(ready: WorkSeedReady & { environmentId: string }, purdue: string): Promise<{ sessionId: string }> {
  const s = await socket(ready)
  try {
    const thread = await s.call<{ id: string }>('session.create', { scope: 'work', workspaceId: purdue, threadType: 'chat', provider: 'claude', model: 'claude-opus-5-5', title: VIDEO_THREAD_TITLE })
    await s.call('work.canvas.open', { sessionId: thread.id, kind: 'browser', title: 'Arena booking', source: { at: 'browser', host: ready.environmentId, sessionId: thread.id } })
    const res = await fetch(`${ready.controlUrl}/video`, { method: 'POST', body: JSON.stringify({ thread: thread.id, window: 'Arena booking' }) })
    if (!res.ok) throw new Error(`video seed: POST /video answered ${res.status}`)
    return { sessionId: thread.id }
  } finally {
    s.close()
  }
}

/** The memo and budget the review seeds make, and the words the proof's presses leave (docs/agents/work-phone-files.md). */
export const REVIEW_MEMO_TITLE = 'Travel memo'
export const REVIEW_SHEET_TITLE = 'Travel budget'
/** The memo's four paragraphs as the seed writes them. */
export const REVIEW_MEMO = [
  'The esports team travels to Columbus for the spring regional on Friday, April 23.',
  'We leave from the CoRec loading dock at 7:00 AM on both days and ride the charter bus.',
  'Each player brings a headset, a controller and a packed lunch for the ride.',
  'Hotel rooms are booked for Friday night, two players to a room.'
]
/** The agent's rewrite of the third paragraph, and the fifth it adds. */
export const REVIEW_MEMO_NEW = ['Each player brings a headset, a controller and enough snacks for both rides.', 'Coach Rivera keeps the emergency contact sheet for the trip.']
const MEMO_QUOTE = 'the charter bus'
const MEMO_COMMENT = 'Is the bus booked for both days?'
const MEMO_REPLY = 'Checking with transport today.'
/** What the phone posts on the memo. */
export const REVIEW_PHONE_COMMENT = 'Booked, both days.'
const BUDGET_CSV = 'Item,Cost,Notes\nCharter bus,1200,Both days\nHotel,960,Two players to a room\nMeals,400,\nRegistration,250,Team entry\nGas card,100,For the coach van\n'
/** The agent's change set: two costs and a note, with one reason. */
const BUDGET_CELLS = [
  { at: 'B2', v: 1450 },
  { at: 'B4', v: 450 },
  { at: 'C4', v: 'Lunch on the road both days' }
]
const BUDGET_REASON = 'Bus quote came in higher'

/** A comment body as the shared editor stores it (docs/tools.ts `commentBody`), and back to words. */
const commentBody = (text: string): string => JSON.stringify(text.split(/\n{2,}/).map((para) => ({ type: 'paragraph', content: [{ type: 'text', text: para, styles: {} }] })))
function plainBody(body: string): string {
  try {
    const blocks = JSON.parse(body) as { content?: { text?: string }[] }[]
    return blocks.map((b) => (b.content ?? []).map((c) => c.text ?? '').join('')).join(' ')
  } catch {
    return body
  }
}

/** Work tools run as a thread's own bridge runs them (the test server's `workTools` hook): each tool's text, or why it failed. */
export async function workTools(ready: WorkSeedReady, calls: { sessionId: string; tool: string; args: unknown }[]): Promise<{ text: string; failed: boolean }[]> {
  const res = await fetch(`${ready.controlUrl}/work-held`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rows: [], workTools: calls }) })
  if (!res.ok) throw new Error(`/work-held workTools answered ${res.status}: ${await res.text()}`)
  const { ran } = (await res.json()) as { ran: { error?: string; result?: { content?: { text?: string }[]; isError?: boolean } }[] }
  return ran.map((r) => (r.error ? { text: r.error, failed: true } : { text: (r.result?.content ?? []).map((c) => c.text ?? '').join(''), failed: !!r.result?.isError }))
}

/**
 * The review seeds, in the reader's thread: a memo kept as a .tcdoc with one comment thread (the agent's comment and
 * his reply) and one pending branch (the agent rewords the third paragraph and adds a fifth), and a budget kept as a
 * .tcsheet set to suggest with one change set of three cells. The agent's parts go through its own tools
 * (doc_comment, doc_suggest, sheet_suggest) by the thread's bridge door; his through the socket. Each step the
 * server cannot do is a NOT RUN line, and the next step still runs.
 */
export async function seedReview(ready: WorkSeedReady & { environmentId: string }, purdue: string, sessionId: string): Promise<{ lines: string[] }> {
  const { mkdirSync } = await import('node:fs')
  const host = ready.environmentId
  const s = await socket(ready)
  const lines: string[] = []
  /** One step; what the server cannot do is a NOT RUN line, and null. */
  const step = async <T>(what: string, run: () => Promise<T>): Promise<T | null> => {
    try {
      return await run()
    } catch (err) {
      lines.push(`NOT RUN review ${what}: ${String(err)}`)
      return null
    }
  }
  const asAgent = async (tool: string, args: unknown): Promise<string> => {
    const [got] = await workTools(ready, [{ sessionId, tool, args }])
    if (got.failed) throw new Error(`${tool}: ${got.text}`)
    return got.text
  }
  try {
    const workspaces = await s.call<{ id: string; path: string }[]>('workspace.list', {})
    const dir = `${workspaces.find((w) => w.id === purdue)!.path}/Regional trip`
    mkdirSync(dir, { recursive: true })

    // The memo: a .tcdoc written as an import makes it, opened as the thread's document.
    const memoPath = `${dir}/${REVIEW_MEMO_TITLE}.tcdoc`
    const memo = { at: 'file' as const, host, path: memoPath }
    const memoItem = await step('memo', async () => {
      const kit = resolve(import.meta.dir, '../../node_modules/work-kit/src/formats')
      const { readMarkdown } = (await import(`${kit}/markdown/index.ts`)) as { readMarkdown: (text: string) => unknown }
      const { writeImportedTcdoc } = (await import(`${kit}/tcdoc/index.ts`)) as { writeImportedTcdoc: (path: string, imported: unknown) => Promise<unknown> }
      await writeImportedTcdoc(memoPath, readMarkdown(REVIEW_MEMO.join('\n\n')))
      return (await s.call<{ id: string }>('work.canvas.open', { sessionId, kind: 'document', title: REVIEW_MEMO_TITLE, source: memo })).id
    })
    if (memoItem) {
      await step('memo comment', async () => {
        await asAgent('doc_comment', { item: memoItem, quote: MEMO_QUOTE, body: MEMO_COMMENT })
        const { rows } = await s.call<{ rows: { thread: { publicId: string; quote?: string } }[] }>('work.docs.threads', { source: memo })
        const thread = rows.find((r) => r.thread.quote === MEMO_QUOTE)
        if (!thread) throw new Error("the agent's thread is not on the memo")
        await s.call('work.docs.thread', { source: memo, change: { op: 'reply', threadId: thread.thread.publicId, body: commentBody(MEMO_REPLY) } })
        lines.push(`OK review memo: one thread on "${MEMO_QUOTE}", the agent's comment and his reply`)
      })
      await step('memo suggestion', async () => {
        await asAgent('doc_suggest', { item: memoItem, markdown: [REVIEW_MEMO[0], REVIEW_MEMO[1], REVIEW_MEMO_NEW[0], REVIEW_MEMO[3], REVIEW_MEMO_NEW[1]].join('\n\n') })
        const { branches } = await s.call<{ branches: { diff: { rows: unknown[] } }[] }>('work.history.branches', { source: memo })
        if (branches.length !== 1) throw new Error(`${branches.length} branches wait, not one`)
        lines.push(`OK review memo: one branch waits with ${branches[0].diff.rows.length} rows`)
      })
    }

    // The budget: a .tcsheet read from its CSV as the pillar reads a dropped one (sheets/held.ts ensureCsvSheet), set to suggest.
    const sheetPath = `${dir}/${REVIEW_SHEET_TITLE}.tcsheet`
    const sheetItem = await step('budget', async () => {
      const { readCsv } = (await import(resolve(import.meta.dir, '../../src/main/server/work/sheets/writer.ts'))) as { readCsv: (text: string, id: string, name: string) => unknown }
      const { gz, writeTcsheet } = (await import(resolve(import.meta.dir, '../../src/main/server/work/sheets/host/backends.ts'))) as {
        gz: (wb: unknown) => Uint8Array
        writeTcsheet: (path: string, t: { meta: { title: string; rev: number; snapRev: number }; snapshots: Map<number, Uint8Array>; ops: unknown[]; suggestions: unknown[] }) => void
      }
      writeTcsheet(sheetPath, { meta: { title: REVIEW_SHEET_TITLE, rev: 0, snapRev: 0 }, snapshots: new Map([[0, gz(readCsv(BUDGET_CSV, 'workbook', 'Budget'))]]), ops: [], suggestions: [] })
      const id = (await s.call<{ id: string }>('work.canvas.open', { sessionId, kind: 'sheet', title: REVIEW_SHEET_TITLE, source: { at: 'file', host, path: sheetPath } })).id
      await s.call('work.sheets.mode', { itemId: id, mode: 'suggests' })
      return id
    })
    if (sheetItem)
      await step('budget suggestion', async () => {
        await asAgent('sheet_suggest', { item: sheetItem, cells: BUDGET_CELLS, reason: BUDGET_REASON })
        const view = await s.call<{ mode: string; suggestions: { changeSet: string; state: string; reason?: string }[] }>('work.sheets.open', { itemId: sheetItem })
        const sets = new Set(view.suggestions.map((x) => x.changeSet))
        const pending = view.suggestions.filter((x) => x.state === 'pending').length
        lines.push(`${pending === 3 && sets.size === 1 && view.suggestions.every((x) => x.reason === BUDGET_REASON) ? 'OK' : 'FAIL'} review budget: ${view.mode}, ${pending} pending in ${sets.size} change set, reason "${view.suggestions[0]?.reason ?? ''}"`)
      })
    return { lines }
  } finally {
    s.close()
  }
}

/** The PDF the Files proof asks about: in the reader's folder, open in no thread. */
export const FILES_ASK_PDF = 'Venue map.pdf'

/**
 * Ask from a file open in Files, read back on the host: a thread of the workspace now holds the PDF as its own item,
 * and it is not the reader's thread, which never opened it.
 */
export async function verifyFilesAsk(ready: WorkSeedReady & { environmentId: string }, workspaceId: string, readerSessionId: string): Promise<string[]> {
  const s = await socket(ready)
  try {
    const workspaces = await s.call<{ id: string; path: string }[]>('workspace.list', {})
    const folder = workspaces.find((w) => w.id === workspaceId)?.path
    if (!folder) return [`FAIL files ask: no workspace ${workspaceId} on the host`]
    const ref = { at: 'file', host: ready.environmentId, path: `${folder}/Nationals/${FILES_ASK_PDF}` }
    const { threads } = await s.call<{ threads: { sessionId: string; itemId: string }[] }>('work.files.threads', { workspaceId, ref })
    const held = threads.filter((t) => t.sessionId !== readerSessionId)
    if (!held.length) return [`FAIL files ask: no thread holds ${FILES_ASK_PDF} (the host names ${threads.length})`]
    const { items } = await s.call<{ items: { id: string; kind: string; title: string }[] }>('work.canvas.list', { sessionId: held[0].sessionId })
    const item = items.find((i) => i.id === held[0].itemId)
    return [`${item?.kind === 'pdf' ? 'PASS' : 'FAIL'} files ask: a new thread (${held[0].sessionId}) holds ${FILES_ASK_PDF} as its item${item ? ` "${item.title}" (${item.kind})` : ', which its canvas does not list'}`]
  } finally {
    s.close()
  }
}

/**
 * Save to TempCode's real save, read back on the host: the file the phone says it sent is in the Work workspace's own
 * folder with the same sha256. `report` is what the app wrote after the save (Documents/share-report.json). A save the
 * host refused is a line with the host's words, never a pass.
 */
export type ShareReport = { name: string; size: number; sha256: string; state: string; words?: string | null; unpicked?: boolean; workspaceId?: string | null }

/** The Share proof's real save, read back: Purdue Esports' folder (`folder`, from the host) by the file's sha256. */
export async function verifyShare(ready: WorkSeedReady, workspaceId: string, report: ShareReport | null): Promise<string[]> {
  if (!report || report.state !== 'done' || report.workspaceId !== workspaceId) return shareLines(workspaceId, report, undefined)
  const s = await socket(ready)
  try {
    const workspaces = await s.call<{ id: string; path: string }[]>('workspace.list', {})
    return shareLines(workspaceId, report, workspaces.find((w) => w.id === workspaceId)?.path)
  } finally {
    s.close()
  }
}

/** The Share proof's lines: the no-pick case, then the save, read from `folder` by sha256. */
export function shareLines(workspaceId: string, report: ShareReport | null, folder: string | undefined): string[] {
  if (!report) return ['NOT RUN share: the app wrote no share-report.json']
  // With no job checked, Save must stay off and queue nothing (the sheet never assumes the first job).
  const lines = [report.unpicked === true ? 'PASS share: with no job checked, Save stayed off and queued nothing' : 'FAIL share: with no job checked, Save was on or queued a file']
  if (report.state !== 'done') return [...lines, `${report.state === 'refused' ? 'REFUSED' : 'NOT SAVED'} share: ${report.name ? `"${report.name}" ` : ''}ended ${report.state}${report.words ? `: ${report.words}` : ''}`]
  if (report.workspaceId !== workspaceId) return [...lines, `FAIL share: the save was asked for ${report.workspaceId ?? 'no job'}, not Purdue Esports (${workspaceId})`]
  if (!folder) return [...lines, `FAIL share: no workspace ${workspaceId} on the host`]
  const path = `${folder}/${report.name}`
  if (!existsSync(path)) return [...lines, `FAIL share: ${report.name} is not in Purdue Esports' folder (it holds: ${readdirSync(folder).join(', ')})`]
  const sha = createHash('sha256').update(readFileSync(path)).digest('hex')
  return [...lines, `${sha === report.sha256 ? 'PASS' : 'FAIL'} share: ${report.name} is in Purdue Esports' folder, ${report.size} bytes, sha256 ${sha === report.sha256 ? 'as the phone sent it' : `${sha}, not the phone's ${report.sha256}`}`]
}

/** The Share proof passed: the no-pick case held and the save was read back by its hash, nothing less. */
export function shareProven(lines: string[]): boolean {
  return lines.length === 2 && lines.every((line) => line.startsWith('PASS share:'))
}

/** What the phone's review presses left on the host: the memo's branch accepted, his comment posted, the budget's change set accepted. */
export async function verifyReview(ready: WorkSeedReady, sessionId: string): Promise<string[]> {
  const s = await socket(ready)
  const lines: string[] = []
  try {
    const { items } = await s.call<{ items: { id: string; kind: string; title: string; source: unknown }[] }>('work.canvas.list', { sessionId })
    const memo = items.find((i) => i.kind === 'document' && i.title === REVIEW_MEMO_TITLE)
    if (!memo) lines.push(`FAIL review memo: no "${REVIEW_MEMO_TITLE}" open in the thread`)
    else {
      try {
        const { branches } = await s.call<{ branches: unknown[] }>('work.history.branches', { source: memo.source })
        // The pillar's own reader of the text: doc_read, as the thread reads it.
        const [read] = await workTools(ready, [{ sessionId, tool: 'doc_read', args: { item: memo.id } }])
        const holds = !read.failed && REVIEW_MEMO_NEW.every((words) => read.text.includes(words))
        lines.push(
          branches.length === 0 && holds
            ? `PASS the memo's branch is gone and its text holds "${REVIEW_MEMO_NEW.join('" and "')}"`
            : `FAIL the memo: ${branches.length} branches wait, its text ${read.failed ? `could not be read: ${read.text}` : holds ? 'holds the new words' : `does not hold the new words: ${JSON.stringify(read.text.split('\n---\n')[0])}`}`
        )
      } catch (err) {
        lines.push(`FAIL the memo's branches: ${String(err)}`)
      }
      try {
        const { rows, names } = await s.call<{ rows: { thread: { quote?: string; resolved: boolean; deletedAt: number | null }; comments: { body: string; authorMemberId: string; deletedAt: number | null }[] }[]; names: Record<string, string> }>('work.docs.threads', { source: memo.source })
        const live = rows.filter((r) => r.thread.deletedAt === null)
        for (const r of live)
          lines.push(`INFO memo thread on "${r.thread.quote ?? ''}"${r.thread.resolved ? ' (resolved)' : ''}: ${r.comments.filter((c) => c.deletedAt === null).map((c) => `${names[c.authorMemberId] ?? c.authorMemberId}: ${plainBody(c.body)}`).join(' / ')}`)
        const found = live.some((r) => r.comments.some((c) => c.deletedAt === null && plainBody(c.body) === REVIEW_PHONE_COMMENT))
        lines.push(`${found ? 'PASS' : 'FAIL'} the phone's comment "${REVIEW_PHONE_COMMENT}" is on the memo`)
      } catch (err) {
        lines.push(`FAIL the memo's threads: ${String(err)}`)
      }
    }
    const sheet = items.find((i) => i.kind === 'sheet' && i.title === REVIEW_SHEET_TITLE)
    if (!sheet) lines.push(`FAIL review budget: no "${REVIEW_SHEET_TITLE}" open in the thread`)
    else {
      try {
        const view = await s.call<{ suggestions: { state: string }[] }>('work.sheets.open', { itemId: sheet.id })
        const states = view.suggestions.reduce<Record<string, number>>((n, x) => ({ ...n, [x.state]: (n[x.state] ?? 0) + 1 }), {})
        const [read] = await workTools(ready, [{ sessionId, tool: 'sheet_read', args: { item: sheet.id, range: 'A1:C6' } }])
        const cells = read.text.replace(/\n/g, ' ; ')
        const taken = !read.failed && BUDGET_CELLS.every((c) => new RegExp(`\\b${c.at} ${JSON.stringify(c.v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(read.text))
        lines.push(`${view.suggestions.length === 0 && taken ? 'PASS' : 'FAIL'} the budget: ${view.suggestions.length} open suggestions ${JSON.stringify(states)}; cells now: ${read.failed ? `could not be read: ${read.text}` : cells}`)
      } catch (err) {
        lines.push(`FAIL the budget: ${String(err)}`)
      }
    }
    return lines
  } finally {
    s.close()
  }
}

// The proof parts m2 to m5 (the build "All of Work on the iPhone", steps M2d, M3d, M4c and M5c): what each part needs
// on the test server beyond seedWork's two jobs. Each builder is pure and held to the wire's own schemas by
// scripts/ios-seeds.test.ts; each seed calls the host as a phone or desktop would. A step the server cannot take is
// a NOT RUN line, never a stop: the part's shots still run and the report says what is missing.

type Step = (what: string, run: () => Promise<unknown>) => Promise<void>
function stepper(lines: string[], part: string): Step {
  return async (what, run) => {
    try {
      await run()
      lines.push(`OK ${part} ${what}`)
    } catch (err) {
      lines.push(`NOT RUN ${part} ${what}: ${String(err)}`)
    }
  }
}

/**
 * m2: LifeKit's fixture day names conversations and people in the cosmic and hypixel sectors (Dana Lee, #builds,
 * #editors, Tom Beck); a row opens only in a job of its sector, so the part adds a job for each.
 */
export const M2_JOBS = [
  { name: 'CosmicGames', sector: 'cosmic' },
  { name: 'Hypixel', sector: 'hypixel' }
] as const

export async function seedM2(ready: WorkSeedReady): Promise<{ lines: string[] }> {
  const s = await socket(ready)
  const lines: string[] = []
  const step = stepper(lines, 'm2')
  try {
    for (const job of M2_JOBS) await step(`job ${job.name}`, () => s.call('workspace.create', { kind: 'work', ...job }))
    return { lines }
  } finally {
    s.close()
  }
}

/**
 * The nav set (TC_PROOF_SET=nav): the repo `cosmic-web` linked to the job Unify, as his press on the desktop links it,
 * so the job's page holds the repo's threads and Home has no row for it.
 */
export async function seedNav(ready: WorkSeedReady & { environmentId: string }, unify: string): Promise<void> {
  const s = await socket(ready)
  try {
    const repo = (await s.call<{ id: string; name: string; linkId?: string | null }[]>('workspace.list')).find((w) => w.name === 'cosmic-web')
    if (!repo) throw new Error('nav seed: no cosmic-web on the server')
    await s.call('work.links.set', { workWorkspaceId: unify, code: { host: ready.environmentId, workspaceId: repo.id, linkId: repo.linkId ?? null, name: repo.name }, linked: true })
  } finally {
    s.close()
  }
}

/** A solid picture as PNG bytes, written by hand (no image library here): 8-bit RGB, one IDAT. */
export function solidPng(width: number, height: number, rgb: [number, number, number]): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    return c >>> 0
  })
  const crc = (bytes: Buffer) => {
    let c = 0xffffffff
    for (const b of bytes) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(4)
    head.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const tail = Buffer.alloc(4)
    tail.writeUInt32BE(crc(body))
    return Buffer.concat([head, body, tail])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr.set([8, 2, 0, 0, 0], 8)
  const row = Buffer.alloc(1 + width * 3)
  for (let x = 0; x < width; x++) row.set(rgb, 1 + x * 3)
  const raw = Buffer.concat(Array.from({ length: height }, () => row))
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

/** m3: a folder of the Purdue job's own with a PDF and two pictures, for the folder, its grid and the open Duo's pick. */
export const M3_FOLDER = 'Budgets'
export const M3_PDF = 'Spring budget.pdf'
export function m3Files(): { name: string; bytes: Buffer }[] {
  return [
    { name: M3_PDF, bytes: pdfOf([['Spring budget', 'Arena, travel and prizes.', 'Dummy text for the proof.'], ['Travel', 'Two vans, one night.', 'Dummy text for the proof.']]) },
    { name: 'Arena photo.png', bytes: solidPng(1200, 800, [52, 120, 246]) },
    { name: 'Stage photo.png', bytes: solidPng(800, 1200, [240, 140, 40]) }
  ]
}

/** The file m3 puts in the Trash first, so the Trash lens has a row with Put Back. */
export const M3_TRASHED = 'Old budget.pdf'
export function m3TrashParams(purdue: string, host: string, dir: string) {
  return { workspaceId: purdue, refs: [{ at: 'file' as const, host, path: `${dir}/${M3_TRASHED}` }], op: 'ios-m3-trash-old-budget' }
}

export async function seedFilesM3(ready: WorkSeedReady & { environmentId: string }, purdue: string): Promise<{ lines: string[] }> {
  const { mkdirSync, writeFileSync } = await import('node:fs')
  const s = await socket(ready)
  const lines: string[] = []
  const step = stepper(lines, 'm3')
  try {
    const workspaces = await s.call<{ id: string; path: string }[]>('workspace.list', {})
    const dir = `${workspaces.find((w) => w.id === purdue)!.path}/${M3_FOLDER}`
    await step(`files in ${M3_FOLDER}`, async () => {
      mkdirSync(dir, { recursive: true })
      for (const file of m3Files()) writeFileSync(`${dir}/${file.name}`, file.bytes)
    })
    await step(`${M3_TRASHED} in the Trash`, async () => {
      writeFileSync(`${dir}/${M3_TRASHED}`, pdfOf([['Old budget', 'Last spring’s numbers.']]))
      await s.call('work.files.trash', m3TrashParams(purdue, ready.environmentId, dir))
    })
    return { lines }
  } finally {
    s.close()
  }
}

/** m4: Search's Recent in the Work scope, two threads he opened in two jobs, kept by the host's own `opened`. */
export function m4RecentHits(ids: { purdue: string; unify: string; venue: string; invoices: string }, now: number) {
  return [
    { key: `thread:${ids.venue}`, kind: 'thread', title: WORK_THREAD_TITLE, workspaceId: ids.purdue, at: now - 30 * 60_000, open: { to: 'thread' as const, sessionId: ids.venue } },
    { key: `thread:${ids.invoices}`, kind: 'thread', title: 'Overdue invoices', workspaceId: ids.unify, at: now - 3 * 3_600_000, open: { to: 'thread' as const, sessionId: ids.invoices } }
  ]
}

export async function seedSearchM4(ready: WorkSeedReady, ids: Parameters<typeof m4RecentHits>[0]): Promise<{ lines: string[] }> {
  const s = await socket(ready)
  const lines: string[] = []
  const step = stepper(lines, 'm4')
  try {
    for (const hit of m4RecentHits(ids, Date.now())) await step(`recent ${hit.title}`, () => s.call('work.search.opened', { hit }))
    return { lines }
  } finally {
    s.close()
  }
}

/**
 * m5: the Purdue job's Money (Owed to You, You Owe, a month of paid rows past the eight the page shows, two receipts
 * waiting: one read, with no amount, and one the host still reads) and its Plays (one takes text and a date, one a
 * mail). Review's week and the Unpaid deposit are seedToday's, which the part also runs.
 */
export const M5_PAID_ROWS = 12
export function m5MoneyRows(purdue: string, now: number) {
  const at = new Date(now)
  const day = (back: number) => ledgerDay(new Date(at.getFullYear(), at.getMonth(), Math.max(1, at.getDate() - back)))
  const paid = Array.from({ length: M5_PAID_ROWS }, (_, i) => ({
    workspaceId: purdue,
    key: `ios-m5-paid-${String(i + 1).padStart(2, '0')}`,
    fields: { date: day(i), who: ['Campus dining', 'Office Depot', 'Arena AV crew', 'Bus charter'][i % 4], what: `Spring LAN ${['snacks', 'printing', 'sound', 'travel'][i % 4]}`, way: 'out' as const, amount: 1250 + i * 375, status: 'Paid' as const }
  }))
  const entries = [
    ...paid,
    { workspaceId: purdue, key: 'ios-m5-reimburse', fields: { date: day(2), who: 'Office Depot', what: 'Bracket printouts', way: 'out' as const, amount: 3418, status: 'To reimburse' as const } },
    { workspaceId: purdue, key: 'ios-m5-owe', fields: { date: day(1), who: 'Arena AV crew', what: 'Sound check', way: 'out' as const, amount: 15000, status: 'Unpaid' as const } }
  ]
  const picture = solidPng(60, 90, [250, 250, 245]).toString('base64')
  const receipts = [
    { key: 'ios-m5-receipt-read', workspaceId: purdue, name: 'Campus store receipt.png', mime: 'image/png', part: 0, parts: 1, dataBase64: picture, lines: [{ text: 'Campus Store' }, { text: 'Thank you' }], source: 'phone' as const },
    { key: 'ios-m5-receipt-reading', workspaceId: purdue, name: 'Pizza receipt.png', mime: 'image/png', part: 0, parts: 1, dataBase64: picture, source: 'phone' as const }
  ]
  return { entries, receipts }
}

export function m5Plays(purdue: string) {
  return [
    { workspaceId: purdue, name: 'Weekly recap', instructions: 'Write the week’s recap for the staff channel from the notes he gives, for the date he picks.', takes: ['date', 'text'] as ('date' | 'text' | 'mail')[] },
    { workspaceId: purdue, name: 'Answer a sponsor', instructions: 'Draft a reply to the sponsor mail he picks; keep it short and thank them first.', takes: ['mail'] as ('date' | 'text' | 'mail')[] }
  ]
}

export async function seedM5(ready: WorkSeedReady, purdue: string): Promise<{ lines: string[] }> {
  const s = await socket(ready)
  const lines: string[] = []
  const step = stepper(lines, 'm5')
  try {
    const { entries, receipts } = m5MoneyRows(purdue, Date.now())
    await step(`${entries.length} ledger rows`, async () => {
      for (const entry of entries) await s.call('work.money.entry', entry)
    })
    for (const receipt of receipts) await step(`receipt ${receipt.name}`, () => s.call('work.money.receive', receipt))
    for (const play of m5Plays(purdue)) await step(`play ${play.name}`, () => s.call('work.routines.playSave', play))
    return { lines }
  } finally {
    s.close()
  }
}
