import type { SessionMeta } from '@shared/events'
import type { ForwardResult } from '@shared/contract'

/**
 * Messages a host answered for before their thread's harness took them (send_to_agent, deliver.ts `acceptAsPerson`).
 * The sender was told `sent`; one that does not go is told to it as a report of its own, and none is lost to a restart:
 * each is kept in the settings until its outcome is known.
 */
const PREFIX = 'sent-word:'
const SHOWN = 160
/** The harness was stopped while the message waited for it (sendTurn's `failed`). */
const STOPPED = 'the thread was stopped before its harness took it'

export interface SentWord {
  id: string
  /** The sender, on this host. */
  from: string
  /** The thread it went to, as the sender names it (`<host>:<id>` for one on another computer). */
  to: string
  title: string
  text: string
  /** On another computer: the name that host knows the message by, to ask where it went (contract-crosshost.ts `outcomeOf`). */
  far?: string
}

interface Settings {
  getSetting(key: string): string | null
  setSetting(key: string, value: string | null): void
}
interface Reports {
  get(id: string): SessionMeta | null | undefined
  deliverAgentReport(id: string, report: { agentId: string; title: string; status: string; text: string }, opts?: { hold?: boolean }): boolean | void
}

const oneLine = (text: string): string => {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > SHOWN ? `${line.slice(0, SHOWN).trimEnd()}…` : line
}

function tell(reports: Reports, word: SentWord, what: string, hold: boolean): boolean {
  const { from, to, title, text } = word
  const report = {
    agentId: to,
    title,
    status: reports.get(to)?.status ?? 'error',
    text: `<subagent-report>\nAutomatic notification: your message to "${title}" (${to}) ${what}\nIt began: "${text}"\nDo not reply to this notification itself.\n</subagent-report>`
  }
  // A registry that is closing keeps no report: the word stays kept, and the next boot says it.
  return reports.deliverAgentReport(from, report, { hold }) !== false
}

/**
 * Keep a message until `went` says where it went, and tell its sender of one that did not. One its thread's host put
 * back in the queue goes later by itself, so its sender reads that with its next turn; a harness that would not start
 * wakes it, unless the thread's own settle does (`hears`).
 */
export function followWord(settings: Settings, reports: Reports, word: SentWord, went: Promise<ForwardResult['kind']>, hears: () => boolean = () => false): void {
  settings.setSetting(PREFIX + word.id, JSON.stringify({ ...word, text: oneLine(word.text) } satisfies SentWord))
  const kept = { ...word, text: oneLine(word.text) }
  void went
    .then(
      (kind) => {
        if (kind !== 'queued') return true
        const failed = reports.get(word.to)?.status === 'error'
        return tell(reports, kept, failed ? 'waits at the front of its queue: its harness did not start. It goes with the thread\'s next turn.' : 'went back to its queue: it goes when the turn it waits behind ends.', !failed || hears())
      },
      (err: unknown) => {
        const why = err instanceof Error ? err.message : String(err)
        return tell(reports, kept, `may not have been delivered: ${why === 'the message was not delivered' ? STOPPED : why}. Send it again if it still matters and the thread does not have it.`, false)
      }
    )
    .then((told) => {
      if (told) settings.setSetting(PREFIX + word.id, null)
    })
    .catch((err: unknown) => console.error(`[send] ${word.to}: its sender could not be told: ${err instanceof Error ? err.message : String(err)}`))
}

/** Boot: what the last process answered for and never saw go. One on another computer is asked for there (`ask`, null when
 *  the sender may no longer reach it); one here went down with this host's queue and harness, so its sender hears it. */
export function sentWordsAtBoot(settings: Settings & { settingsWithPrefix(prefix: string): Map<string, string> }, reports: Reports, ask: (word: SentWord) => Promise<ForwardResult['kind']> | null): void {
  for (const [key, raw] of settings.settingsWithPrefix(PREFIX)) {
    let word: SentWord
    try {
      word = JSON.parse(raw) as SentWord
    } catch {
      settings.setSetting(key, null)
      continue
    }
    const went = (word.far ? ask(word) : null) ?? Promise.reject(new Error('Docket restarted before its harness was known to take it. Check the thread first (check_agent): it may have it'))
    if (reports.get(word.from)) followWord(settings, reports, word, went)
    else {
      went.catch(() => {})
      settings.setSetting(key, null)
    }
  }
}
