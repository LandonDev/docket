import { expect, it } from 'vitest'
import type { Options } from '@anthropic-ai/claude-agent-sdk'
import { ruleFolder, withThreadNotes } from './threadNotes'

const own = { name: 'Site', job: false, dir: '/p/-site/memory' }
const beside = [{ name: 'Cosmic', job: true, dir: '/p/-cosmic/memory' }]
const options = (): Options => ({ allowedTools: ['Read(x)'], extraArgs: { settings: '{"fastMode":true}' }, systemPrompt: { type: 'preset', preset: 'claude_code', append: 'first' } })

it('leaves the options of a thread with nothing beside its own as they were', () => {
  expect(withThreadNotes(options(), null)).toEqual(options())
})

it('adds the words after the prompt’s own, and leave to read and write the linked folders alone', () => {
  const out = withThreadNotes(options(), { own, beside, place: null })
  expect(out.allowedTools).toEqual(['Read(x)', 'Read(//p/-cosmic/memory/**)', 'Edit(//p/-cosmic/memory/**)'])
  expect((out.systemPrompt as { append: string }).append).toMatch(/^first\n\nMemory: /)
  expect(out.extraArgs).toEqual(options().extraArgs)
})

it('says where the thread’s own pile is when the CLI would pick another, or that it keeps none', () => {
  expect(JSON.parse(withThreadNotes(options(), { own, beside: [], place: { dir: own.dir } }).extraArgs!.settings!)).toEqual({ fastMode: true, autoMemoryDirectory: own.dir })
  const off = withThreadNotes(options(), { own: null, beside: [], place: 'off' })
  expect(JSON.parse(off.extraArgs!.settings!)).toEqual({ fastMode: true, autoMemoryEnabled: false })
  expect(off.systemPrompt).toEqual(options().systemPrompt)
})

it('spells a folder as a permission rule does', () => {
  expect(ruleFolder('/a/b')).toBe('//a/b/**')
  expect(ruleFolder('C:\\Users\\x\\memory')).toBe('//c/Users/x/memory/**')
})
