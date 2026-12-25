import type { RecordPage, ServerRecord } from '../contract-servers'

/** The record in words (docs/agents/servers.md "Access"): what was done, in the past, and what it was done to. What was only asked for, allowed or refused is not told as done. */

/** Before `what`; an act with none here says itself whole ("Read /etc/hosts"). */
const DID: Record<string, string> = {
  'servers.run': 'Ran',
  'servers.run.stop': 'Stopped',
  'servers.terminal.open': 'Opened',
  'servers.terminal.close': 'Closed',
  'servers.terminal.rename': 'Renamed a terminal to',
  'servers.terminal.type': 'Typed',
  'servers.terminal.drive': 'Took the keyboard of',
  'servers.save': 'Changed',
  'servers.remove': 'Removed',
  'servers.group.save': 'Changed the group',
  'servers.group.remove': 'Removed the group',
  'servers.test': 'Tested',
  'servers.disconnect': 'Disconnected from',
  'servers.access.set': 'Set access,',
  'servers.jobs.set': 'Set who sees',
  'servers.hostKey.accept': 'Trusted the new key of',
  'servers.secret.set': 'Set the',
  'servers.secret.ask': 'Asked for the',
  'servers.keys.make': 'Made the key',
  'servers.keys.import': 'Imported the key',
  'servers.keys.rename': 'Renamed the key',
  'servers.keys.remove': 'Deleted the key',
  'servers.pass.end': 'Ended an allowance',
  'servers.transfers.act': 'Changed a copy',
  'servers.web.save': 'Named a web app',
  'servers.web.close': 'Closed',
  'servers.web.remove': 'Removed',
  'servers.import.take': 'Imported',
  'servers.service.restart': 'Restarted Servers',
  connect: 'Signed in as',
  drop: 'Lost the connection to',
  // with a key lent to a session on the row's server
  lend: 'Used a lent key for',
  'lend-refused': 'Was refused a lent key',
  // a lasting link from the row's server, tried by Docket
  'link-failed': 'Can no longer sign in to',
  'link-works': 'Signs in again to',
  'link-left': 'Could not be reached to remove',
  transfer: 'Copied'
}
/** What a thread can ask for: an act that waited, or was refused, has not happened. */
const DO: Record<string, string> = {
  'servers.run': 'Run',
  'servers.run.stop': 'Stop',
  'servers.terminal.open': 'Open',
  'servers.terminal.close': 'Close',
  'servers.terminal.rename': 'Rename a terminal to',
  'servers.terminal.type': 'Type',
  'servers.terminal.drive': 'Take the keyboard of',
  'servers.save': 'Change',
  'servers.remove': 'Remove',
  'servers.group.remove': 'Remove the group',
  'servers.hostKey.accept': 'Trust the new key of',
  'servers.keys.remove': 'Delete the key',
  'servers.secret.ask': 'Type the'
}
/** Acts whose `what` is only an id of ours, so the words before it say it all. */
const ALONE = new Set(['servers.pass.end', 'servers.transfers.act', 'servers.service.restart'])
const CODE = new Set(['servers.run', 'servers.run.each', 'servers.run.stop', 'servers.terminal.type'])
const ACCESS: Record<string, string> = { off: 'Off', ask: 'Ask', free: 'Run freely' }

export function recordWords(row: Pick<ServerRecord, 'act' | 'what' | 'outcome'>): { did: string; what: string; code: boolean } {
  // a connection that failed is written as its error, which is a sentence
  if (row.outcome === 'failed' && (row.act === 'connect' || row.act === 'host-key-changed')) return { did: '', what: row.what, code: false }
  const asked = row.outcome === 'asked' || row.outcome === 'allowed' || row.outcome === 'refused'
  const did = (asked && DO[row.act]) || DID[row.act] || ''
  const what = ALONE.has(row.act) ? '' : row.act === 'servers.access.set' ? row.what.replace(/: (off|ask|free)$/, (_, to: string) => `: ${ACCESS[to]}`) : row.what
  return { did: did || (what ? '' : row.act), what, code: CODE.has(row.act) }
}

/** One service's rows, newest first, and whether it has older ones. Each computer that reaches servers keeps its own record. */
export interface RecordPart extends RecordPage {
  env: string | null
}
/** All of them as one, newest first. A row is held back while another computer may still have a newer one that was not read. */
export function mergeRecords(parts: readonly RecordPart[]): { rows: (ServerRecord & { env: string | null })[]; more: boolean } {
  const from = Math.max(0, ...parts.filter((p) => p.more).map((p) => p.rows.at(-1)?.at ?? 0))
  const rows = parts.flatMap((p) => p.rows.map((r) => ({ ...r, env: p.env }))).filter((r) => r.at >= from)
  return { rows: rows.sort((a, b) => b.at - a.at || b.seq - a.seq), more: parts.some((p) => p.more) }
}
