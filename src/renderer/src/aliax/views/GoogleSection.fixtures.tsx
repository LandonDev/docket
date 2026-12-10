// Antigravity's section of the Accounts page (bun run ui:preview src/renderer/src/aliax/views/GoogleSection.tsx#GoogleSection).
const props = { onSignIn: 'fn', onSignOut: 'fn', onEdit: 'fn' }
const box = { environmentId: 'env_box', name: 'The box', may: true }
const HOUR = 3_600_000
// agy's two windows for g1, Weekly first as a refused read leaves them: the row draws 5h first.
const reports = [
  {
    profileName: 'g1@env_box',
    windows: [
      { label: 'Weekly', usedPercent: 54, resetsAt: Date.now() + 72 * HOUR, periodMs: 168 * HOUR },
      { label: '5h', usedPercent: 38, resetsAt: Date.now() + 2 * HOUR, periodMs: 5 * HOUR },
    ],
  },
]

export default [
  {
    name: 'Usage, waiting, signed out',
    props: {
      ...props,
      hosts: [
        {
          ...box,
          reports,
          accounts: [
            { name: 'g1@env_box', slot: 'g1', label: 'Google', email: 'me@example.com', color: '#38bdf8', signedIn: true },
            { name: 'g2@env_box', slot: 'g2', label: 'Google 2', signedIn: true },
            { name: 'g3@env_box', slot: 'g3', label: 'Work', signedIn: false },
          ],
        },
      ],
    },
  },
  {
    name: 'Signed in, and one signed out',
    props: {
      ...props,
      hosts: [
        {
          ...box,
          accounts: [
            { name: 'g1@env_box', slot: 'g1', label: 'Google', signedIn: true },
            { name: 'g2@env_box', slot: 'g2', label: 'Work', signedIn: false },
          ],
        },
      ],
    },
  },
  { name: 'Installed, no account yet', props: { ...props, hosts: [{ ...box, accounts: [] }] } },
  {
    name: 'Two computers',
    props: {
      ...props,
      hosts: [
        { ...box, accounts: [{ name: 'g1@env_box', slot: 'g1', label: 'Google', signedIn: true }] },
        { environmentId: 'local', name: 'MacBook Pro', may: true, accounts: [{ name: 'g1@env_mac', slot: 'g1', label: 'Personal', signedIn: true }] },
      ],
    },
  },
]
