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
function scene(count: number): FramePorts {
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
        ...running, isMaster: true, latestStep: 'Checking plant names', estimatedPercent: 50,
        busyWith: {line:'Reading the planting guide', since:now - minute} as ActivityRow['busyWith'],
        forecast: { at: now + 8 * minute, asOf: now } as ActivityRow['forecast']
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
      row('labels', 'Museum', 'Review the exhibition labels', {...running,readAt: 0}),
      row('orders', 'Garden', 'Count seed orders', {status: 'queued'}),
      row('scan', 'Museum', 'Read the archive scans', { status: 'error', readAt:0,latestStep: 'File missing' }),
      row('posters', 'Museum', 'Check the posters', { status:'waiting',needsYou:true,updatedAt: now - 2 * 86400000 }),
      row('stock', 'Garden', 'Audit the seed bank', { ...running, latestStep:'Matching the latest orders' }),
      row('dates', 'Museum', 'Verify the exhibit dates', { ...running, latestStep:'Reading the programme' }),
      row('art', 'Press', 'Prepare the illustrations', { ...running, latestStep:'Resizing the cover' }),
      row('print', 'Press', 'Review the page proofs', { ...running, latestStep:'Checking the print margins' })
    ]
  }
  const roots = snapshot.rows.filter(row=>!row.master)
  const ordered = [roots[1],roots[0],...roots.slice(2)]
  snapshot.rows = [...ordered.slice(0,count),...snapshot.rows.filter(row => row.master)]
  return {
    activity: { getSnapshot: () => snapshot },
    getRoute: () => ({ kind: 'overview', version: 2 }),
    interest: () => () => {}
  } as unknown as FramePorts
}

export function OverviewPreview({ view = 'Workspaces', count = 6, width = 1440 }: { view?: View; count?: number; width?: number }) {
  const [ports] = useState(() => scene(count))
  const [ready, setReady] = useState<View>()
  // Mount with the same preference as the real view, only in the preview window.
  useLayoutEffect(() => {
    const key = 'docket.overview.view'
    const previous = localStorage.getItem(key)
    localStorage.setItem(key, view)
    // ui:preview serialises the client tree in jsdom, before Chrome has
    // measured it. Give only the list the dimensions of this capture.
    const prototype = HTMLElement.prototype
    const restore = (['offsetWidth','offsetHeight'] as const).map(name => {
      const descriptor = Object.getOwnPropertyDescriptor(prototype,name)!
      Object.defineProperty(prototype,name,{...descriptor,get(this:HTMLElement) {
        if (this.matches('.ov-list, .ov-body')) return name === 'offsetWidth' ? width : width < 640 ? 744 : 780
        return descriptor.get!.call(this)
      }})
      return () => Object.defineProperty(prototype,name,descriptor)
    })
    setReady(view)
    return () => {
      restore.forEach(fn=>fn())
      if (previous === null) localStorage.removeItem(key)
      else localStorage.setItem(key, previous)
    }
  }, [view,width])
  return (
    <div data-preview-stage="" className="bg-background" style={{height:860}}>
      <style>{styles + '\n.preview-shot { padding: 0 }'}</style>
      {ready === view && <Overview ports={ports} />}
    </div>
  )
}
