// Antigravity's section of the Accounts page (bun run ui:preview src/renderer/src/aliax/views/GoogleSection.tsx#GoogleSection).
const props = { onSignIn: 'fn', onSignOut: 'fn' }
const box = { environmentId: 'env_box', name: 'The box', may: true }

export default [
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
