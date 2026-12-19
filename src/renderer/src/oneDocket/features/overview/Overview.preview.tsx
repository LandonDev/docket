import { readFileSync } from 'node:fs'
import { useState } from 'react'
import '../../../lib/tcserver/workspaces'
import type { WorkspaceMeta } from '../../../lib/tcserver/types'
import { workspaceIdentity } from '../../identity'
import type { FramePorts } from '../../ports'
import type { ActivityRow, ActivitySnapshot } from '../activity/activity'
import { Overview } from './Overview'

// The preview's fresh app stylesheet omits feature sheets loaded by the renderer.
const styles = ['overview.css', 'tail.css', 'peek.css'].map(name => readFileSync(new URL('./' + name, import.meta.url), 'utf8')).join('\n')
const host = 'preview'
const ref = (sessionId: string) => ({ host, sessionId })
const minute = 60000
export const previewClock = Date.UTC(2026, 11, 19, 21, 42)

// A job with two repos, a repo of its own, and a second job: the place line names a repo only inside the job's tab.
const identity = workspaceIdentity({
  primary: host, box: host, ownOrder: [], workOn: new Set([host]), reachable: new Set([host]),
  workspaces: [
    { id: 'Garden', environmentId: host, name: 'Garden', path: '/work/garden', kind: 'work', sector: 'garden' },
    { id: 'catalogue', environmentId: host, name: 'seed-catalogue', path: '/src/seed-catalogue', linkId: 'wl_catalogue' },
    { id: 'site', environmentId: host, name: 'garden-site', path: '/src/garden-site', linkId: 'wl_site' },
    { id: 'Museum', environmentId: host, name: 'Museum', path: '/src/museum', linkId: 'wl_museum' },
    { id: 'Press', environmentId: host, name: 'Press', path: '/work/press', kind: 'work', sector: 'press' }
  ] as WorkspaceMeta[],
  links: ['catalogue', 'site'].map(codeWorkspaceId => ({ workHost: host, workWorkspaceId: 'Garden', codeHost: host, codeWorkspaceId }) as never)
})

