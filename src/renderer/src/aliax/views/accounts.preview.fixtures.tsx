import { base } from './accounts.fixtures'

const HOUR = 3_600_000
// Antigravity under the providers: a row with its usage, a row whose report has not come, a signed-out row.
const google = [
  {
    environmentId: 'env_box', name: 'The box', may: true,
    reports: [{
      profileName: 'g1@env_box',
      windows: [
        { label: 'Weekly', usedPercent: 54, resetsAt: base.now + 72 * HOUR, periodMs: 168 * HOUR },
        { label: '5h', usedPercent: 38, resetsAt: base.now + 2 * HOUR, periodMs: 5 * HOUR }
      ]
    }],
    accounts: [
      { name: 'g1@env_box', slot: 'g1', label: 'Google', email: 'me@example.com', signedIn: true },
      { name: 'g2@env_box', slot: 'g2', label: 'Google 2', signedIn: true },
      { name: 'g3@env_box', slot: 'g3', label: 'Work', signedIn: false }
    ]
  }
]

export default [
  { name: 'The page: Claude Code, Codex with a limited account, Meta keys, Cursor not installed', props: base },
  // The waits beside it (docs/agents/loading-bones.md): the services' read out, then every row's report out through a Refresh.
  { name: 'The services on their way: the page drawn from its sample', props: { ...base, waiting: true } },
  { name: 'A Refresh: each row waits in the shape its last report landed in', props: { ...base, usage: {}, layout: base.usage } },
  { name: 'Antigravity under the providers: usage, waiting, signed out', props: { ...base, google } }
]
