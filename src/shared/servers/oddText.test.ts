import { expect, it } from 'vitest'
import { hides, pieces } from './oddText'

const shown = (text: string, typed = false): string => pieces(text, typed).map((p) => (p.odd ? `[${p.odd}]` : p.text)).join('')

it('leaves an ordinary command as it is, in one piece, its lines and accents too', () => {
  const text = "cd /srv\ngrep -n 'café 東京' notes.txt | tail -3   # ok"
  expect(pieces(text)).toEqual([{ text }])
  expect(pieces('')).toEqual([])
})

it('names what does not show or turns the reading order', () => {
  expect(shown('ls\u200b -l')).toBe('ls[Zero-width space] -l')
  expect(shown('rm \u202egpj.x')).toBe('rm [Right-to-left override]gpj.x')
  expect(shown('a\u0000b\u001b[2K\rc\u00a0d\ufe0f')).toBe('a[Ctrl+@]b[Escape][2K[Return]c[No-break space]d[U+FE0F]')
  expect(shown('x\u{e0041}y\ud800z')).toBe('x[U+E0041]y[U+D800]z')
})

it('marks a letter of another alphabet inside a Latin word, and no whole word of one', () => {
  expect(shown('s\u0443stemctl restart')).toBe('s[\u0443 U+0443]stemctl restart')
  expect(shown('echo \u043f\u0440\u0438\u0432\u0435\u0442')).toBe('echo \u043f\u0440\u0438\u0432\u0435\u0442')
})

it('reads what is typed as keys: Enter once, whatever ends the line', () => {
  expect(shown('reboot\r\n', true)).toBe('reboot[Enter]')
  expect(shown('\u0003ls\n', true)).toBe('[Ctrl+C]ls[Enter]')
  expect(hides(pieces('a\tb\r', true))).toBe(false)
  expect(hides(pieces('a\u200bb', true))).toBe(true)
})

it('loses nothing: the pieces make the text again', () => {
  const text = 'a\u202eb\ncd \u0443x\u200d'
  expect(pieces(text).map((p) => p.text).join('')).toBe(text)
})