/** A busy afternoon: one batch at work in a job, threads at work with no master, and four that wait on him. */
export function scene(count = 12): ActivitySnapshot {
  const now = previewClock
  function row(id: string, workspaceId: string, title: string, extra: Partial<ActivityRow> = {}): ActivityRow {
    return {
      ref: ref(id), environmentId: host, workspace: { host, workspaceId }, title,
      status: 'done', threadType: 'implementation', createdAt: now - 90 * minute, updatedAt: now - minute, readAt: now,
      provider: 'codex', model: 'gpt-6.3-astra', pendingChildren: [],
      scope: workspaceId === 'Garden' || workspaceId === 'Press' ? 'work' : 'code', ...extra
    } as ActivityRow
  }
  const due = (minutes: number, worked: number, total: number) =>
    ({ at: now + minutes * minute, low: now + (minutes - 4) * minute, high: now + (minutes + 9) * minute, asOf: now,
      progress: { worked: worked * minute, total: total * minute, rate: 1 } }) as ActivityRow['forecast']
  const running = (elapsed: number) => ({ status: 'running', atWork: 1, activeElapsed: elapsed * minute, busySince: now - elapsed * minute }) as const
  const child = (id: string, title: string, extra: Partial<ActivityRow> = {}, repo = 'catalogue') => row(id, repo, title, { master: ref('edition'), ...extra })
  const rows = [
    row('edition', 'Garden', 'Prepare the new edition', {
      ...running(52), isMaster: true, threadType: 'chat', provider: 'claude', model: 'claude-fable-5-2',
      latestStep: 'Six chapters are set and two are in review. The index waits for the last plant names.',
      forecast: due(38, 112, 200), estimatedPercent: 56,
      pendingChildren: [{ ref: ref('cover'), title: 'Proof the cover', status: 'queued' }]
    }),
    child('names', 'Check plant names', { ...running(31), latestStep: 'Comparing Latin names with the register', forecast: due(9, 31, 40), estimatedPercent: 77 }),
    child('photos', 'Match the photographs to each entry', { ...running(24), threadType: 'research', latestStep: 'Reading captions for chapter seven', forecast: due(16, 24, 40), estimatedPercent: 60 }),
    child('maps', 'Redraw the bed maps', { ...running(18), latestStep: 'Running the layout check', forecast: due(22, 18, 40), estimatedPercent: 45 }, 'site'),
    child('glossary', 'Rewrite the glossary', { ...running(12), threadType: 'planning', latestStep: 'Drafting entries from M to P', forecast: due(31, 12, 43), estimatedPercent: 27 }),
    child('frost', 'Verify the frost dates', { ...running(6), latestStep: 'Reading the station records' }, 'site'),
    child('rights', 'Clear the picture rights', {
      status: 'waiting', needsYou: true, latestStep: 'Which licence covers the archive scans?',
      clear: [{ ref: ref('rights'), own: 'waiting' }]
    }),
    child('index', 'Update the index', { status: 'queued' }),
    child('errata', 'Fold in the errata', { status: 'queued' }),
    child('preface', 'Set the preface', { updatedAt: now - 20 * minute }),
    child('contents', 'Set the contents page', { updatedAt: now - 34 * minute }),
    row('orders', 'catalogue', 'Count the seed orders', { ...running(14), threadType: 'chat', latestStep: 'Matching orders to the stock list', forecast: due(6, 14, 20), estimatedPercent: 70 }),
    row('plan', 'Museum', 'Trace the gallery floor plan', { ...running(41), latestStep: 'Drawing the west wing', forecast: due(12, 41, 53), estimatedPercent: 77 }),
    row('labels', 'Museum', 'Review the exhibition labels', { ...running(9), threadType: 'research', provider: 'claude', model: 'claude-opus-5-5', latestStep: 'Reading the loan agreements' }),
    row('dates', 'Museum', 'Verify the exhibit dates', { ...running(5), threadType: 'chat', latestStep: 'Reading the programme' }),
    row('proofs', 'Press', 'Review the page proofs', { ...running(27), latestStep: 'Checking the print margins', forecast: due(19, 27, 46), estimatedPercent: 58 }),
    row('art', 'Press', 'Prepare the illustrations', { ...running(3), threadType: 'prototype', latestStep: 'Resizing the cover' }),
    row('guide', 'Garden', 'Send the spring planting guide', {
      status: 'waiting', threadType: 'chat', needsYou: true, latestStep: 'Should the guide go to the whole mailing list?',
      clear: [{ ref: ref('guide'), own: 'waiting' }]
    }),
    row('scans', 'Museum', 'Read the archive scans', {
      status: 'stopped', needsYou: true, latestStep: 'Reading page 212 of 480', clear: [{ ref: ref('scans'), own: 'stopped' }]
    }),
    row('posters', 'Press', 'Check the posters', {
      status: 'error', needsYou: true, latestStep: 'The print file is missing', clear: [{ ref: ref('posters'), own: 'error' }]
    })
  ]
  const batch = rows.filter(r => r.master || r.ref.sessionId === 'edition')
  const loose = rows.filter(r => !batch.includes(r))
  return {
    version: 1, revision: 1, hosts: [{ host, environmentId: host, name: 'The box', state: 'online', asOf: now }],
    rows: count >= 12 ? rows : count ? [...batch, ...loose.slice(0, count)] : []
  }
}

function ports(count: number): FramePorts {
  const snapshot = scene(count)
  return {
    activity: { getSnapshot: () => snapshot },
    identity,
    getRoute: () => ({ kind: 'overview', version: 2 }),
    interest: () => () => {}
  } as unknown as FramePorts
}

export function OverviewPreview({ count = 12 }: { count?: number }) {
  const [frame] = useState(() => ports(count))
  return (
    <div data-preview-stage="" className="bg-background" style={{ height: count ? 2400 : 320 }}>
      <style>{styles + '\n.preview-shot { padding: 0 }'}</style>
      <Overview ports={frame} />
    </div>
  )
}
