// Static renders of Antigravity's Google sign-in (bun run ui:preview src/renderer/src/aliax/views/GoogleSignInDialog.tsx#GoogleSignInDialog).
const LINK = 'https://accounts.google.com/o/oauth2/auth?client_id=preview&redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback&response_type=code&state=preview'
const pending = () => new Promise(() => {})
const ACCOUNT = { name: 'g1@env_box', slot: 'g1', label: 'Google', signedIn: true }
const props = { open: true, onOpenChange: 'fn', onSignedIn: 'fn' }

// One computer's agy, answering each method as the state needs.
const agy =
  (code: () => Promise<unknown>) =>
  (method: string): Promise<unknown> =>
    method === 'antigravity.signIn.start' ? Promise.resolve({ loginId: '00000000-0000-4000-8000-000000000000', url: LINK }) : method === 'antigravity.signIn.code' ? code() : Promise.resolve(null)

const pasteAndSignIn = async (): Promise<void> => {
  await new Promise((r) => setTimeout(r, 20))
  const code = document.querySelector<HTMLInputElement>('input[autocomplete="off"]')
  if (!code) throw new Error('Missing preview field: Code')
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set?.call(code, '4/0AVG7fiQ-preview')
  code.dispatchEvent(new window.Event('input', { bubbles: true }))
  await new Promise((r) => setTimeout(r, 0))
  const sign = [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'Sign in')
  if (!sign) throw new Error('Missing preview control: Sign in')
  sign.click()
  await new Promise((r) => setTimeout(r, 50))
}

export default [
  { name: 'Waiting for the link', props: { ...props, request: pending } },
  { name: 'The link shown', props: { ...props, request: agy(pending) } },
  { name: 'The code sent', props: { ...props, request: agy(pending) }, prepare: pasteAndSignIn },
  {
    name: 'A code Google refused',
    props: { ...props, request: agy(() => Promise.resolve({ ok: false, error: 'Google refused that code. Get a new link and try again.', field: 'code', ended: true })) },
    prepare: pasteAndSignIn,
  },
  { name: 'Signing an account in again, on the box', props: { ...props, account: { slot: ACCOUNT.slot, label: 'Work' }, computerName: 'The box', request: agy(pending) } },
  { name: 'The link did not come', props: { ...props, request: () => Promise.reject(new Error('Antigravity is not installed on this computer.')) } },
]
