import { expect, it, vi } from 'vitest'
import { noticeWakes } from './wakeNotice'

it('tells every window open at the time of a wake and of an unlock', () => {
  const on = new Map<string, () => void>()
  const window = () => ({ webContents: { send: vi.fn() } })
  const open = [window()]
  noticeWakes({ on: (event, listener) => on.set(event, listener) }, () => open)
  on.get('resume')!()
  open.push(window())
  on.get('unlock-screen')!()
  expect(open.map((w) => w.webContents.send.mock.calls)).toEqual([[['app:wake', 'resume'], ['app:wake', 'unlock']], [['app:wake', 'unlock']]])
})
