import { readFileSync } from 'node:fs'
import { useLayoutEffect, useState } from 'react'
import '../../../lib/tcserver/workspaces'
import type { FramePorts } from '../../ports'
import type { ActivityRow, ActivitySnapshot } from '../activity/activity'
import type { View } from './model'
import { Overview } from './Overview'

// The preview's fresh app stylesheet omits feature sheets loaded by the renderer.
const styles = readFileSync(new URL('./overview.css', import.meta.url), 'utf8')
const host = 'preview'
const ref = (sessionId: string) => ({ host, sessionId })
function scene(): FramePorts {
  const now = Date.now()
  const minute = 60000
  function row(id: string, workspaceId: string, title: string, extra: Partial<ActivityRow> = {}): ActivityRow {
    return {
      ref: ref(id), environmentId: host, workspace: { host, workspaceId }, title,
      status: 'done', threadType: 'chat', updatedAt: now - minute, readAt: now,
      provider: 'codex', model: 'gpt-6.3-astra', pendingChildren: [], ...extra
    } as ActivityRow
  }
  const running = { status: 'running', activeElapsed: 4 * minute } as const
  const snapshot: ActivitySnapshot = {
    version: 1, revision: 1, hosts: [{ host, environmentId: host, name: 'The box', state: 'online', asOf: now }],
    rows: [
      row('review', 'Garden', 'Send the spring planting guide', {
        status: 'waiting', needsYou: true, latestStep: 'Check the mailing list'
      }),
      row('guide', 'Garden', 'Prepare the new edition', {
        ...running, isMaster: true, latestStep: 'Checking plant names', estimatedPercent: 50
      }),
      row('index', 'Garden', 'Update the index', { master: ref('guide') }),
      row('names', 'Garden', 'Check plant names', { ...running, master: ref('guide') }),
      row('photos', 'Garden', 'Match the photographs to each entry', {
        ...running, latestStep: 'Comparing the last two pages', estimatedPercent: 65,
        forecast: { at: now + 2 * minute, asOf: now } as ActivityRow['forecast']
      }),
      row('maps', 'Museum', 'Trace the gallery floor plan', {
        ...running, latestStep: 'Drawing the west wing'
      }),
      row('labels', 'Museum', 'Review the exhibition labels', { readAt: 0 }),
      row('orders', 'Garden', 'Count seed orders'),
      row('scan', 'Museum', 'Read the archive scans', { status: 'error', latestStep: 'File missing' }),
      row('posters', 'Museum', 'Check the posters', { updatedAt: now - 2 * 86400000 })
    ]
  }
  return {
    activity: { getSnapshot: () => snapshot },
    getRoute: () => ({ kind: 'overview', version: 2 }),
    interest: () => () => {}
  } as unknown as FramePorts
}

export function OverviewPreview({ view = 'Workspaces' }: { view?: View }) {
  const [ports] = useState(scene)
  const [ready, setReady] = useState<View>()
  // Mount with the same preference as the real view, only in the preview window.
  useLayoutEffect(() => {
    const key = 'docket.overview.view'
    const previous = localStorage.getItem(key)
    localStorage.setItem(key, view)
    setReady(view)
    return () => {
      if (previous === null) localStorage.removeItem(key)
      else localStorage.setItem(key, previous)
    }
  }, [view])
  return (
    <div data-preview-stage="" className="bg-background">
      <style>{styles}</style>
      {ready === view && <Overview ports={ports} />}
    </div>
  )
}
