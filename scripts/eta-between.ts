/** NODE_ENV=test .temp-code/bin/heavy node_modules/.bin/vite-node --config vitest.config.ts scripts/eta-between.ts */
import { strict as assert } from 'node:assert'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import type { SessionMeta } from '@shared/events'
import { worktreeSlug } from '@shared/preamble'
import { betweenTurns, reviewHistory } from '../src/main/server/eta/between'
import { Rounds } from '../src/main/server/eta/rounds'
import { landingState } from '../src/main/server/mergeBranch'

const path = process.argv[2] ?? '/srv/agents/temp-code-data/docket.db'
const db = new DatabaseSync(pathToFileURL(path).href + '?mode=ro', { readOnly: true })
db.exec('PRAGMA query_only=ON')
const now = Date.now()
const rows: { thread: string; at: string; between: boolean }[] = []
const finished = [
  '0jrGFlVmGOrB', '6Fl7gmpkyRpq', 'LbzSdSwNr6-I', 'SFWX6zn5Wxih', 'v-gjKjv1m_5-',
  'FgrxnruNQm8B', '_8MZ1VQrEJVb', 'rP4gSNSeDPeW', 'ewnOARc4Ephe', 'nQn2HdNaeNT0',
  'nDeoi9ZtUZuQ', 'py9sFTnSIy-R', 'ZGm6QicK6NqN', 'QpdQZn000hYF'
]
for (const id of finished) {
  const job = db.prepare(`SELECT s.title,s.cwd,s.status,j.completed,j.started_at,j.closed,j.master_id,
    m.is_master AND NOT m.archived AS pinned, p.cwd AS repo,p.branch,
    (m.status IN ('running','starting') OR EXISTS (SELECT 1 FROM sessions a
      WHERE (a.master_id=m.id OR a.parent_id=m.id) AND a.id<>s.id AND a.archived=0
        AND a.status IN ('running','starting','watching'))) AS active,
    EXISTS(SELECT 1 FROM eta_rounds r WHERE r.session_id=s.id AND r."by"='master'
      AND r.began_at>=j.completed AND r.ended_at IS NULL) AS reading
    FROM eta_jobs j JOIN sessions s ON s.id=j.session_id JOIN sessions m ON m.id=j.master_id
    JOIN projects p ON p.id=s.project_id WHERE s.id=? AND j.scope='lands'
    ORDER BY j.started_at DESC LIMIT 1`).get(id)!
  assert(job && job.completed && job.status === 'idle', id)
  const title = String(job.title)
  const branch = await landingState(String(job.repo), String(job.branch), String(job.cwd), [worktreeSlug(title)])
  const between = !job.closed && betweenTurns({
    branch, master: !!job.pinned, active: !!job.active, reviewing: !!job.reading,
    elapsed: now - Number(job.completed), ...reviewHistory(db, String(job.master_id), id, Number(job.started_at), now)
  }) === 'between'
  rows.push({ thread: title, at: 'now', between })
}

// The saved round dates from rest. Locate a real reviewer run inside it,
// then replay its brief into an empty store before any reply or landing.
const master = '674cced4-8fbd-42a8-b18c-4b29cfa6b9be'
for (const id of ['vZ70eemIxqib', 'nfljCgqd0rWD', 'QV5v2FmRzDbP']) {
  const r = db.prepare(`SELECT s.title,s.cwd,j.started_at,t.ended_at AS rest,a.id,a.agent_type,a.model,
    v.started_at AS sent,v.ended_at AS reply,json_extract(e.payload,'$.text') AS brief
    FROM eta_rounds r JOIN sessions s ON s.id=r.session_id
    JOIN eta_runs t ON t.session_id=s.id AND t.started_at=r.run_started AND t.ended_at=r.began_at
    JOIN eta_jobs j ON j.session_id=s.id AND r.began_at BETWEEN j.started_at AND j.ended_at
    JOIN sessions a ON a.parent_id=r.master_id AND a.agent_type='reviewer'
    JOIN eta_runs v ON v.session_id=a.id AND v.started_at>=t.ended_at AND v.ended_at<=r.ended_at
    JOIN events e ON e.session_id=a.id AND e.seq<10 AND json_extract(e.payload,'$.type')='user-text'
    WHERE r.master_id=? AND s.id=? AND r."by"='master' AND r.how='reviewer'
      AND r.began_at BETWEEN ? AND ? ORDER BY r.began_at,v.started_at LIMIT 1`)
    .get(master, id, Date.parse('2026-12-17T00:00Z'), Date.parse('2026-12-18T00:00Z'))!
  assert(r, id)
  const child = { id, title: r.title, cwd: r.cwd, masterId: master } as SessionMeta
  const parent = { id: master, isMaster: true } as SessionMeta
  const reader = { id: r.id, status: 'running', parentId: master, model: r.model, agentType: r.agent_type } as SessionMeta
  const at = Math.floor((Number(r.sent) + Number(r.reply)) / 2)
  const memory = new DatabaseSync(':memory:')
  const rounds = new Rounds(memory, { meta: key => key === master ? parent : reader, children: () => [child] })
  rounds.saw(reader, { type: 'user-text', text: String(r.brief) }, Number(r.sent))
  const reviewing = rounds.reading(master, id, Number(r.rest))
  assert(reviewing, child.title)
  // The reviewer's brief names the branch. Its job lands after this reading.
  const between = betweenTurns({ branch: 'ahead', master: true, active: true, reviewing,
    elapsed: at - Number(r.rest), ...reviewHistory(db, master, id, Number(r.started_at), at) }) === 'between'
  rows.push({ thread: child.title, at: new Date(at).toISOString(), between })
  memory.close()
}
db.close()
console.table(rows)
assert.deepEqual(rows.map(r => r.between), [...finished.map(() => false), true, true, true])
