import { beforeEach, expect, it, vi } from 'vitest'
import { SISTER_QUESTION_MAX } from '@shared/sister'

const h = vi.hoisted(() => ({ toast: vi.fn() }))
vi.mock('../../../components/ui/toaster', () => ({ loadToast: async () => h.toast }))

import { addToField, fieldPaste, fieldTaker, PASTE_CUT, quoted, WORDS_ONLY } from './field'

const said = () => vi.waitFor(() => expect(h.toast).toHaveBeenCalled()).then(() => h.toast.mock.calls.map((c) => c[0]))
const paste = (data: { text?: string; html?: string; files?: unknown[] }, field = { value: '', selectionStart: 0, selectionEnd: 0 }) => {
  const preventDefault = vi.fn()
  fieldPaste({
    clipboardData: { getData: (type: string) => (type === 'text/plain' ? (data.text ?? '') : type === 'text/html' ? (data.html ?? '') : ''), files: data.files ?? [], items: [] } as unknown as DataTransfer,
    currentTarget: field,
    preventDefault,
  })
  return preventDefault
}

beforeEach(() => h.toast.mockClear())

it('words paste as the field takes them: nothing is refused and nothing is said', async () => {
  expect(paste({ text: 'What landed overnight?' })).not.toHaveBeenCalled()
  await new Promise((r) => setTimeout(r, 0))
  expect(h.toast).not.toHaveBeenCalled()
})

it('a picture or a file with no words is refused, in words', async () => {
  expect(paste({ files: [{ name: 'shot.png', type: 'image/png' }] })).toHaveBeenCalledTimes(1)
  expect(await said()).toEqual([WORDS_ONLY])
})

it('words copied with a file beside them are pasted, and the file is said to stay behind', async () => {
  expect(paste({ text: 'the words', files: [{ name: 'log.txt', type: 'text/plain' }] })).not.toHaveBeenCalled()
  expect(await said()).toEqual([WORDS_ONLY])
})

it('a message copied from a transcript with its attachments pastes its words and says the files stay', async () => {
  const html = `<div data-temp-code-message="${encodeURIComponent(JSON.stringify({ text: 'see this', attachments: [{ id: 'a', name: 'a.png', kind: 'image' }] }))}">see this</div>`
  expect(paste({ text: 'see this', html })).not.toHaveBeenCalled()
  expect(await said()).toEqual([WORDS_ONLY])
})

it('a paste past her limit says the field cut it, counting what the paste replaces', async () => {
  paste({ text: 'x'.repeat(SISTER_QUESTION_MAX + 1) })
  expect(await said()).toEqual([PASTE_CUT])
  expect(PASTE_CUT).toBe('Pasted text cut at 8,000 characters')
  h.toast.mockClear()
  // The same words over a selection of the whole field fit.
  paste({ text: 'x'.repeat(SISTER_QUESTION_MAX) }, { value: 'y'.repeat(100), selectionStart: 0, selectionEnd: 100 })
  await new Promise((r) => setTimeout(r, 0))
  expect(h.toast).not.toHaveBeenCalled()
})

it('selected words reach the field of their own master as a quote after what he typed, within her limit', () => {
  const take = vi.fn()
  const off = fieldTaker('m1', take)
  expect(addToField('m2', 'words')).toBe(false)
  expect(addToField('m1', 'words')).toBe(true)
  expect(take).toHaveBeenCalledWith('words')
  off()
  expect(addToField('m1', 'again')).toBe(false)
  expect(quoted('Why this?', 'line one\nline two')).toBe('Why this?\n\n> line one\n> line two\n\n')
  expect(quoted('', 'x'.repeat(SISTER_QUESTION_MAX * 2))).toHaveLength(SISTER_QUESTION_MAX)
})
